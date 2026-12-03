// Live check of forking and rewinding a chat, against the real Claude Code CLI and without
// the app (your real Claude Code login: a few one-word turns on Haiku, under a few cents).
// Usage: bun sidecar/scripts/branch-smoke.ts

import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SidecarEvent } from '../../shared/protocol'
import { Agent } from '../src/agent'
import { findCli } from '../src/cli'
import { branchChat, deleteChat, loadChat } from '../src/history'
import { MIN_CLI_VERSION } from '../src/sdkVersion.generated'

const cli = await findCli(MIN_CLI_VERSION)
if (cli.state !== 'ok') throw new Error(`Claude Code CLI: ${cli.state}`)

const project = realpathSync.native(mkdtempSync(join(tmpdir(), 'tinkr-branch-smoke-')))
const cards = join(project, 'cards')
let events: SidecarEvent[] = []
const agent = new Agent(() => cli.path, (e) => void events.push(e), cards)

const sessions = new Set<string>()
let n = 0
async function turn(sessionId: string | null, word: string, resumeAt?: string) {
  const messageId = randomUUID()
  events = []
  await agent.send(`t${++n}`, sessionId, `Reply with only the word ${word}.`, { cwd: project, model: 'haiku', messageId, resumeAt })
  const done = events.find((e) => e.type === 'turnFinished')
  if (done?.type !== 'turnFinished' || done.outcome !== 'success' || !done.sessionId) throw new Error(`turn failed: ${JSON.stringify(done)}`)
  sessions.add(done.sessionId)
  return { sessionId: done.sessionId, messageId }
}

/** The words asked for, in the order the saved chat has them. */
const asked = async (id: string) => (await loadChat(id, project, project, cards)).flatMap((i) => (i.kind === 'user' ? [i.text.match(/word (\w+)/)?.[1]] : [])).join(' ')
let failures = 0
function check(got: string, want: string, what: string) {
  if (got !== want) failures++
  console.log(got === want ? 'PASS' : 'FAIL', what, `(${got})`)
}

try {
  const first = await turn(null, 'apple')
  const second = await turn(first.sessionId, 'banana')

  const fork = await branchChat(second.sessionId, second.messageId, 'fork', project, cards)
  if (!fork.sessionId) throw new Error('no fork')
  sessions.add(fork.sessionId)
  check(await asked(fork.sessionId), 'apple', 'a fork has only what came before the message')
  check(await asked(second.sessionId), 'apple banana', 'and leaves the original alone')
  const inFork = await turn(fork.sessionId, 'cherry')
  check(await asked(inFork.sessionId), 'apple cherry', 'a fork can be continued')

  const rewind = await branchChat(second.sessionId, second.messageId, 'rewind', project, cards)
  const after = await turn(rewind.sessionId, 'damson', rewind.resumeAt)
  check(after.sessionId === second.sessionId ? 'same' : 'new', 'same', 'a rewound chat keeps its id')
  check(await asked(after.sessionId), 'apple damson', 'a rewound chat drops the message and what followed')

  const history = await loadChat(after.sessionId, project, project, cards)
  const loaded = history.filter((i) => i.kind === 'user').at(-1)
  check(loaded?.kind === 'user' && loaded.messageId === after.messageId ? 'ours' : 'other', 'ours', "a message keeps the app's id in the saved chat")
} finally {
  for (const id of sessions) await deleteChat(id, project, cards).catch(() => {})
  rmSync(project, { recursive: true, force: true })
}
console.log(failures ? `${failures} FAILED` : 'all passed')
process.exit(failures ? 1 : 0)
