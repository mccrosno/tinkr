// Live check of steering and of edits outside the project, against the real Claude Code
// CLI and without the app (your real Claude Code login: a few short turns on Haiku, a few
// cents). Usage: bun sidecar/scripts/steer-smoke.ts
//
// Checks:
// - A message sent while a command runs is read in the same turn.
// - One sent as the reply ends still runs before the turn is over.
// - One taken back never reaches Claude; stopping a turn gives unread ones back.
// - In auto mode, a write outside the project is asked about, and "allow this folder"
//   covers the next one.

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatMode, SidecarEvent, SteerState } from '../../shared/protocol'
import { Agent } from '../src/agent'
import { findCli } from '../src/cli'
import { deleteChat, loadChat } from '../src/history'
import { MIN_CLI_VERSION } from '../src/sdkVersion.generated'

const cli = await findCli(MIN_CLI_VERSION)
if (cli.state !== 'ok') throw new Error(`Claude Code CLI: ${cli.state}`)

const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'tinkr-steer-smoke-')))
const project = join(base, 'project')
const outside = join(base, 'outside')
mkdirSync(project)
mkdirSync(outside)

let events: SidecarEvent[] = []
let onEvent: (e: SidecarEvent) => void = () => {}
const agent = new Agent(
  () => cli.path,
  (e) => {
    events.push(e)
    // Everything is allowed; outside the project, for the whole folder.
    if (e.type === 'permissionRequest') {
      console.log('  asked:', e.toolName, e.summary)
      queueMicrotask(() => agent.respond(e.requestId, e.outsideEdit ? 'allowForChat' : 'allow'))
    }
    if (e.type === 'toolUse') console.log('  tool:', e.name, e.summary)
    if (e.type === 'steered') console.log('  steered:', e.state)
    onEvent(e)
  },
)

const sessions: string[] = []
let n = 0
async function turn(prompt: string, when: (e: SidecarEvent, turnId: string) => void = () => {}, mode: ChatMode = 'default') {
  const id = `t${++n}`
  console.log(`\n[${id}] ${prompt}`)
  events = []
  onEvent = (e) => when(e, id)
  await agent.send(id, null, prompt, { cwd: project, model: 'haiku', mode })
  const done = events.find((e) => e.type === 'turnFinished')
  if (done?.type !== 'turnFinished') throw new Error('no turnFinished')
  if (done.sessionId) sessions.push(done.sessionId)
  console.log('  outcome:', done.outcome, done.message ?? '')
  return done
}

const of = <T extends SidecarEvent['type']>(type: T) => events.filter((e): e is Extract<SidecarEvent, { type: T }> => e.type === type)
const reply = () => of('textDelta').map((e) => e.text).join('')
const states = (): SteerState[] => of('steered').map((e) => e.state)
let failures = 0
function check(ok: boolean, what: string) {
  if (!ok) failures++
  console.log(ok ? 'PASS' : 'FAIL', what)
}
/** Do `act` once, on the first event that matches. */
const once = (match: (e: SidecarEvent) => boolean, act: (turnId: string) => void, delay = 0) => {
  let done = false
  return (e: SidecarEvent, turnId: string) => {
    if (done || !match(e)) return
    done = true
    setTimeout(() => act(turnId), delay)
  }
}
const word = (w: string) => `Also include the word ${w} in your reply.`
const SLEEP = 'Run exactly `sleep 6` with the Bash tool, then reply with one short sentence.'
const onTool = (e: SidecarEvent) => e.type === 'toolUse'

try {
  await turn(SLEEP, once(onTool, (id) => agent.steer(id, randomUUID(), word('BANANA')), 2000))
  check(states().join() === 'taken', 'mid-command: the message was taken')
  check(reply().includes('BANANA'), 'mid-command: Claude answered it in the same turn')

  await turn('Reply with only the word OK.', once((e) => e.type === 'textDelta', (id) => agent.steer(id, randomUUID(), word('MANGO'))))
  check(states().join() === 'taken', 'at the end: the message was taken')
  check(reply().includes('MANGO'), 'at the end: the turn stayed open for the answer')

  const taken = randomUUID()
  const done = await turn(SLEEP, once(onTool, (id) => {
    agent.steer(id, taken, word('PAPAYA'))
    setTimeout(() => void agent.unsteer(id, taken), 1000)
  }, 1000))
  check(states().join() === 'withdrawn', 'withdrawn: reported')
  check(!reply().includes('PAPAYA'), 'withdrawn: Claude never saw it')
  check(done.outcome === 'success', 'withdrawn: the turn still ended normally')

  const stopped = await turn(SLEEP, once(onTool, (id) => {
    agent.steer(id, randomUUID(), word('GUAVA'))
    setTimeout(() => agent.abort(id), 1000)
  }, 1000))
  check(stopped.outcome === 'aborted', 'stop: the turn was stopped')
  check(states().join() === 'returned', 'stop: the unread message was given back')
  await new Promise((r) => setTimeout(r, 1000))
  const stored = stopped.sessionId ? await loadChat(stopped.sessionId, project, project) : []
  check(!JSON.stringify(stored).includes('GUAVA'), "stop: it isn't in the chat's history")

  const a = join(outside, 'a.txt')
  const b = join(outside, 'b.txt')
  await turn(`Use the Write tool to create ${a} containing "x", then use it again to create ${b} containing "y".`, undefined, 'auto')
  check(of('permissionRequest').filter((e) => e.outsideEdit).length === 1, 'outside: asked once, then the folder was allowed')
  check(existsSync(a) && existsSync(b), 'outside: both files were written')

  console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.')
} finally {
  for (const id of sessions) await deleteChat(id, project).catch((e) => console.log('  (chat not deleted:', String(e), ')'))
  rmSync(base, { recursive: true, force: true, maxRetries: 3 })
}
process.exit(failures ? 1 : 0)
