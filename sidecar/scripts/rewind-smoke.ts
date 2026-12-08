// Live check of putting files back on a rewind (Claude Code's file checkpointing), against
// the real Claude Code CLI and without the app. Your real Claude Code login: three short
// turns on Haiku, a cent or two. Everything happens in temporary folders, including Tinkr's
// config folder (TINKR_CONFIG_DIR), and the chats are deleted afterwards.
// Usage: bun sidecar/scripts/rewind-smoke.ts

import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FileRewind, SidecarEvent } from '../../shared/protocol'

const temp = (name: string) => realpathSync.native(mkdtempSync(join(tmpdir(), name)))
const project = temp('tinkr-rewind-smoke-')
const config = temp('tinkr-rewind-config-')
process.env.TINKR_CONFIG_DIR = config

const { Agent } = await import('../src/agent')
const { findCli } = await import('../src/cli')
const { branchChat, deleteChat } = await import('../src/history')
const { MIN_CLI_VERSION } = await import('../src/sdkVersion.generated')
const { rewindFiles, ledgerDir } = await import('../src/checkpoints')

const cli = await findCli(MIN_CLI_VERSION)
if (cli.state !== 'ok') throw new Error(`Claude Code CLI: ${cli.state}`)
const cliPath = cli.path

let events: SidecarEvent[] = []
const agent = new Agent(() => cliPath, (e) => void events.push(e))
const sessions = new Set<string>()
let n = 0
async function turn(sessionId: string | null, text: string, resumeAt?: string) {
  const messageId = randomUUID()
  events = []
  // Tinkr's own bypass: nothing is asked, Tinkr's refusals still apply.
  await agent.send(`t${++n}`, sessionId, text, { cwd: project, model: 'haiku', mode: 'bypass', messageId, resumeAt })
  const done = events.find((e) => e.type === 'turnFinished')
  if (done?.type !== 'turnFinished' || done.outcome !== 'success' || !done.sessionId) throw new Error(`turn failed: ${JSON.stringify(done)}`)
  sessions.add(done.sessionId)
  return { sessionId: done.sessionId, messageId }
}

const file = (name: string) => join(project, name)
const read = (name: string) => (existsSync(file(name)) ? readFileSync(file(name), 'utf8') : null)
const states = (r: FileRewind) =>
  r.files
    .map((f) => `${f.path.slice(project.length + 1)}:${f.state}`)
    .sort()
    .join(' ')
let failures = 0
function check(got: unknown, want: unknown, what: string) {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) failures++
  console.log(ok ? 'PASS' : 'FAIL', what, ok ? '' : `(got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)})`)
}

try {
  writeFileSync(file('a.txt'), 'one\n')
  const first = await turn(null, 'Use the Write tool to replace the whole content of a.txt with exactly: two. Do nothing else and reply in one word.')
  const second = await turn(
    first.sessionId,
    'Use the Write tool to create b.txt containing exactly: new. Then use the Bash tool to run: echo shell > c.txt. Do nothing else and reply in one word.',
  )
  check([read('a.txt')?.trim(), read('b.txt')?.trim()], ['two', 'new'], "Claude's edits happened")
  const shellRan = read('c.txt') !== null
  if (!shellRan) console.log('NOTE Claude did not run the shell command, so that check is skipped')
  check(readdirSync(ledgerDir(config)).length > 0, true, "Tinkr kept a record of Claude's edits")

  const preview = await rewindFiles(cliPath, { sessionId: second.sessionId, messageId: first.messageId, cwd: project, dryRun: true })
  check([preview.canRewind, states(preview)], [true, 'a.txt:claude b.txt:claude'], 'a dry run lists the files, as Claude left them')
  check([read('a.txt')?.trim(), read('b.txt')?.trim()], ['two', 'new'], 'and changes nothing')

  writeFileSync(file('a.txt'), 'edited by the user\n')
  const again = await rewindFiles(cliPath, { sessionId: second.sessionId, messageId: first.messageId, cwd: project, dryRun: true })
  check(states(again), 'a.txt:changed b.txt:claude', 'a file changed since Claude edited it is told apart')

  const stale = await rewindFiles(cliPath, { sessionId: second.sessionId, messageId: first.messageId, cwd: project, dryRun: false, expect: preview.files })
  check([stale.canRewind, read('a.txt')], [false, 'edited by the user\n'], 'a rewind the user saw before that change is refused')

  const done = await rewindFiles(cliPath, { sessionId: second.sessionId, messageId: first.messageId, cwd: project, dryRun: false, expect: again.files })
  check([done.canRewind, read('a.txt'), read('b.txt')], [true, 'one\n', null], 'a rewind puts the files back as they were before the message')
  if (shellRan) check(read('c.txt') !== null, true, 'a file a shell command made is left alone')
  const backup = done.backupDir ? readdirSync(done.backupDir).sort() : []
  check(backup, ['1-a.txt', '2-b.txt', 'files.json'], 'the replaced files were copied first')
  if (done.backupDir) check(readFileSync(join(done.backupDir, '1-a.txt'), 'utf8'), 'edited by the user\n', "including the user's change")

  const after = await rewindFiles(cliPath, { sessionId: second.sessionId, messageId: first.messageId, cwd: project, dryRun: true })
  check([after.canRewind, after.files.length], [true, 0], 'afterwards there is nothing left to put back')

  const unknown = await rewindFiles(cliPath, { sessionId: second.sessionId, messageId: randomUUID(), cwd: project, dryRun: true })
  check(unknown.canRewind, false, 'a message without a checkpoint is said to have none')
  console.log('     ', unknown.error)

  // The chat itself is rewound as before, and goes on.
  const branch = await branchChat(second.sessionId, first.messageId, 'rewind', project)
  const third = await turn(branch.sessionId, 'Use the Write tool to create d.txt containing exactly: later. Reply in one word.', branch.resumeAt)
  check(read('d.txt')?.trim(), 'later', 'the rewound chat goes on')
  const later = await rewindFiles(cliPath, { sessionId: third.sessionId, messageId: third.messageId, cwd: project, dryRun: true })
  check([later.canRewind, states(later)], [true, 'd.txt:claude'], 'and its new message can be rewound too')
} finally {
  for (const id of sessions) await deleteChat(id, project).catch(() => {})
  for (const dir of [project, config]) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      console.log(`(couldn't remove ${dir}; a CLI may still hold it)`)
    }
  }
}
console.log(failures ? `${failures} FAILED` : 'all passed')
process.exit(failures ? 1 : 0)
