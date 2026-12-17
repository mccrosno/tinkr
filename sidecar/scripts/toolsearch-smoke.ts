// Live check that Tinkr's deferred tools are still found and used, against the real Claude
// Code CLI with the app faked (your real Claude Code login: one short turn on Sonnet, a few cents; Haiku has no tool search).
// Usage: bun sidecar/scripts/toolsearch-smoke.ts
//
// Checks:
// - list_panels is not among the always-loaded tools (sidecar/src/toolLoading.ts), so Claude has
//   to find it through ToolSearch first, then call it, and the answer reaches the reply.

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PluginAsk, SidecarEvent } from '../../shared/protocol'
import { Agent } from '../src/agent'
import { findCli } from '../src/cli'
import { deleteChat } from '../src/history'
import { MIN_CLI_VERSION } from '../src/sdkVersion.generated'
import { ALWAYS_LOADED_TOOLS } from '../src/toolLoading'

const cli = await findCli(MIN_CLI_VERSION)
if (cli.state !== 'ok') throw new Error(`Claude Code CLI: ${cli.state}`)

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'tinkr-toolsearch-smoke-')))
const project = join(base, 'project')
const plugins = join(base, 'plugins')
mkdirSync(project)
mkdirSync(plugins)

const events: SidecarEvent[] = []
const used: string[] = []
const agent: Agent = new Agent(
  () => cli.path,
  (e) => {
    events.push(e)
    if (e.type === 'permissionRequest') queueMicrotask(() => agent.respond(e.requestId, e.plan === undefined ? 'allow' : 'deny'))
    if (e.type === 'toolUse') {
      used.push(e.name.replace('mcp__tinkr__', ''))
      console.log('  tool:', e.name.replace('mcp__tinkr__', ''), e.summary)
    }
    if (e.type === 'pluginRequest') void answer(e.requestId, e.action === 'listPanels' ? 'zebra-panel (open), giraffe-panel (closed)' : 'ok', e)
  },
)
const answer = async (requestId: string, text: string, _ask: PluginAsk) => agent.answerPluginRequest(requestId, { text, isError: false })

let failures = 0
function check(ok: boolean, what: string) {
  if (!ok) failures++
  console.log(ok ? 'PASS' : 'FAIL', what)
}

let sessionId: string | undefined
try {
  check(!ALWAYS_LOADED_TOOLS.includes('list_panels'), 'list_panels is deferred (not in ALWAYS_LOADED_TOOLS)')
  console.log('\n[t1] ask for the open panels')
  await agent.send('t1', null, 'Use the list_panels tool, then reply with the names of the panels that are open. Do nothing else.', { cwd: project, model: 'sonnet', pluginsDir: plugins, mode: 'default' })
  const done = events.find((e) => e.type === 'turnFinished')
  if (done?.type !== 'turnFinished') throw new Error('no turnFinished')
  sessionId = done.sessionId ?? undefined
  const reply = events.map((e) => (e.type === 'textDelta' ? e.text : '')).join('')
  console.log('  outcome:', done.outcome, done.message ?? '', `$${done.costUsd?.toFixed(3) ?? '?'}`)
  console.log('  reply:', reply.slice(0, 300).replaceAll('\n', ' '))
  console.log('  tools used, in order:', used.join(' -> '))

  const search = used.indexOf('ToolSearch')
  const call = used.indexOf('list_panels')
  check(call >= 0, 'the deferred tool was called')
  check(search >= 0 && search < call, 'Claude found it through ToolSearch first')
  check(/zebra/i.test(reply), "the tool's answer reached the reply")

  console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.')
} finally {
  if (sessionId) await deleteChat(sessionId, project).catch((e) => console.log('  (chat not deleted:', String(e), ')'))
  rmSync(base, { recursive: true, force: true, maxRetries: 3 })
}
process.exit(failures ? 1 : 0)
