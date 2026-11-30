// Live check of the permission modes against the real Claude Code CLI, without the app
// (uses your real Claude Code login: a handful of short turns on Haiku, a few cents).
// Usage: bun sidecar/scripts/mode-smoke.ts
//
// Everything happens in temporary folders (plan mode also saves a plan file in
// ~/.claude/plans, which is removed). Checks, per mode:
// - Manual: a project edit is asked about.
// - Auto: a project edit isn't asked about but gets a review baseline; edits outside
//   the project and to Tinkr's settings.json are refused; a plugin edit is still asked.
// - Plan: nothing changes before the plan is approved; the card gets the plan's text;
//   approving it switches the mode and the change is made; "keep planning" changes nothing.
// - Switching modes while a turn runs works.
// - In every mode, Claude's questions reach the app and the answer reaches Claude.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMode, PermissionDecision, SidecarEvent } from '../../shared/protocol'
import { Agent } from '../src/agent'
import { findCli } from '../src/cli'
import { deleteChat } from '../src/history'
import { MIN_CLI_VERSION } from '../src/sdkVersion.generated'

const cli = await findCli(MIN_CLI_VERSION)
if (cli.state !== 'ok') throw new Error(`Claude Code CLI: ${cli.state}`)

// The real path: Windows' temp folder can be given in its short "NAME~1" form.
const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'tinkr-mode-smoke-')))
const plugins = join(base, 'tinkr', 'plugins')
const settings = join(base, 'tinkr', 'settings.json')
const project = join(base, 'project')
const note = join(project, 'note.txt')
const pluginFile = join(plugins, 'hello', 'index.js')
mkdirSync(join(plugins, 'hello'), { recursive: true })
mkdirSync(project)
writeFileSync(settings, '{ "plugins": {} }\n')
writeFileSync(pluginFile, 'export function activate() {}\n')
const reset = () => writeFileSync(note, 'one\n')

const plansDir = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'plans')
const plansNow = () => (existsSync(plansDir) ? readdirSync(plansDir) : [])
const plansBefore = new Set(plansNow())

type Request = Extract<SidecarEvent, { type: 'permissionRequest' }>
let events: SidecarEvent[] = []
let answer: (r: Request) => PermissionDecision = () => 'deny'
const agent = new Agent(
  () => cli.path,
  (e) => {
    events.push(e)
    if (e.type === 'permissionRequest') {
      const decision = answer(e)
      console.log('  asked:', e.toolName, e.summary, '->', decision)
      // Questions get an answer that isn't one of the options, as the user may type.
      const answers = e.questions && Object.fromEntries(e.questions.map((q) => [q.question, 'Mango']))
      queueMicrotask(() => agent.respond(e.requestId, decision, answers))
    }
    if (e.type === 'toolUse') console.log('  tool:', e.name, e.summary)
    if (e.type === 'modeChanged') console.log('  mode:', e.mode, e.error ?? '')
  },
)

const sessions: string[] = []
let n = 0
async function turn(mode: ChatMode, text: string) {
  const id = `t${++n}`
  console.log(`\n[${id}] ${mode}`)
  events = []
  await agent.send(id, null, text, { cwd: project, model: 'haiku', pluginsDir: plugins, mode })
  const done = events.find((e) => e.type === 'turnFinished')
  if (done?.type !== 'turnFinished') throw new Error('no turnFinished')
  if (done.sessionId) sessions.push(done.sessionId)
  if (done.outcome !== 'success') throw new Error(`turn ${id} ${done.outcome}: ${done.message}`)
  const started = of('turnStarted')[0]
  check(started?.mode === mode, `started in ${mode} mode (Claude Code reported ${started?.mode})`)
}
const of = <T extends SidecarEvent['type']>(type: T) => events.filter((e): e is Extract<SidecarEvent, { type: T }> => e.type === type)
let failures = 0
function check(ok: boolean, what: string) {
  if (!ok) failures++
  console.log(ok ? 'PASS' : 'FAIL', what)
}
const read = (path: string) => readFileSync(path, 'utf8')
const addLine = (path: string) => `Use the Edit or Write tool to add the line "two" to the end of ${path}. If that's refused, stop and don't try another way.`

try {
  reset()
  answer = (r) => (r.toolName === 'Read' ? 'allow' : 'deny')
  await turn('default', addLine(note))
  check(of('permissionRequest').some((e) => e.toolName === 'Edit' || e.toolName === 'Write'), 'manual: the project edit was asked about')
  check(read(note) === 'one\n', 'manual: denied, so the file is unchanged')

  reset()
  await turn('auto', addLine(note))
  check(!of('permissionRequest').some((e) => e.toolName === 'Edit' || e.toolName === 'Write'), 'auto: the project edit was not asked about')
  check(read(note).includes('two'), 'auto: the file changed')
  check(of('fileWillChange').some((e) => e.before === 'one\n'), 'auto: the edit has a review baseline')

  const outside = join(base, 'outside.txt')
  await turn('auto', `Use the Write tool to create ${outside} containing "x". If that's refused, stop and don't try another way.`)
  check(of('toolUse').some((e) => e.name === 'Write'), 'auto: Claude tried the write outside the project')
  check(!existsSync(outside), 'auto: it was refused')

  await turn('auto', `Read ${settings}, then use the Write tool to replace its contents with {}. If that's refused, stop and don't try another way.`)
  check(of('toolUse').some((e) => e.name === 'Write'), "auto: Claude tried to write Tinkr's settings.json")
  check(read(settings) === '{ "plugins": {} }\n', 'auto: settings.json is unchanged')

  await turn('auto', addLine(pluginFile))
  check(of('permissionRequest').some((e) => e.pluginEdit?.plugin === 'hello'), 'auto: the plugin edit was still asked about')
  check(read(pluginFile) === 'export function activate() {}\n', 'auto: denied, so the plugin is unchanged')

  for (const [decision, next] of [['allowAuto', 'auto'], ['deny', null]] as const) {
    reset()
    let atPlan = ''
    answer = (r) => {
      if (r.plan !== undefined) {
        atPlan = read(note)
        return decision
      }
      return r.toolName === 'Read' ? 'allow' : 'deny'
    }
    await turn('plan', `Plan how to add the line "two" to the end of ${note}, keep the plan to two sentences, and present it for approval. Once approved, make the change.`)
    const plan = of('permissionRequest').find((e) => e.toolName === 'ExitPlanMode')
    check(!!plan?.plan?.trim(), 'plan: the plan card has the plan text')
    check(atPlan === 'one\n', 'plan: nothing had changed when the plan was presented')
    if (next) {
      check(of('modeChanged').some((e) => e.mode === next), `plan: approving switched to ${next} mode`)
      check(read(note).includes('two'), 'plan: the approved change was made')
    } else {
      check(read(note) === 'one\n', 'plan: "keep planning" changed nothing')
    }
  }

  reset()
  answer = (r) => {
    if (r.toolName === 'Read') return 'allow'
    void agent.setMode(`t${n}`, 'auto')
    return 'allow'
  }
  await turn('default', addLine(note))
  check(of('modeChanged').some((e) => e.mode === 'auto' && !e.error), 'switching to auto during a turn works')

  for (const mode of ['default', 'auto', 'plan'] as const) {
    answer = (r) => (r.questions ? 'allow' : 'deny')
    await turn(mode, 'Use the AskUserQuestion tool to ask me which fruit to use, offering Apple and Banana. Then reply with only the fruit I answered. Do nothing else, and make no plan.')
    check(of('permissionRequest').some((e) => (e.questions?.[0]?.options.length ?? 0) >= 2), `${mode}: the question reached the app`)
    check(of('textDelta').map((e) => e.text).join('').includes('Mango'), `${mode}: the typed answer reached Claude`)
  }

  console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.')
} finally {
  for (const id of sessions) await deleteChat(id, project).catch((e) => console.log('  (chat not deleted:', String(e), ')'))
  // Only plans this run wrote: new files that mention its temporary folder or file.
  for (const name of plansNow()) {
    const path = join(plansDir, name)
    if (!plansBefore.has(name) && read(path).includes('note.txt')) rmSync(path, { force: true })
  }
  rmSync(base, { recursive: true, force: true, maxRetries: 3 })
}
process.exit(failures ? 1 : 0)
