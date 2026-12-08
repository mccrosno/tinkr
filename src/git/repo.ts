// The git commands behind the Changes panel and the branch menu. Tinkr runs the user's own
// `git` without a shell. Reading happens by itself, so it never runs hooks; what the user
// presses runs as it would in a terminal, hooks included. Nothing may wait for typing.

import type { ProgramResult } from '../plugins/api'
import type { ProgramRunner } from '../plugins/programs'
import { BRANCH_FORMAT, LOG_FORMAT, STASH_FORMAT, branchProblem, parseBranches, parseLog, parseStashes, parseStatus, type Change, type Stash } from './parse'
import { parseChanged } from './review'

const LOCAL_MS = 2 * 60_000
const NETWORK_MS = 5 * 60_000
/** A setting that names a program for git to run while merely looking. */
const ALWAYS = ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false']
const QUIET_HOOKS = ['-c', 'core.hooksPath=/dev/null']
// No password prompt or editor can appear: there is nowhere to type into it.
const ENV = { GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no' }

export type Operation = 'merge' | 'rebase' | 'cherry-pick' | 'revert'
export type Keep = 'soft' | 'mixed' | 'hard'

/** What git said went wrong. */
export function complaint({ stderr, stdout, code }: ProgramResult) {
  const text = `${stderr}\n${stdout}`.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l && !l.startsWith('hint:'))
  return text.slice(0, 12).join('\n') || `git failed (exit code ${code})`
}

export class Repo {
  /** `root` is the repository's top folder: paths given to these methods are relative to it. */
  constructor(private run: ProgramRunner, readonly root: string) {}

  /** The repository holding `folder`, or null if it is in none (or git isn't installed). */
  static async find(run: ProgramRunner, folder: string): Promise<Repo | null> {
    const found = await run({ program: 'git', args: [...ALWAYS, 'rev-parse', '--show-toplevel'], cwd: folder, input: null, timeoutMs: LOCAL_MS, env: ENV })
    return found.code === 0 ? new Repo(run, found.stdout.trim()) : null
  }

  private exec(args: string[], timeoutMs = LOCAL_MS, input: string | null = null, extra: string[] = []) {
    return this.run({ program: 'git', args: [...ALWAYS, ...extra, '--literal-pathspecs', ...args], cwd: this.root, input, timeoutMs, env: ENV })
  }

  /** For looking: no hooks, and no lock that could get in a running command's way. */
  private async read(args: string[]) {
    const result = await this.exec(['--no-optional-locks', ...args], LOCAL_MS, null, QUIET_HOOKS)
    if (result.code !== 0) throw new Error(complaint(result))
    if (result.truncated) throw new Error('git printed more than Tinkr can read')
    return result.stdout
  }

  /** For what the user asked to be done. */
  private async act(args: string[], timeoutMs?: number, input?: string) {
    const result = await this.exec(args, timeoutMs, input)
    if (result.code !== 0) throw new Error(complaint(result))
  }

  private async succeeds(args: string[]) {
    return (await this.exec(args, LOCAL_MS, null, QUIET_HOOKS)).code === 0
  }

  status = async () => parseStatus(await this.read(['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']))
  branches = async () => parseBranches(await this.read(['for-each-ref', '--sort=-committerdate', `--format=${BRANCH_FORMAT}`, 'refs/heads', 'refs/remotes']))
  stashes = async () => parseStashes(await this.read(['stash', 'list', `--format=${STASH_FORMAT}`]))

  /** Newest first; empty before the first commit. */
  async log(range = 'HEAD', limit = 50) {
    if (!(await this.succeeds(['rev-parse', '--verify', '--quiet', 'HEAD']))) return []
    return parseLog(await this.read(['log', `--max-count=${limit}`, `--format=${LOG_FORMAT}`, range, '--']))
  }

  /** The history to draw: this branch and the one it follows on the server, children before parents. */
  async graph(limit = 50) {
    if (!(await this.succeeds(['rev-parse', '--verify', '--quiet', 'HEAD']))) return { commits: [], unpushed: [] }
    const follows = (await this.succeeds(['rev-parse', '--verify', '--quiet', '@{upstream}'])) ? ['@{upstream}'] : []
    const [log, local] = await Promise.all([
      this.read(['log', '--date-order', `--max-count=${limit}`, `--format=${LOG_FORMAT}`, 'HEAD', ...follows, '--']),
      // On no remote at all: not pushed, whatever the branch follows.
      this.read(['rev-list', `--max-count=${limit}`, 'HEAD', '--not', '--remotes', '--']),
    ])
    return { commits: parseLog(log), unpushed: local.split('\n').filter(Boolean) }
  }

  /** The commits that would leave the branch on a reset to `commit`. */
  after = async (commit: string) => (await this.read(['rev-list', `${commit}..HEAD`, '--'])).split('\n').filter(Boolean)

  /** The commits a rebase onto `onto` would move. Merge commits are not replayed. */
  moving = async (onto: string) => parseLog(await this.read(['log', '--no-merges', `--format=${LOG_FORMAT}`, `${this.named(onto)}..HEAD`, '--']))

  async filesOf(commit: string) {
    return (await this.read(['show', '--format=', '--name-only', '--first-parent', '-z', commit, '--'])).split('\0').filter(Boolean)
  }

  /** What has stopped half way, if anything. */
  async operation(): Promise<Operation | null> {
    if (await this.succeeds(['rebase', '--show-current-patch'])) return 'rebase'
    const head = (name: string) => this.succeeds(['rev-parse', '--verify', '--quiet', name])
    if (await head('MERGE_HEAD')) return 'merge'
    if (await head('CHERRY_PICK_HEAD')) return 'cherry-pick'
    if (await head('REVERT_HEAD')) return 'revert'
    return null
  }

  /** The text of a file as of `rev` ("HEAD", or "" for what is staged); empty if it isn't there. */
  async textAt(rev: string, path: string) {
    const result = await this.exec(['show', `${rev}:${path}`], LOCAL_MS, null, QUIET_HOOKS)
    return result.code === 0 ? result.stdout : ''
  }

  stage = (paths: string[]) => this.act(['add', '-A', '--', ...paths])
  // `reset` rather than `restore --staged`: it also works before the first commit.
  unstage = (paths: string[]) => this.act(['reset', '--quiet', '--', ...paths])

  /** Throw away what isn't staged. A file git doesn't know yet is deleted. */
  discard = (change: Change) => this.act(change.kind === 'U' ? ['clean', '--force', '--quiet', '--', change.path] : ['restore', '--worktree', '--', change.path])

  commit = (message: string, amend = false) =>
    // The message goes in on input, so no text is ever read as an option. Amending without one keeps the old.
    amend && !message ? this.act(['commit', '--amend', '--no-edit']) : this.act(['commit', ...(amend ? ['--amend'] : []), '--file=-'], LOCAL_MS, message)

  undoLastCommit = () => this.act(['reset', '--soft', 'HEAD~1'])

  fetch = (prune = true) => this.act(prune ? ['fetch', '--prune'] : ['fetch'], NETWORK_MS)
  /** Only moving forward: a branch that has split from its server copy is merged or rebased on purpose. */
  pull = () => this.act(['pull', '--ff-only'], NETWORK_MS)

  async push(force = false) {
    const { branch, upstream } = await this.status()
    if (!branch) throw new Error('No branch is checked out.')
    // With lease: refused if the server has commits this copy hasn't seen.
    const args = ['push', ...(force ? ['--force-with-lease'] : [])]
    await this.act(upstream ? args : [...args, '--set-upstream', 'origin', branch], NETWORK_MS)
  }

  private named(name: string) {
    const problem = branchProblem(name)
    if (problem) throw new Error(problem)
    return name
  }

  switchTo = (name: string) => this.act(['switch', '--no-guess', this.named(name)])
  /** A local branch following `remoteName` ("origin/topic"). */
  track = (remoteName: string) => this.act(['switch', '--track', this.named(remoteName)])
  create = (name: string, from: string) => this.act(['switch', '--no-track', '--create', this.named(name), this.named(from)])

  /** The branch new work usually starts from on the server, e.g. "origin/main". */
  async defaultBranch() {
    const found = await this.exec(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], LOCAL_MS, null, QUIET_HOOKS)
    return found.code === 0 ? found.stdout.trim() : null
  }

  /** Where this branch left the main branch, and the main branch's name; null if there is none to find. */
  async reviewBase() {
    const exists = (name: string) => this.succeeds(['rev-parse', '--verify', '--quiet', `${name}^{commit}`])
    const head = await this.defaultBranch()
    for (const name of [...(head ? [head] : []), 'origin/main', 'origin/master', 'main', 'master']) {
      if (!(await exists(name))) continue
      const found = await this.exec(['merge-base', name, 'HEAD'], LOCAL_MS, null, QUIET_HOOKS)
      if (found.code === 0) return { name, commit: found.stdout.trim() }
    }
    return null
  }

  /** Everything tracked that differs from `commit`, committed or not. */
  async changedSince(commit: string) {
    const diff = (what: string) => this.read(['diff', what, '-z', '--find-renames', '--no-ext-diff', '--no-textconv', commit, '--'])
    const [names, numbers] = await Promise.all([diff('--name-status'), diff('--numstat')])
    return parseChanged(names, numbers)
  }

  /** How many bytes a file was at `rev`; 0 if it wasn't there. */
  async sizeAt(rev: string, path: string) {
    const result = await this.exec(['cat-file', '-s', `${rev}:${path}`], LOCAL_MS, null, QUIET_HOOKS)
    return result.code === 0 ? Number(result.stdout.trim()) : 0
  }

  // --autostash: uncommitted changes are put aside by git, and come back when it ends or is aborted.
  merge = (name: string) => this.act(['merge', '--autostash', '--no-edit', this.named(name)])
  rebase = (name: string) => this.act(['rebase', '--autostash', this.named(name)])
  proceed = (op: Operation) => this.act(op === 'merge' ? ['commit', '--no-edit'] : [op, '--continue'])
  abort = (op: Operation) => this.act([op, '--abort'])
  skip = (op: Operation) => this.act([op, '--skip'])

  /** `commit` is a full hash from the log. */
  reset = (commit: string, keep: Keep) => this.act(['reset', `--${keep}`, commit, '--'])
  /** Go back to where a reset left from. After a hard one, `--keep` refuses to overwrite newer edits. */
  undoReset = (commit: string, keep: Keep) => this.act(['reset', `--${keep === 'hard' ? 'keep' : keep}`, commit, '--'])

  stashPush = (message: string) => this.act(['stash', 'push', '--include-untracked', ...(message ? ['--message', message] : [])])

  /** Stashes are numbered from the newest, so check the number still means the same one. */
  private async same(stash: Stash) {
    const now = (await this.stashes()).find((s) => s.id === stash.id)
    if (!now) throw new Error('That stash is gone.')
    return now.name
  }
  stashApply = async (stash: Stash) => this.act(['stash', 'apply', await this.same(stash)])
  stashPop = async (stash: Stash) => this.act(['stash', 'pop', await this.same(stash)])
  stashDrop = async (stash: Stash) => this.act(['stash', 'drop', await this.same(stash)])

  /** Keep or delete a file one side deleted. */
  settle = (path: string, keep: boolean) => (keep ? this.stage([path]) : this.act(['rm', '--quiet', '--force', '--', path]))
}
