// The picture at the top of the What's new card: blocks like the logo's that rearrange
// behind it, and the logo's pieces putting themselves together. Only the arithmetic is
// here, with no DOM, so it can be tested; components/WhatsNewHero.vue draws it.

/** [x, y, width, height]. */
export type Box = [number, number, number, number]
/** The five pieces of the logo: top, stem, left pane, upper right pane, lower right pane. */
export type Layout = Box[]

/** The side of the square the pieces move in. */
export const FIELD = 416

/** The stem grown up into the top, just before the two become the T. */
export const JOINED_STEM: Box = [136, 102, 144, 314]

/** Where a box is after the whole square is turned a quarter clockwise. */
export const turnBox = ([x, y, w, h]: Box): Box => [FIELD - y - h, x, h, w]

export const mix = (from: Box, to: Box, t: number): Box => from.map((n, i) => n + (to[i] - n) * t) as Box

/** Slow at both ends. `t` and the result run from 0 to 1. */
export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

// --- The background: a tiling of cells with no space left over ----------------------------

export const COLS = 24
export const ROWS = 8
/** The smallest and largest a block may be dragged to, across and down. */
export const LIMITS = { min: [3, 2], max: [10, 6] }

export const START: Box[] = [
  [0, 0, 6, 5], [0, 5, 6, 3], [6, 0, 5, 3], [6, 3, 5, 5], [11, 0, 6, 4],
  [11, 4, 6, 4], [17, 0, 7, 3], [17, 3, 4, 5], [21, 3, 3, 5],
]

/** How much of the accent each block of START takes, in percent. */
export const SHADES = [24, 12, 17, 9, 30, 14, 11, 21, 15]

/** A stretch of one gap: the blocks it would resize, on each side. */
interface Segment {
  axis: 0 | 1
  at: number
  before: Box[]
  after: Box[]
}

/** Every gap in one direction, split where no block holds the two stretches together. */
function segments(blocks: Box[], axis: 0 | 1): Segment[] {
  const across = 1 - axis
  const size = axis ? ROWS : COLS
  const found: Segment[] = []
  for (let at = 1; at < size; at++) {
    const before = blocks.filter((b) => b[axis] + b[axis + 2] === at)
    const after = blocks.filter((b) => b[axis] === at)
    const left = new Set([...before, ...after])
    while (left.size) {
      const group: Box[] = [left.values().next().value!]
      left.delete(group[0])
      // The loop also visits what it adds to the group.
      for (const a of group)
        for (const b of left)
          if (before.includes(a) !== before.includes(b) && a[across] < b[across] + b[across + 2] && b[across] < a[across] + a[across + 2]) {
            group.push(b)
            left.delete(b)
          }
      found.push({ axis, at, before: group.filter((b) => before.includes(b)), after: group.filter((b) => after.includes(b)) })
    }
  }
  return found
}

/**
 * Drag up to three separate gaps, as a hand would, changing `blocks` in place. Moving a
 * whole stretch of gap is what keeps the background covered.
 */
export function drag(blocks: Box[], random: () => number = Math.random): void {
  const used = new Set<Box>()
  const all = [...segments(blocks, 0), ...segments(blocks, 1)]
    .map((segment) => ({ segment, order: random() }))
    .sort((a, b) => a.order - b.order)
  let moves = 0
  for (const { segment } of all) {
    if (moves === 3) break
    const { axis, at, before, after } = segment
    const group = [...before, ...after]
    if (group.some((b) => used.has(b))) continue
    const length = axis + 2
    const min = LIMITS.min[axis]
    const max = LIMITS.max[axis]
    const lowest = Math.max(...before.map((b) => b[axis] + min), ...after.map((b) => b[axis] + b[length] - max))
    const highest = Math.min(...after.map((b) => b[axis] + b[length] - min), ...before.map((b) => b[axis] + max))
    const places: number[] = []
    for (let to = lowest; to <= highest; to++) if (Math.abs(to - at) >= (axis ? 1 : 2)) places.push(to)
    if (!places.length) continue
    // Lining up with another gap is what lets the layout change shape later.
    const lines = places.filter((to) => blocks.some((b) => !group.includes(b) && (b[axis] === to || b[axis] + b[length] === to)))
    const from = lines.length && random() < 0.6 ? lines : places
    const by = from[Math.floor(random() * from.length)] - at
    for (const b of before) b[length] += by
    for (const b of after) {
      b[axis] += by
      b[length] -= by
    }
    for (const b of group) used.add(b)
    moves++
  }
}
