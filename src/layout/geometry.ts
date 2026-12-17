// Where everything in the dock is, in pixels: the tree (tree.ts) plus the dock's size
// gives each card a box and each gap between cards a "sash" to drag. Also the two
// questions that need pixels: what a sash drag does, and where a drop would go.

import { isRow, isVisible, weightOf, type Direction, type DropTarget, type Node, type Sized } from './tree'

/** A card is never smaller than this while there's room for all of them. */
export const MIN_CARD = 100
/** This close to the dock's edge, a drop goes along the whole edge. */
export const EDGE_STRIP = 12
/**
 * How much room a group's frame takes inside its box, in px: `top` (the title strip, in the
 * labelled style), `side` and `bottom`; and `edge`, how close to the outer edge a drop must be
 * to go beside the whole group rather than into it. The labelled style has a title strip with
 * the name; the compact one is only a border, to leave the cards the most room.
 */
export interface GroupInsets {
  top: number
  side: number
  bottom: number
  edge: number
}
export const GROUP_INSETS = {
  frame: { top: 26, side: 4, bottom: 4, edge: 10 },
  compact: { top: 4, side: 4, bottom: 4, edge: 6 },
} as const satisfies Record<string, GroupInsets>
export type GroupStyle = keyof typeof GROUP_INSETS
export const GROUP_STYLES = Object.keys(GROUP_INSETS) as GroupStyle[]
export const isGroupStyle = (value: unknown): value is GroupStyle => typeof value === 'string' && value in GROUP_INSETS
// The labelled style's numbers, which most callers and tests mean.
export const GROUP_HEADER = GROUP_INSETS.frame.top
export const GROUP_PAD = GROUP_INSETS.frame.side
export const GROUP_EDGE = GROUP_INSETS.frame.edge
/** Within this part of a card from one of its sides, a drop splits it; further in, it's a tab. */
const SPLIT_ZONE = 0.25

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** The gap after a row's `index`th visible child. */
export interface Sash {
  row: string
  index: number
  direction: Direction
  box: Box
}

export interface Geometry {
  /** Every visible node, rows included, by id. */
  boxes: Map<string, Box>
  sashes: Sash[]
}

const sum = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0)

export const visibleChildren = (node: Node) => (isRow(node) ? node.children.filter(isVisible) : [])

/** The least room a node needs along a row running `direction`. */
export function minLength(node: Node, direction: Direction, gap: number, insets: GroupInsets = GROUP_INSETS.frame): number {
  if (!isRow(node)) return MIN_CARD
  const lengths = visibleChildren(node).map((c) => minLength(c, direction, gap, insets))
  const inner = node.direction !== direction ? Math.max(0, ...lengths) : sum(lengths) + gap * Math.max(0, lengths.length - 1)
  // A group's frame takes room along both ways: the sides, or the title strip and the bottom.
  return node.group ? inner + (direction === 'row' ? 2 * insets.side : insets.top + insets.bottom) : inner
}

/** The room inside a group's frame. */
export const insideGroup = (box: Box, insets: GroupInsets = GROUP_INSETS.frame): Box => ({
  x: box.x + insets.side,
  y: box.y + insets.top,
  width: Math.max(0, box.width - 2 * insets.side),
  height: Math.max(0, box.height - insets.top - insets.bottom),
})

/** Share `space` out by weight, giving nobody less than their minimum (while it fits). */
function distribute(space: number, items: { weight: number; min: number }[]): number[] {
  const needed = sum(items.map((i) => i.min))
  if (space <= needed) return items.map((i) => (needed ? (space * i.min) / needed : 0))
  const lengths = items.map(() => 0)
  let open = items.map((_, i) => i)
  let left = space
  while (open.length) {
    const total = sum(open.map((i) => items[i].weight))
    const part = (i: number) => (total ? (left * items[i].weight) / total : left / open.length)
    const short = open.filter((i) => part(i) < items[i].min)
    if (!short.length) {
      for (const i of open) lengths[i] = part(i)
      break
    }
    // These get their minimum; the rest share what remains.
    for (const i of short) lengths[i] = items[i].min
    left -= sum(short.map((i) => items[i].min))
    open = open.filter((i) => !short.includes(i))
  }
  return lengths
}

/** The length of each child of a row with `space` to share (gaps already taken off). */
export function rowLengths(children: Sized[], mins: number[], space: number): number[] {
  const items = (indexes: number[], weight: (c: Sized) => number) => indexes.map((i) => ({ weight: weight(children[i]), min: mins[i] }))
  const all = children.map((_, i) => i)
  const fixed = all.filter((i) => children[i].px !== undefined)
  const flexible = all.filter((i) => children[i].px === undefined)
  // Nothing to take up the slack: the fixed lengths become proportions.
  if (!flexible.length) return distribute(space, items(all, (c) => c.px!))
  if (space <= sum(mins)) return distribute(space, items(all, () => 1))

  const lengths = children.map((c, i) => (c.px === undefined ? 0 : Math.max(c.px, mins[i])))
  const room = space - sum(flexible.map((i) => mins[i]))
  if (sum(fixed.map((i) => lengths[i])) > room) {
    distribute(room, items(fixed, (c) => c.px!)).forEach((length, n) => (lengths[fixed[n]] = length))
  }
  const rest = space - sum(fixed.map((i) => lengths[i]))
  distribute(rest, items(flexible, weightOf)).forEach((length, n) => (lengths[flexible[n]] = length))
  return lengths
}

export function arrange(root: Node | null, width: number, height: number, gap: number, insets: GroupInsets = GROUP_INSETS.frame): Geometry {
  const geometry: Geometry = { boxes: new Map(), sashes: [] }
  const place = (node: Node, outer: Box) => {
    geometry.boxes.set(node.id, outer)
    if (!isRow(node)) return
    // A group's frame and title strip are drawn in its box; its children share what's inside.
    const box = node.group ? insideGroup(outer, insets) : outer
    const across = node.direction === 'row'
    const children = visibleChildren(node)
    const space = Math.max(0, (across ? box.width : box.height) - gap * Math.max(0, children.length - 1))
    const mins = children.map((c) => minLength(c, node.direction, gap, insets))
    let start = across ? box.x : box.y
    rowLengths(children, mins, space).forEach((length, index) => {
      // Rounding both ends (not the length) keeps the pixels adding up.
      const from = Math.round(start)
      const size = Math.round(start + length) - from
      place(children[index], across ? { ...box, x: from, width: size } : { ...box, y: from, height: size })
      start += length
      if (index < children.length - 1) {
        const at = Math.round(start)
        geometry.sashes.push({ row: node.id, index, direction: node.direction, box: across ? { ...box, x: at, width: gap } : { ...box, y: at, height: gap } })
      }
      start += gap
    })
  }
  if (root && isVisible(root)) place(root, { x: 0, y: 0, width, height })
  return geometry
}

/** A place where a sash that moves things sideways (`x`) meets one that moves them up and down (`y`). */
export interface Junction {
  /** The middle of the meeting, relative to the dock. */
  x: number
  y: number
  sideways: Sash
  vertical: Sash
}

/** Every pair of sashes that touch, a bar crossing or ending at another. */
export function junctions(sashes: Sash[]): Junction[] {
  const found: Junction[] = []
  // A pixel of slack: boxes are rounded separately.
  const meets = (a: Box, b: Box) => a.x - 1 <= b.x + b.width && b.x - 1 <= a.x + a.width && a.y - 1 <= b.y + b.height && b.y - 1 <= a.y + a.height
  for (const sideways of sashes.filter((s) => s.direction === 'row')) {
    for (const vertical of sashes.filter((s) => s.direction === 'column')) {
      if (!meets(sideways.box, vertical.box)) continue
      found.push({ x: sideways.box.x + sideways.box.width / 2, y: vertical.box.y + vertical.box.height / 2, sideways, vertical })
    }
  }
  return found
}

/** Of the junctions on `sash`, the one nearest to (x, y), or null if it meets nothing. */
export function nearestJunction(all: Junction[], sash: Sash, x: number, y: number): Junction | null {
  let best: Junction | null = null
  let bestDistance = Infinity
  for (const j of all) {
    if (j.sideways !== sash && j.vertical !== sash) continue
    const distance = Math.hypot(j.x - x, j.y - y)
    if (distance < bestDistance) [best, bestDistance] = [j, distance]
  }
  return best
}

/**
 * The lengths after dragging the sash after `index` by `delta` pixels: one side grows by
 * what the other gives up, nearest card first, none going below its minimum.
 */
export function dragLengths(lengths: number[], mins: number[], index: number, delta: number): number[] {
  const result = [...lengths]
  const forwards = delta > 0
  const grows = forwards ? index : index + 1
  // The cards on the other side of the sash, starting next to it.
  const gives = forwards ? result.map((_, i) => i).slice(index + 1) : result.map((_, i) => i).slice(0, index + 1).reverse()
  let wanted = Math.abs(delta)
  for (const i of gives) {
    const taken = Math.min(wanted, Math.max(0, result[i] - mins[i]))
    result[i] -= taken
    result[grows] += taken
    wanted -= taken
  }
  return result
}

/** Save a row's new lengths as sizes. `before` is what the children measured until now. */
export function applyLengths(children: Sized[], before: number[], after: number[]) {
  const flexible = children.map((_, i) => i).filter((i) => children[i].px === undefined)
  // The same total weight as before, so hidden cards keep their proportion too.
  const weight = sum(flexible.map((i) => weightOf(children[i])))
  const length = sum(flexible.map((i) => after[i]))
  if (length) for (const i of flexible) children[i].weight = (weight * after[i]) / length
  children.forEach((child, i) => {
    // An untouched fixed card keeps its length, even if a small window shows it shorter.
    if (child.px !== undefined && (!flexible.length || after[i] !== before[i])) child.px = after[i]
  })
}

/** Where a drop at `x`, `y` (relative to the dock) would go, or null. `cards` are the visible ones. */
export function dropAt(x: number, y: number, width: number, height: number, cards: { id: string; box: Box }[], frames: { id: string; box: Box }[] = [], insets: GroupInsets = GROUP_INSETS.frame): DropTarget | null {
  if (x < 0 || y < 0 || x > width || y > height) return null
  if (x < EDGE_STRIP) return { to: 'edge', side: 'left' }
  if (x > width - EDGE_STRIP) return { to: 'edge', side: 'right' }
  if (y < EDGE_STRIP) return { to: 'edge', side: 'top' }
  if (y > height - EDGE_STRIP) return { to: 'edge', side: 'bottom' }
  // On a group's frame (its title strip, or just inside its outer edge): beside the whole group.
  const frame = frames.find(({ box: b }) => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height)
  if (frame) {
    const b = frame.box
    const near = Math.min(x - b.x, b.x + b.width - x, b.y + b.height - y)
    if (y - b.y < insets.top || near < insets.edge) {
      const [side] = (
        [
          ['left', x - b.x],
          ['right', b.x + b.width - x],
          ['top', y - b.y],
          ['bottom', b.y + b.height - y],
        ] as const
      ).reduce((nearest, next) => (next[1] < nearest[1] ? next : nearest))
      return { to: 'beside', card: frame.id, side }
    }
  }
  const over = cards.find(({ box: b }) => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height)
  if (!over) return null
  const across = (x - over.box.x) / over.box.width
  const down = (y - over.box.y) / over.box.height
  const [side, distance] = (
    [
      ['left', across],
      ['right', 1 - across],
      ['top', down],
      ['bottom', 1 - down],
    ] as const
  ).reduce((nearest, next) => (next[1] < nearest[1] ? next : nearest))
  return distance < SPLIT_ZONE ? { to: 'beside', card: over.id, side } : { to: 'tab', card: over.id }
}
