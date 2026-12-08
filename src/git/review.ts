// "Compare with main": what the branch changes since it left the main branch, uncommitted
// work included, and the user's comments on it. Reading only. No DOM (test/branchReview.test.ts).

import type { CodeRef } from '../chat/refs'
import type { Change, Kind } from './parse'

export interface ReviewedFile extends Change {
  /** Git can't show it as text. */
  binary?: boolean
  added?: number
  removed?: number
}

export interface ReviewComment {
  /** Relative to the repository's top folder. */
  path: string
  /** 1-based, in the file as it is now; null for the file as a whole. */
  line: number | null
  /** That line's text when the comment was made. */
  code: string
  text: string
}

/** `git diff --name-status -z -M` and `git diff --numstat -z -M` of the same two things. */
export function parseChanged(names: string, numbers: string): ReviewedFile[] {
  const files: ReviewedFile[] = []
  const parts = names.split('\0')
  for (let i = 0; i < parts.length - 1; ) {
    const status = parts[i++]![0]!
    const renamed = status === 'R' || status === 'C'
    const from = renamed ? parts[i++] : undefined
    const path = parts[i++]!
    const kind: Kind = status === 'A' || status === 'C' ? 'A' : status === 'D' ? 'D' : status === 'R' ? 'R' : 'M'
    files.push({ path, kind, ...(status === 'R' ? { from } : {}) })
  }
  const stats = numbers.split('\0')
  for (let i = 0; i < stats.length; i++) {
    const found = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(stats[i]!)
    if (!found) continue
    // A rename has an empty name here, followed by the old and the new one.
    let path = found[3]!
    if (!path) path = stats[(i += 2)]!
    const file = files.find((f) => f.path === path)
    if (!file) continue
    if (found[1] === '-') file.binary = true
    else Object.assign(file, { added: Number(found[1]), removed: Number(found[2]) })
  }
  return files
}

/** The tracked changes plus the files git doesn't know yet, by path. */
export function withUntracked(changed: ReviewedFile[], unstaged: Change[]): ReviewedFile[] {
  const have = new Set(changed.map((f) => f.path))
  const fresh = unstaged.filter((c) => c.kind === 'U' && !have.has(c.path)).map((c): ReviewedFile => ({ path: c.path, kind: 'U' }))
  return [...changed, ...fresh].sort((a, b) => a.path.localeCompare(b.path))
}

/** One comment per place: an empty text removes it. */
export function setComment(comments: ReviewComment[], next: ReviewComment): ReviewComment[] {
  const others = comments.filter((c) => c.path !== next.path || c.line !== next.line)
  const text = next.text.trim()
  const all = text ? [...others, { ...next, text }] : others
  return all.sort((a, b) => a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0))
}

/**
 * The comments as one message and the code references to go with it. `shown` gives a
 * file's path as the chat names it, and `full` its path on disk.
 */
export function reviewMessage(comments: ReviewComment[], base: string, shown: (path: string) => string, full: (path: string) => string) {
  const refs: CodeRef[] = comments
    .filter((c) => c.line !== null)
    .map((c) => ({ path: full(c.path), relPath: shown(c.path), fromLine: c.line!, toLine: c.line!, text: c.code, purpose: 'change' }))
  const items = comments.map((c, i) => `${i + 1}. \`${shown(c.path)}${c.line === null ? '' : `:${c.line}`}\`: ${c.text.replace(/\n/g, '\n   ')}`)
  return { text: `My review comments on this branch's changes since ${base}:\n\n${items.join('\n')}`, refs }
}
