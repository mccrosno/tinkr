// tk-diff's data, without a page: a unified diff made from two texts, unchanged lines
// folded down to the context asked for, rows paired for side by side, and the line cap.
// Reading a unified diff (and marking the words that changed) is the diff card's own
// `parseDiff` (chat/blocks/diff.ts); what is made here is fed to it, so both views agree.

import { diff as diffStrings } from '@codemirror/merge'
import type { DiffFile, DiffRow } from '../../../chat/blocks/diff'

/** Lines drawn at most; the rest are counted in a note. */
export const DIFF_MAX_LINES = 3000
/** Lines read from each text at most when comparing two. */
const COMPARE_MAX_LINES = 20_000

/**
 * Each distinct line as one character, so a character diff of the two strings is a line diff.
 * Characters skip the surrogate range (the diff keeps pairs together, which would merge two
 * lines into one). Null when there are more distinct lines than characters to give them.
 */
function lineKeys(a: string[], b: string[]): [string, string] | null {
  const codes = new Map<string, string>()
  let next = 0x100
  const key = (line: string) => {
    let c = codes.get(line)
    if (c === undefined) {
      if (next === 0xd800) next = 0xe000
      if (next > 0xfffd) return null
      c = String.fromCharCode(next++)
      codes.set(line, c)
    }
    return c
  }
  const parts: string[][] = [[], []]
  for (const [side, lines] of [a, b].entries()) {
    for (const line of lines) {
      const c = key(line)
      if (c === null) return null
      parts[side]!.push(c)
    }
  }
  return [parts[0]!.join(''), parts[1]!.join('')]
}

/** Changed ranges of lines, [fromA, toA) replaced by [fromB, toB), in order. */
export function lineChanges(a: string[], b: string[]): { fromA: number; toA: number; fromB: number; toB: number }[] {
  const keys = lineKeys(a, b)
  // Too many different lines to compare: everything changed.
  if (!keys) return a.length || b.length ? [{ fromA: 0, toA: a.length, fromB: 0, toB: b.length }] : []
  // A time limit, so two very different texts give a rougher answer rather than a stall.
  return diffStrings(keys[0], keys[1], { scanLimit: 5000, timeout: 200 }).map((c) => ({ fromA: c.fromA, toA: c.toA, fromB: c.fromB, toB: c.toB }))
}

const splitLines = (text: string) => {
  // An empty text has no lines (not one empty line).
  if (text === '') return []
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  // A final line break doesn't make another line.
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines.length > COMPARE_MAX_LINES ? lines.slice(0, COMPARE_MAX_LINES) : lines
}

/**
 * Two texts → a unified diff with `context` unchanged lines around each change (as `diff -u`
 * writes it), named `name` when given. Empty when they are the same.
 */
export function unifiedDiff(before: string, after: string, name = '', context = 3): string {
  const a = splitLines(before)
  const b = splitLines(after)
  const changes = lineChanges(a, b)
  if (!changes.length) return ''
  const out: string[] = []
  if (name) out.push(`--- a/${name}`, `+++ b/${name}`)
  let i = 0
  while (i < changes.length) {
    // Changes whose context touches go in one hunk.
    let j = i
    while (j + 1 < changes.length && changes[j + 1]!.fromA - changes[j]!.toA <= context * 2) j++
    const first = changes[i]!
    const last = changes[j]!
    const startA = Math.max(0, first.fromA - context)
    const startB = Math.max(0, first.fromB - context)
    const endA = Math.min(a.length, last.toA + context)
    const endB = Math.min(b.length, last.toB + context)
    const lenA = endA - startA
    const lenB = endB - startB
    // An empty side is numbered by the line before it, as diff -u does.
    out.push(`@@ -${lenA ? startA + 1 : startA},${lenA} +${lenB ? startB + 1 : startB},${lenB} @@`)
    let at = startA
    for (let k = i; k <= j; k++) {
      const c = changes[k]!
      for (; at < c.fromA; at++) out.push(` ${a[at]}`)
      for (let n = c.fromA; n < c.toA; n++) out.push(`-${a[n]}`)
      for (let n = c.fromB; n < c.toB; n++) out.push(`+${b[n]}`)
      at = c.toA
    }
    for (; at < endA; at++) out.push(` ${a[at]}`)
    i = j + 1
  }
  return out.join('\n')
}

/** A run of unchanged lines folded away, shown as one row. */
export interface GapRow {
  type: 'gap'
  text: string
  count: number
}

export type ShownRow = DiffRow | GapRow

/** Keep `context` unchanged lines on each side of a change; fold longer runs into a gap row. */
export function foldUnchanged(rows: DiffRow[], context: number): ShownRow[] {
  const near = new Uint8Array(rows.length)
  for (let i = 0; i < rows.length; i++) {
    const type = rows[i]!.type
    if (type !== 'add' && type !== 'del') continue
    for (let k = Math.max(0, i - context); k <= Math.min(rows.length - 1, i + context); k++) near[k] = 1
  }
  const out: ShownRow[] = []
  let folded = 0
  const flush = () => {
    if (!folded) return
    out.push({ type: 'gap', count: folded, text: folded === 1 ? '1 unchanged line' : `${folded.toLocaleString('en-US')} unchanged lines` })
    folded = 0
  }
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    if (row.type === 'same' && !near[i]) {
      folded++
      continue
    }
    flush()
    out.push(row)
  }
  flush()
  return out
}

/** One row of the side-by-side view: the old line on the left, the new one on the right. */
export type PairRow = { kind: 'full'; row: ShownRow } | { kind: 'pair'; left: DiffRow | null; right: DiffRow | null }

/** Rows → pairs: an unchanged line on both sides, removed lines beside the added lines after them. */
export function pairRows(rows: ShownRow[]): PairRow[] {
  const out: PairRow[] = []
  for (let i = 0; i < rows.length; ) {
    const row = rows[i]!
    if (row.type === 'hunk' || row.type === 'gap') {
      out.push({ kind: 'full', row })
      i++
      continue
    }
    if (row.type === 'same') {
      out.push({ kind: 'pair', left: row, right: row })
      i++
      continue
    }
    const removed: DiffRow[] = []
    const added: DiffRow[] = []
    while (rows[i]?.type === 'del') removed.push(rows[i++] as DiffRow)
    while (rows[i]?.type === 'add') added.push(rows[i++] as DiffRow)
    for (let k = 0; k < Math.max(removed.length, added.length); k++) out.push({ kind: 'pair', left: removed[k] ?? null, right: added[k] ?? null })
  }
  return out
}

/** A file as drawn: its rows with unchanged runs folded. */
export interface ShownFile extends Omit<DiffFile, 'rows'> {
  rows: ShownRow[]
}

/** Files cut to `max` rows in all (a file's heading counts as one); how many rows were left out. */
export function capFiles(files: ShownFile[], max = DIFF_MAX_LINES): { files: ShownFile[]; left: number } {
  let room = max
  let left = 0
  const out: ShownFile[] = []
  for (const file of files) {
    if (room <= 0) {
      left += file.rows.length
      continue
    }
    room -= file.name ? 1 : 0
    const rows = file.rows.slice(0, Math.max(0, room))
    left += file.rows.length - rows.length
    room -= rows.length
    out.push({ ...file, rows })
  }
  return { files: out, left }
}
