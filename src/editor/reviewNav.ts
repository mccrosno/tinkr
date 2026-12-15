// The logic behind the review controls over a diff of Claude's changes: which change the
// cursor is at (for "Change 2 of 3"), and the text that accepting or rejecting one change
// gives (the side-by-side view does these itself; the inline view has CodeMirror's own).

import type { Text } from '@codemirror/state'

/** The part of a merge chunk these need: where it is in the changed (B) document. */
interface Placed {
  fromB: number
  toB: number
}

/**
 * Which change the cursor is in or just after: the last one that starts at or before it,
 * or the first when it is above them all. -1 when there are none.
 */
export function currentChunk(chunks: readonly Placed[], head: number): number {
  if (!chunks.length) return -1
  let at = 0
  for (let i = 0; i < chunks.length; i++) {
    if (chunks[i]!.fromB <= head) at = i
    else break
  }
  return at
}

/** "Change 2 of 3", or "" when there is nothing to count. */
export const changeLabel = (index: number, count: number) => (count > 0 && index >= 0 ? `Change ${index + 1} of ${count}` : '')

/**
 * `dest` with its range [destFrom, destTo) replaced by the lines of `source`'s [srcFrom, srcTo).
 * A chunk's range includes its last line break, except at the end of a document that has none:
 * the same rule CodeMirror's merge view uses when it reverts a chunk.
 */
export function replaceChunk(dest: Text, destFrom: number, destTo: number, source: Text, srcFrom: number, srcTo: number): string {
  let insert = source.sliceString(srcFrom, Math.max(srcFrom, srcTo - 1))
  if (srcFrom !== srcTo && destTo <= dest.length) insert += '\n'
  return dest.sliceString(0, destFrom) + insert + dest.sliceString(Math.min(dest.length, destTo))
}

/** The chunk's ranges in both documents (A: before Claude, B: now). */
export interface Both extends Placed {
  fromA: number
  toA: number
}

/** The text from before Claude's edits once this change is accepted: it now matches what is in the file. */
export const acceptedBaseline = (before: Text, now: Text, c: Both) => replaceChunk(before, c.fromA, c.toA, now, c.fromB, c.toB)

/** The file's text once this change is rejected: the lines are what they were before Claude. */
export const rejectedText = (before: Text, now: Text, c: Both) => replaceChunk(now, c.fromB, c.toB, before, c.fromA, c.toA)
