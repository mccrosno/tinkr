// Reading what git prints, and the conflict markers it leaves in files. No imports, so it
// is tested on its own (test/git.test.ts).

export type Kind = 'M' | 'A' | 'D' | 'R' | 'U'

export interface Change {
  /** Relative to the repository's top folder, with forward slashes. */
  path: string
  kind: Kind
  /** The old name of a renamed file. */
  from?: string
}

export interface Status {
  /** Null while no branch is checked out (a rebase, or a checked-out commit). */
  branch: string | null
  head: string | null
  upstream: string | null
  ahead: number
  behind: number
  staged: Change[]
  unstaged: Change[]
  /** Unmerged files. `code` is git's two letters: UU both changed, UD they deleted, DU you deleted. */
  conflicts: { path: string; code: string }[]
}

const kindOf = (letter: string): Kind => (letter === 'A' || letter === 'D' || letter === 'R' ? letter : letter === 'C' ? 'A' : 'M')

/** `git status --porcelain=v2 --branch -z` */
export function parseStatus(output: string): Status {
  const status: Status = { branch: null, head: null, upstream: null, ahead: 0, behind: 0, staged: [], unstaged: [], conflicts: [] }
  const parts = output.split('\0')
  /** The text after `count` space-separated fields: a path may hold spaces. */
  const rest = (line: string, count: number) => line.split(' ').slice(count).join(' ')
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i]!
    if (line.startsWith('# branch.')) {
      const [, key, ...value] = line.split(' ')
      if (key === 'branch.head') status.branch = value[0] === '(detached)' ? null : value[0]!
      if (key === 'branch.oid') status.head = value[0] === '(initial)' ? null : value[0]!
      if (key === 'branch.upstream') status.upstream = value[0]!
      if (key === 'branch.ab') {
        status.ahead = Number(value[0]!.slice(1))
        status.behind = Number(value[1]!.slice(1))
      }
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const renamed = line[0] === '2'
      const [x, y] = [line[2]!, line[3]!]
      const path = rest(line, renamed ? 9 : 8)
      const from = renamed ? parts[++i] : undefined
      if (x !== '.') status.staged.push({ path, kind: kindOf(x), from })
      if (y !== '.') status.unstaged.push({ path, kind: kindOf(y) })
    } else if (line.startsWith('u ')) {
      status.conflicts.push({ path: rest(line, 10), code: line.slice(2, 4) })
    } else if (line.startsWith('? ')) {
      status.unstaged.push({ path: line.slice(2), kind: 'U' })
    }
  }
  return status
}

export interface Branch {
  name: string
  remote: boolean
  current: boolean
  subject: string
  when: string
  upstream: string | null
  ahead: number
  behind: number
}

export const BRANCH_FORMAT = ['%(HEAD)', '%(refname)', '%(upstream:short)', '%(upstream:track)', '%(committerdate:relative)', '%(contents:subject)'].join('%00')

/** `git for-each-ref --format=BRANCH_FORMAT refs/heads refs/remotes`: local branches, then those only on a server. */
export function parseBranches(output: string): Branch[] {
  const all = output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [head, ref = '', upstream, track = '', when = '', subject = ''] = line.split('\0')
      const remote = ref.startsWith('refs/remotes/')
      return {
        name: ref.replace(/^refs\/(heads|remotes)\//, ''),
        remote,
        current: head === '*',
        subject,
        when,
        upstream: upstream || null,
        ahead: Number(track.match(/ahead (\d+)/)?.[1] ?? 0),
        behind: Number(track.match(/behind (\d+)/)?.[1] ?? 0),
      }
    })
  const local = all.filter((b) => !b.remote)
  const have = new Set(local.map((b) => b.name))
  const only = all.filter((b) => b.remote && !b.name.endsWith('/HEAD') && !have.has(b.name.slice(b.name.indexOf('/') + 1)))
  return [...local, ...only]
}

export interface Commit {
  id: string
  short: string
  subject: string
  when: string
  author: string
  parents: string[]
  /** The branches and tags pointing here, as git decorates them ("HEAD -> main", "origin/main"). */
  refs: string[]
}

/** Git's "3 hours ago" as "3h", for rows with no room for the words. */
export function shortWhen(when: string): string {
  const found = /^(\d+) (second|minute|hour|day|week|month|year)/.exec(when)
  if (!found) return when
  const unit = found[2]!
  return found[1] + (unit === 'month' ? 'mo' : unit[0])
}

export const LOG_FORMAT = '%H%x00%h%x00%s%x00%cr%x00%an%x00%P%x00%D'

export const parseLog = (output: string): Commit[] =>
  output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [id = '', short = '', subject = '', when = '', author = '', parents = '', refs = ''] = line.split('\0')
      return { id, short, subject, when, author, parents: parents.split(' ').filter(Boolean), refs: refs.split(', ').filter(Boolean) }
    })

export interface Stash {
  /** "stash@{0}" */
  name: string
  id: string
  subject: string
  when: string
}

export const STASH_FORMAT = '%gd%x00%H%x00%gs%x00%cr'

export const parseStashes = (output: string): Stash[] =>
  output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [name = '', id = '', subject = '', when = ''] = line.split('\0')
      return { name, id, subject, when }
    })

/** Why this can't be a new branch's name, or null if it can. */
export function branchProblem(name: string): string | null {
  const bad = !name || /^[-./]|[./]$|\.\.|\/\/|@\{|[\s~^:?*[\\\x00-\x1f\x7f]|\.lock($|\/)/.test(name) || name === 'HEAD' || name === '@'
  return bad ? `"${name}" can't be a branch name.` : null
}

export interface ConflictBlock {
  /** Character offsets of the whole block, markers included, up to the end of its last line. */
  from: number
  to: number
  /** The text of each side, ending in a newline unless the side is empty. */
  first: string
  second: string
}

/** The `<<<<<<<` … `=======` … `>>>>>>>` blocks in a file. A "|||||||" base section is left out. */
export function conflictBlocks(text: string): ConflictBlock[] {
  const blocks: ConflictBlock[] = []
  let from = 0
  let first = ''
  let second = ''
  let part: 'none' | 'first' | 'base' | 'second' = 'none'
  let at = 0
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const marker = line.replace(/\r?\n$/, '')
    if (/^<{7}( |$)/.test(marker)) {
      part = 'first'
      from = at
      first = second = ''
    } else if (part === 'first' && /^\|{7}( |$)/.test(marker)) part = 'base'
    else if ((part === 'first' || part === 'base') && marker === '=======') part = 'second'
    else if (part === 'second' && /^>{7}( |$)/.test(marker)) {
      blocks.push({ from, to: at + line.length, first, second })
      part = 'none'
    } else if (part === 'first') first += line
    else if (part === 'second') second += line
    at += line.length
  }
  return blocks
}
