// Git worktrees for chats: a chat can start in a new folder beside the project, on a new
// branch, so several chats can change the same project at once without touching each
// other's files. The naming is pure; the git commands go through a `ProgramRunner` (the
// user's own `git`, no shell), like the Git panel's. Tested on throwaway repositories in
// test/worktree.test.ts.
//
// Removing one is where work could be lost, so it is checked from every side first (see
// `planRemoval` in stores/worktrees.ts), and only ever done with `git worktree remove` without --force, which
// itself refuses a worktree with changes or untracked files. Files git ignores (.env,
// node_modules) are deleted by it, so they are listed for the user beforehand.

import type { ProgramRunner } from '../plugins/programs'
import { branchProblem } from './parse'
import { Repo } from './repo'

const MS = 2 * 60_000
const ALWAYS = ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false']
const QUIET_HOOKS = ['-c', 'core.hooksPath=/dev/null']
const ENV = { GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no' }

/** The prefix of the branches Tinkr makes, so they are easy to tell apart. */
export const BRANCH_PREFIX = 'tinkr/'
const MAX_SLUG = 32
/** Names Windows keeps for devices; a ref file can't be called that. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/

/**
 * A short, safe name from what the chat starts with: lowercase ASCII words joined by
 * hyphens, cut at a word under 32 characters. "chat" if nothing usable is left.
 */
export function slugFrom(text: string): string {
  const words = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // accents off their letters
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
  let slug = ''
  for (const word of words) {
    const next = slug ? `${slug}-${word}` : word
    if (next.length > MAX_SLUG) {
      if (!slug) slug = word.slice(0, MAX_SLUG)
      break
    }
    slug = next
  }
  if (!slug) return 'chat'
  return RESERVED.test(slug) ? `${slug}-chat` : slug
}

/** The folder name and branch for try number `n` (1 = no number). */
export function worktreeNames(repoName: string, slug: string, n = 1) {
  const suffix = n > 1 ? `-${n}` : ''
  return { folderName: `${repoName}-${slug}${suffix}`, branch: `${BRANCH_PREFIX}${slug}${suffix}` }
}

/** The first names that aren't taken; `taken` says whether a folder name or branch is. */
export async function freeNames(repoName: string, slug: string, taken: (names: { folderName: string; branch: string }) => Promise<boolean>) {
  for (let n = 1; n <= 50; n++) {
    const names = worktreeNames(repoName, slug, n)
    if (!(await taken(names))) return names
  }
  throw new Error(`no free name for a worktree called ${slug}`)
}

export interface WorktreeEntry {
  path: string
  head: string | null
  /** e.g. "tinkr/fix-login"; null when detached. */
  branch: string | null
  bare: boolean
  locked: boolean
  prunable: boolean
}

/** `git worktree list --porcelain`: blocks of lines, one per worktree; the main one first. */
export function parseWorktreeList(text: string): WorktreeEntry[] {
  const out: WorktreeEntry[] = []
  for (const block of text.split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/).filter(Boolean)
    const path = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length)
    if (!path) continue
    const value = (key: string) => lines.find((l) => l === key || l.startsWith(`${key} `))
    const branch = value('branch')?.slice('branch '.length) ?? null
    out.push({
      path,
      head: value('HEAD')?.slice('HEAD '.length) ?? null,
      branch: branch?.startsWith('refs/heads/') ? branch.slice('refs/heads/'.length) : branch,
      bare: !!value('bare'),
      locked: !!value('locked'),
      prunable: !!value('prunable'),
    })
  }
  return out
}

/** Runs git in `cwd`. `quiet` is for looking: no hooks and no optional locks. */
function git(run: ProgramRunner, cwd: string, args: string[], quiet = true) {
  const extra = quiet ? [...QUIET_HOOKS, '--no-optional-locks'] : []
  return run({ program: 'git', args: [...ALWAYS, ...extra, ...args], cwd, input: null, timeoutMs: MS, env: ENV })
}

function said(r: { stderr: string; stdout: string; code: number | null }) {
  const lines = `${r.stderr}\n${r.stdout}`.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('hint:'))
  return lines.slice(0, 8).join('\n') || `git failed (exit code ${r.code ?? 'none'})`
}

async function read(run: ProgramRunner, cwd: string, args: string[]) {
  const r = await git(run, cwd, args)
  if (r.code !== 0) throw new Error(said(r))
  if (r.truncated) throw new Error('git printed more than Tinkr can read')
  return r.stdout
}

/**
 * If `folder` is the top folder of a repository (or worktree), that folder as git spells
 * it; null otherwise. Git resolves links and short names, so its spelling may differ from
 * `folder`: whether it's the top is asked of git (an empty prefix), never compared as text.
 */
export async function topLevel(run: ProgramRunner, folder: string): Promise<string | null> {
  const r = await git(run, folder, ['rev-parse', '--show-toplevel', '--show-prefix']).catch(() => null)
  if (!r || r.code !== 0) return null
  const [top, prefix] = r.stdout.split(/\r?\n/)
  return top && !prefix ? top : null
}

/** What a new worktree starts from: the branch checked out (or the commit, when detached); null before the first commit. */
export async function currentBase(run: ProgramRunner, root: string): Promise<{ ref: string; label: string } | null> {
  const head = await git(run, root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
  if (head.code !== 0) return null
  const branch = await git(run, root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  const name = branch.code === 0 ? branch.stdout.trim() : ''
  if (name && !branchProblem(name)) return { ref: name, label: name }
  const commit = head.stdout.trim()
  return { ref: commit, label: commit.slice(0, 8) }
}

export async function branchExists(run: ProgramRunner, root: string, name: string) {
  return (await git(run, root, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`])).code === 0
}

export async function listWorktrees(run: ProgramRunner, cwd: string) {
  return parseWorktreeList(await read(run, cwd, ['worktree', 'list', '--porcelain']))
}

/**
 * `git worktree add --no-track -b <branch> <folder> <base>`, run in the repository's top
 * folder. Its checkout hook runs, as in a terminal: the user asked for this.
 */
export async function addWorktree(run: ProgramRunner, root: string, folder: string, branch: string, base: string) {
  const problem = branchProblem(branch)
  if (problem) throw new Error(problem)
  if (base.startsWith('-')) throw new Error(`"${base}" can't be a starting point.`)
  const r = await git(run, root, ['worktree', 'add', '--no-track', '-b', branch, '--', folder, base], false)
  if (r.code !== 0) throw new Error(said(r))
}

/** What is in a worktree that removing it would lose or that git would refuse over. */
export interface WorktreeState {
  /** Changed, staged, conflicted or untracked paths (removing is refused while there are any). */
  changes: string[]
  /** Paths git ignores; removing the worktree deletes them. Folders end in "/". */
  ignored: string[]
  /** A merge, rebase, cherry-pick or revert stopped half way. */
  operation: string | null
}

export async function worktreeState(run: ProgramRunner, folder: string): Promise<WorktreeState> {
  const [status, ignored, operation] = await Promise.all([
    read(run, folder, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none']),
    read(run, folder, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']),
    new Repo(run, folder).operation(),
  ])
  // Each entry is "XY path"; a rename is followed by its old path as a separate entry.
  const changes: string[] = []
  const parts = status.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]!
    if (entry.length < 4) continue
    changes.push(entry.slice(3))
    if (entry[0] === 'R' || entry[0] === 'C') i++
  }
  return { changes, ignored: ignored.split('\0').filter(Boolean), operation }
}

/** How many commits on `branch` are on no other branch and no remote (0: deleting it loses nothing). */
export async function commitsOnlyOn(run: ProgramRunner, root: string, branch: string) {
  const problem = branchProblem(branch)
  if (problem) throw new Error(problem)
  const out = await read(run, root, ['rev-list', '--count', `refs/heads/${branch}`, '--not', `--exclude=${branch}`, '--branches', '--remotes'])
  return Number(out.trim()) || 0
}

/** `git worktree remove` without --force: git refuses if anything tracked or untracked would be lost. */
export async function removeWorktree(run: ProgramRunner, cwd: string, folder: string) {
  const r = await git(run, cwd, ['worktree', 'remove', '--', folder], false)
  if (r.code !== 0) throw new Error(said(r))
}

/** Drop git's records of worktrees whose folders are gone (nothing on disk is touched). */
export async function pruneWorktrees(run: ProgramRunner, cwd: string) {
  const r = await git(run, cwd, ['worktree', 'prune'], false)
  if (r.code !== 0) throw new Error(said(r))
}

/** `git branch -d`, never -D: git refuses a branch not merged into HEAD or its upstream. True if it was deleted. */
export async function deleteMergedBranch(run: ProgramRunner, cwd: string, branch: string) {
  if (branchProblem(branch)) return false
  return (await git(run, cwd, ['branch', '-d', '--', branch], false)).code === 0
}
