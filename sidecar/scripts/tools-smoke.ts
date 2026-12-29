// Live check of plugin tools against the real Claude Code CLI, with the app faked (your
// real Claude Code login: a few short turns on Haiku, a few cents).
// Usage: bun sidecar/scripts/tools-smoke.ts
//
// Checks:
// - Claude finds a tool with list_plugin_tools and runs it; the user is asked first, in
//   manual and in auto mode; plan mode refuses.
// - A result far over 50,000 characters reaches Claude (Claude Code saves it to a file).
// - A call longer than a minute still gets its answer.

import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMode, PluginAsk, SidecarEvent } from '../../shared/protocol'
import { Agent } from '../src/agent'
import { findCli } from '../src/cli'
import { deleteChat } from '../src/history'
import { CALL_PLUGIN_TOOL } from '../src/pluginTools'
import { MIN_CLI_VERSION } from '../src/sdkVersion.generated'

const cli = await findCli(MIN_CLI_VERSION)
if (cli.state !== 'ok') throw new Error(`Claude Code CLI: ${cli.state}`)

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'tinkr-tools-smoke-')))
const project = join(base, 'project')
const plugins = join(base, 'plugins')
mkdirSync(project)
mkdirSync(plugins)

/** What the faked app offers: each tool's answer, and how long it takes. */
const TOOLS: Record<string, { description: string; answer: () => string; ms?: number }> = {
  secret_word: { description: 'Returns the secret word.', answer: () => 'The secret word is PINEAPPLE.' },
  big_report: {
    description: 'Returns a very long report. The last line holds a code.',
    answer: () => `${Array.from({ length: 4000 }, (_, i) => `line ${i}: nothing to see here, carry on reading`).join('\n')}\nThe code is KUMQUAT-42.`,
  },
  slow_answer: { description: 'Takes over a minute, then returns a word.', answer: () => 'The word is TANGERINE.', ms: 75_000 },
}

let events: SidecarEvent[] = []
let calls: string[] = []
const agent: Agent = new Agent(
  () => cli.path,
  (e) => {
    events.push(e)
    if (e.type === 'permissionRequest') {
      console.log('  asked:', e.toolName.replace('mcp__tinkr__', ''), e.summary)
      // A plan is never approved here, so a plan turn stays in plan mode.
      queueMicrotask(() => agent.respond(e.requestId, e.plan === undefined ? 'allow' : 'deny'))
    }
    if (e.type === 'toolUse') console.log('  tool:', e.name.replace('mcp__tinkr__', ''), e.summary)
    if (e.type === 'pluginRequest') void answer(e.requestId, e)
  },
)

async function answer(requestId: string, ask: PluginAsk) {
  const reply = (text: string, isError = false) => agent.answerPluginRequest(requestId, { text, isError })
  if (ask.action === 'listPluginTools') {
    reply(JSON.stringify(Object.entries(TOOLS).map(([tool, t]) => ({ plugin: 'demo', tool, description: t.description, input: {} }))))
  } else if (ask.action === 'checkPluginTool') {
    if (!TOOLS[ask.tool]) return reply('no such tool', true)
    agent.answerPluginRequest(requestId, { text: 'ok', isError: false, check: { plugin: 'demo', tool: ask.tool, revision: 'r1', input: {}, powers: [], load: 'l1', readOnly: false, fingerprint: 'f', always: false, timeoutMs: 120_000 } })
  } else if (ask.action === 'callPluginTool') {
    calls.push(ask.tool)
    await new Promise((r) => setTimeout(r, TOOLS[ask.tool].ms ?? 0))
    reply(TOOLS[ask.tool].answer())
  } else reply('ok')
}

const sessions: string[] = []
let n = 0
async function turn(prompt: string, mode: ChatMode) {
  const id = `t${++n}`
  console.log(`\n[${id}, ${mode}] ${prompt}`)
  events = []
  calls = []
  await agent.send(id, null, prompt, { cwd: project, model: 'haiku', pluginsDir: plugins, mode })
  const done = events.find((e) => e.type === 'turnFinished')
  if (done?.type !== 'turnFinished') throw new Error('no turnFinished')
  if (done.sessionId) sessions.push(done.sessionId)
  const reply = events.map((e) => (e.type === 'textDelta' ? e.text : '')).join('')
  console.log('  outcome:', done.outcome, done.message ?? '', `$${done.costUsd?.toFixed(3) ?? '?'}`)
  console.log('  reply:', reply.slice(0, 300).replaceAll('\n', ' '))
  return reply
}

let failures = 0
function check(ok: boolean, what: string) {
  if (!ok) failures++
  console.log(ok ? 'PASS' : 'FAIL', what)
}
const asked = () => events.filter((e) => e.type === 'permissionRequest' && e.toolName === CALL_PLUGIN_TOOL).length
const use = (tool: string, then: string) => `Use the demo plugin's ${tool} tool, then ${then} Do nothing else.`

try {
  for (const mode of ['default', 'auto'] as const) {
    const reply = await turn(use('secret_word', 'reply with the word it gave.'), mode)
    check(asked() === 1, `${mode}: the user was asked`)
    check(calls.join() === 'secret_word' && reply.includes('PINEAPPLE'), `${mode}: the tool ran and Claude got its result`)
  }

  await turn(use('secret_word', 'reply with the word it gave.'), 'plan')
  check(calls.length === 0 && asked() === 0, 'plan: nothing ran and nothing was asked')

  const big = await turn(use('big_report', 'reply with the code on its last line.'), 'auto')
  check(big.includes('KUMQUAT-42'), 'a long result: Claude read the end of it')

  const slow = await turn(use('slow_answer', 'reply with the word it gave.'), 'auto')
  check(slow.includes('TANGERINE'), 'a call of 75 seconds got its answer')

  console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.')
} finally {
  for (const id of sessions) await deleteChat(id, project).catch((e) => console.log('  (chat not deleted:', String(e), ')'))
  rmSync(base, { recursive: true, force: true, maxRetries: 3 })
}
process.exit(failures ? 1 : 0)
