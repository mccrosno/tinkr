// Where everything in a `flow` diagram goes, with no DOM. The rules it keeps are section 7 of
// docs/card-templates.md: no line through a box, as few crossings as it can find, a lane for
// every line, and no label over anything.
//
// It follows how flowcharts are drawn by hand: the main path runs straight down one spine,
// side branches hang off to the right, a decision's branch leaves from its side point, and a
// line that would cross most of the chart is replaced by a small marker naming where it goes.
//
// Underneath it is the layered ("Sugiyama") method. Boxes are in ranks; an arrow that skips ranks or
// goes back gets a placeholder in each rank it passes, so it has a column of its own there;
// each rank is ordered to cross as little as possible; and the sideways part of every line
// runs in a numbered lane in the gap between two ranks. Everything is worked out along two
// axes, "main" (from rank to rank) and "cross" (within a rank), and only turned into x and y
// at the end, so the same code draws top down and left to right.

import type { Flow, FlowLink, FlowShape } from './flowModel'

export interface PlacedBox {
  name: string
  shape: FlowShape | 'jump'
  /** For a marker standing in for a long line: the box it leads to. */
  jump?: string
  /** The middle of the box. */
  x: number
  y: number
  width: number
  height: number
  rank: number
  /** The name as it is written in the box, on one line or two. */
  lines: string[]
  /** The whole name didn't fit. */
  cut: boolean
}

export interface PlacedEdge {
  from: string
  to: string
  /** The line, with a small arc where it hops another. */
  path: string
  /** The arrowhead, apart so a dashed line keeps a solid one. */
  head: string
  /** The corners of the line, from `from` to `to`. */
  points: [number, number][]
  text?: string
  label?: { x: number; y: number; anchor: 'start' | 'middle' | 'end' }
  /** Which of the legend's dash patterns it is drawn in, from 1. */
  style?: number
  /** Part of the main path. */
  main?: boolean
  /** The marker this line ends at, when it doesn't run all the way to `to`. */
  into?: string
}

export interface FlowLayout {
  width: number
  height: number
  /** What was drawn: the other direction is used where the one asked for has no room. */
  direction: 'down' | 'right'
  /** Neither direction fits: show the links as a list. */
  list: boolean
  boxes: PlacedBox[]
  edges: PlacedEdge[]
  frames: { title: string; x: number; y: number; width: number; height: number }[]
  /** Labels used so often that they became kinds of line. */
  legend: { text: string; style: number }[]
}

/** Boxes the user moved: where across the diagram each belongs, from 0 to 1. */
export type Pins = Record<string, number>

const BOX = 34
const TALL = 46
const MIN_WIDE = 72
/** The room a passing line takes in a rank. */
const THREAD = 14
const PAD = 6
const HEAD = 20
const LANE = 10
const HOP = 4
const MARKER = 22
/** A line passing more ranks than this is replaced by a marker. */
const REACH = 3
/** Pixels a character of 11px text takes, a little generous. */
export const CHAR = 6.6
/** The same for a name in a box, set tighter so a name that would fit isn't cut. */
const NAME_CHAR = 6.1
export const DASHES = ['', '6 4', '2 3', '9 3 2 3']

interface Item {
  /** The box, or '' for a passing line's placeholder. */
  name: string
  rank: number
  lane: number
  /** Position across, and the room it takes there. */
  c: number
  size: number
}

/** One step of a line, from an item to the item in the next rank down. */
interface Step {
  edge: number
  upper: Item
  lower: Item
  c1: number
  c2: number
  level: number
}

/** A name on at most two lines of `room` characters. */
export function wrapName(name: string, room: number): { lines: string[]; cut: boolean } {
  const max = Math.max(3, room)
  if (name.length <= max) return { lines: [name], cut: false }
  const clip = (s: string) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)
  // Break at the last space or hyphen that fits the first line.
  const head = name.slice(0, max + 1)
  const at = Math.max(head.lastIndexOf(' '), head.lastIndexOf('-', max - 1) + 1)
  const first = at > 0 ? name.slice(0, at).trimEnd() : name.slice(0, max)
  const rest = name.slice(at > 0 ? at : max).trimStart()
  return { lines: [first, clip(rest)], cut: rest.length > max }
}

/** Positions in the order given, as near `want` as the least gaps and the ends allow. */
export function spaced(want: number[], weight: number[], sizes: number[], low: number, high: number): number[] {
  // Take the sizes out, and it is a fit of values that may only rise (pool adjacent violators).
  const offset: number[] = []
  let used = 0
  for (const size of sizes) {
    offset.push(used + size / 2)
    used += size
  }
  const pools: { sum: number; weight: number; count: number }[] = []
  want.forEach((value, i) => {
    let pool = { sum: (value - offset[i]!) * weight[i]!, weight: weight[i]!, count: 1 }
    while (pools.length && pools.at(-1)!.sum / pools.at(-1)!.weight >= pool.sum / pool.weight) {
      const before = pools.pop()!
      pool = { sum: before.sum + pool.sum, weight: before.weight + pool.weight, count: before.count + pool.count }
    }
    pools.push(pool)
  })
  const top = Math.max(low, high - used)
  const out: number[] = []
  for (const pool of pools) {
    const base = Math.min(top, Math.max(low, pool.sum / pool.weight))
    for (let n = 0; n < pool.count; n++) out.push(base + offset[out.length]!)
  }
  return out
}

/** How many pairs of lines cross between each rank and the next. */
function crossings(ranks: Item[][], steps: Step[][]) {
  const at = new Map<Item, number>()
  for (const rank of ranks) rank.forEach((item, i) => at.set(item, i))
  let count = 0
  for (const gap of steps) {
    gap.forEach((a, i) => {
      for (const b of gap.slice(i + 1)) {
        if ((at.get(a.upper)! - at.get(b.upper)!) * (at.get(a.lower)! - at.get(b.lower)!) < 0) count++
      }
    })
  }
  return count
}

/** Reorder each rank to cross as little as can be found, keeping groups in their lanes. */
function order(ranks: Item[][], steps: Step[][]) {
  let best = ranks.map((r) => [...r])
  let least = crossings(ranks, steps)
  const keep = () => {
    const now = crossings(ranks, steps)
    if (now < least) {
      least = now
      best = ranks.map((r) => [...r])
    }
  }
  for (let sweep = 0; sweep < 12 && least; sweep++) {
    const down = sweep % 2 === 0
    for (let k = 1; k < ranks.length; k++) {
      const r = down ? k : ranks.length - 1 - k
      const gap = steps[down ? r - 1 : r]!
      const there = ranks[down ? r - 1 : r + 1]!
      const middle = new Map(
        ranks[r]!.map((item, i) => {
          const next = gap.filter((s) => (down ? s.lower : s.upper) === item).map((s) => there.indexOf(down ? s.upper : s.lower))
          return [item, next.length ? next.reduce((a, b) => a + b, 0) / next.length : i]
        }),
      )
      ranks[r]!.sort((a, b) => a.lane - b.lane || middle.get(a)! - middle.get(b)!)
    }
    keep()
    // Then swap neighbours while that helps.
    for (const rank of ranks) {
      for (let i = 1; i < rank.length; i++) {
        if (rank[i - 1]!.lane !== rank[i]!.lane) continue
        const before = crossings(ranks, steps)
        ;[rank[i - 1], rank[i]] = [rank[i]!, rank[i - 1]!]
        if (crossings(ranks, steps) >= before) [rank[i - 1], rank[i]] = [rank[i]!, rank[i - 1]!]
      }
    }
    keep()
  }
  best.forEach((rank, i) => ranks[i]!.splice(0, ranks[i]!.length, ...rank))
}

type Axis = 'down' | 'right'

interface Plan {
  rows: string[][]
  links: (FlowLink & { target?: string })[]
  /** Markers, by name: where each leads, and whether that is back up the chart. */
  jumps: Map<string, { to: string; back: boolean }>
  /** The boxes of the main path. Empty where the diagram is better kept symmetrical. */
  spine: Set<string>
}

/**
 * What to draw. A diagram with a loop or a skip gets a spine (its longest way through), and
 * lines that would pass many ranks become markers. A plain tree is left as it is.
 */
export function planFlow(flow: Flow): Plan {
  const names = flow.rows.flat()
  const rank = new Map(flow.rows.flatMap((row, r) => row.map((n) => [n, r] as const)))
  const forward = flow.links.filter((l) => rank.get(l.to)! > rank.get(l.from)!)
  const plain = forward.length === flow.links.length && forward.every((l) => rank.get(l.to)! === rank.get(l.from)! + 1)
  if (plain) return { rows: flow.rows, links: flow.links, jumps: new Map(), spine: new Set() }

  const depth = new Map<string, number>()
  for (const name of [...names].reverse()) depth.set(name, 1 + Math.max(0, ...forward.filter((l) => l.from === name).map((l) => depth.get(l.to)!)))
  const longest = (from: string[]) => from.reduce((best, n) => (depth.get(n)! > depth.get(best)! ? n : best))
  const spine = new Set<string>()
  for (let at: string | undefined = longest(flow.rows[0]!); at; ) {
    spine.add(at)
    const next = forward.filter((l) => l.from === at).map((l) => l.to)
    at = next.length ? longest(next) : undefined
  }

  // The main path waits below a group it isn't part of, so the group's frame stays clean.
  const floor = new Map<string, number>()
  const row = new Map(rank)
  for (let pass = 0; pass <= flow.groups.length; pass++) {
    for (const { members } of flow.groups) {
      const rows = members.map((m) => row.get(m)!)
      const [first, last] = [Math.min(...rows), Math.max(...rows)]
      for (const name of spine) if (!members.includes(name) && row.get(name)! > first && row.get(name)! <= last) floor.set(name, last + 1)
    }
    for (let moved = true; moved; ) {
      moved = false
      const lift = (name: string, to: number) => {
        if (row.get(name)! >= to) return
        row.set(name, to)
        moved = true
      }
      for (const [name, to] of floor) lift(name, to)
      for (const { from, to } of forward) lift(to, row.get(from)! + 1)
    }
  }

  const jumps: Plan['jumps'] = new Map()
  const links = flow.links.map((link) => {
    const span = row.get(link.to)! - row.get(link.from)!
    if (Math.abs(span) <= REACH) return link
    const marker = `\u0000${link.from}\u0000${link.to}`
    jumps.set(marker, { to: link.to, back: span < 0 })
    row.set(marker, row.get(link.from)! + 1)
    // At the foot of the main path the marker carries straight on.
    if (spine.has(link.from) && !forward.some((l) => l.from === link.from && spine.has(l.to))) spine.add(marker)
    return { ...link, to: marker, target: link.to }
  })
  const rows: string[][] = []
  for (const name of [...names, ...jumps.keys()]) (rows[row.get(name)!] ??= []).push(name)
  return { rows: Array.from(rows, (r) => r ?? []), links, jumps, spine }
}

function attempt(flow: Flow, plan: Plan, width: number, direction: Axis, pins: Pins, anyway: boolean): FlowLayout | null {
  const down = direction === 'down'
  const { rows, links, jumps, spine } = plan
  const spined = spine.size > 0
  const rankOf = new Map(rows.flatMap((names, rank) => names.map((n) => [n, rank] as const)))
  const shape = (name: string): PlacedBox['shape'] => (jumps.has(name) ? 'jump' : (flow.shapes.get(name) ?? 'box'))
  const grouped = flow.groups.length > 0
  const labelled = links.some((l) => l.label)
  const diamonds = rows.flat().some((n) => shape(n) === 'decision')

  const times = new Map<string, number>()
  // A decision's answers stay as words beside it, however often "yes" comes up.
  for (const { from, label } of links) if (label && shape(from) !== 'decision') times.set(label, (times.get(label) ?? 0) + 1)
  const legend = [...times].filter(([, n]) => n >= 3).slice(0, DASHES.length - 1).map(([text], i) => ({ text, style: i + 1 }))
  const styleOf = (label?: string, from?: string) => (from && shape(from) === 'decision' ? undefined : legend.find((l) => l.text === label)?.style)

  // With a spine the lanes are: loops from the main path, the spine, everything beside it,
  // and loops from there. Without one, a lane for each group and one for everything else.
  const [LOOPS, SPINE, SIDE, FAR] = [0, 1, 2, 3]
  const groupOf = (name: string) => flow.groups.findIndex((g) => g.members.includes(name))
  const lanes = spined ? [LOOPS, SPINE, SIDE, FAR] : grouped ? [...new Set(rows.flat().map(groupOf))] : [-1]
  if (!spined && grouped && !lanes.includes(-1)) lanes.push(-1)
  const laneOf = (name: string) => (spined ? (spine.has(name) ? SPINE : SIDE) : grouped ? lanes.indexOf(groupOf(name)) : 0)
  /** The lane for a line passing between two boxes. */
  const threadLane = (upper: Item, lower: Item, back: boolean) => {
    if (spined) {
      if (back) return lower.lane === SPINE ? LOOPS : FAR
      // Where the main path waits below a group, it still drops straight down the spine.
      const open = upper.lane === SPINE && lower.lane === SPINE && !rows.slice(upper.rank + 1, lower.rank).flat().some((n) => spine.has(n))
      return open ? SPINE : SIDE
    }
    return upper.lane === lower.lane ? upper.lane : lanes.indexOf(-1)
  }

  const items = new Map<string, Item>()
  const ranks: Item[][] = rows.map((names, rank) =>
    names.map((name) => {
      const item = { name, rank, lane: laneOf(name), c: 0, size: 0 }
      items.set(name, item)
      return item
    }),
  )
  const steps: Step[][] = rows.slice(1).map(() => [])
  /** Each line's items from the upper box to the lower one. */
  const chains = links.map((link, edge) => {
    const back = rankOf.get(link.to)! < rankOf.get(link.from)!
    const a = items.get(back ? link.to : link.from)!
    const b = items.get(back ? link.from : link.to)!
    const chain = [a]
    for (let r = a.rank + 1; r < b.rank; r++) {
      const item = { name: '', rank: r, lane: threadLane(a, b, back), c: 0, size: THREAD }
      ranks[r]!.push(item)
      chain.push(item)
    }
    chain.push(b)
    chain.slice(1).forEach((lower, i) => steps[chain[i]!.rank]!.push({ edge, upper: chain[i]!, lower, c1: 0, c2: 0, level: -1 }))
    return { back, chain }
  })
  for (const rank of ranks) rank.sort((a, b) => a.lane - b.lane)
  order(ranks, steps)
  // What the user moved goes where they put it, in whatever order that makes.
  if (Object.keys(pins).length) {
    for (const rank of ranks) {
      const at = new Map(rank.map((item, i) => [item, pins[item.name] ?? (i + 0.5) / rank.length]))
      rank.sort((a, b) => at.get(a)! - at.get(b)!)
    }
  }

  // Sizes across, and the room each lane needs.
  const gapAcross = down ? (grouped ? 18 : 12) : grouped ? 34 : 20
  const lead = !down && grouped ? HEAD - gapAcross / 2 + PAD : 0
  const heightFor = (name: string, wide: number) => {
    if (jumps.has(name)) return MARKER
    const two = wrapName(name, roomFor(name, wide)).lines.length > 1
    return shape(name) === 'decision' || two ? TALL : BOX
  }
  const roomFor = (name: string, wide: number) => Math.floor((shape(name) === 'decision' ? wide * 0.66 : wide - 8) / NAME_CHAR) - (flow.icons?.has(name) ? 3 : 0)

  // Top down, the boxes share the width. Left to right, they are as wide as the columns allow.
  const columns = ranks.length
  const gapRight = labelled ? Math.min(100, Math.max(48, Math.max(0, ...links.map((l) => (styleOf(l.label, l.from) ? 0 : (l.label?.length ?? 0)))) * CHAR + 24)) : 28
  const edgePad = grouped ? PAD + 2 : 1
  let wide = down ? 190 : Math.min(160, (width - edgePad * 2 - (columns - 1) * gapRight) / columns)
  const sized = (w: number) => {
    for (const rank of ranks) for (const item of rank) if (item.name) item.size = down ? w : heightFor(item.name, w)
  }
  const need = () =>
    lanes.map((_, lane) =>
      Math.max(0, ...ranks.map((rank) => rank.filter((i) => i.lane === lane).reduce((sum, i) => sum + i.size + gapAcross, 0))),
    ).map((n) => (n ? n + lead : 0))
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
  sized(wide)
  if (down) {
    while (wide > MIN_WIDE && sum(need()) > width) sized(--wide)
    if (sum(need()) > width && !anyway) return null
  } else if (wide < MIN_WIDE) {
    if (!anyway) return null
    wide = MIN_WIDE
    sized(wide)
  }
  const needs = need()
  const across = down ? Math.max(width, sum(needs)) : sum(needs)
  // With a spine the lanes stay together in the middle; otherwise they share the room.
  const spare = spined ? 0 : (across - sum(needs)) / (needs.filter(Boolean).length || 1)
  const indent = spined ? (across - sum(needs)) / 2 : 0
  const bounds = needs.map((n, i) => {
    const low = indent + sum(needs.slice(0, i)) + spare * needs.slice(0, i).filter(Boolean).length
    return { low: low + (n ? lead : 0), high: low + (n ? n + spare : 0) }
  })

  // Positions across: spread out evenly, then each pulled towards what it connects to.
  for (const rank of ranks) {
    rank.forEach((item) => {
      const { low, high } = bounds[item.lane]!
      const mine = rank.filter((o) => o.lane === item.lane)
      // Beside a spine things start next to it and stay as close as what they join allows.
      item.c = spined && item.lane !== SPINE ? (item.lane < SPINE ? high : low) : low + ((mine.indexOf(item) + 0.5) / mine.length) * (high - low)
    })
  }
  // Once the user has moved a box, a rank is one row they may put things anywhere along.
  const moved = Object.keys(pins).length > 0
  const settle = (r: number, towards: 'up' | 'down' | 'both') => {
    for (let lane = 0; lane < (moved ? 1 : lanes.length); lane++) {
      const mine = ranks[r]!.filter((i) => moved || i.lane === lane)
      if (!mine.length) continue
      const want: number[] = []
      const weight: number[] = []
      for (const item of mine) {
        const pin = pins[item.name]
        const links = [
          ...(towards !== 'down' ? (steps[r - 1] ?? []).filter((s) => s.lower === item).map((s) => s.upper) : []),
          ...(towards !== 'up' ? (steps[r] ?? []).filter((s) => s.upper === item).map((s) => s.lower) : []),
        ]
        // A passing line would rather run straight than bend, so it pulls harder.
        const pulls = links.map((o) => ({ c: o.c, w: !item.name && !o.name ? 8 : 1 }))
        const total = sum(pulls.map((p) => p.w))
        want.push(pin !== undefined ? pin * across : total ? sum(pulls.map((p) => p.c * p.w)) / total : item.c)
        weight.push(pin !== undefined ? 1000 : total ? total : 0.01)
      }
      const { low, high } = moved ? { low: 0, high: across } : bounds[lane]!
      spaced(want, weight, mine.map((i) => i.size + gapAcross), low, high).forEach((c, i) => (mine[i]!.c = c))
    }
  }
  for (let pass = 0; pass < 4; pass++) {
    for (let r = 1; r < ranks.length; r++) settle(r, 'up')
    for (let r = ranks.length - 2; r >= 0; r--) settle(r, 'down')
  }
  for (let r = 0; r < ranks.length; r++) settle(r, 'both')
  // A line that passes several ranks is drawn straight wherever one column is free in all.
  for (let pass = 0; pass < 2; pass++) {
    for (const { chain } of chains) {
      const passing = chain.slice(1, -1)
      if (passing.length < 2) continue
      let low = -Infinity
      let high = Infinity
      for (const item of passing) {
        const rank = ranks[item.rank]!
        const at = rank.indexOf(item)
        const [left, right] = [rank[at - 1], rank[at + 1]]
        const room = (item.size + gapAcross) / 2
        low = Math.max(low, bounds[item.lane]!.low + room, left ? left.c + (left.size + gapAcross) / 2 + room : -Infinity)
        high = Math.min(high, bounds[item.lane]!.high - room, right ? right.c - (right.size + gapAcross) / 2 - room : Infinity)
      }
      if (low > high) continue
      const ends = [chain[0]!.c, chain.at(-1)!.c]
      const mean = passing.reduce((a, i) => a + i.c, 0) / passing.length
      // Towards the end it can reach without a bend.
      const want = ends.find((c) => c >= low && c <= high) ?? mean
      for (const item of passing) item.c = Math.min(high, Math.max(low, want))
    }
  }

  // Where lines attach. A box with arrows both leaving and arriving on one side gives each
  // kind a point of its own, so no two unrelated lines run along the same stretch.
  const cross = (name: string) => (down ? items.get(name)!.size : heightFor(name, wide))
  const port = (item: Item, side: 'after' | 'before', back: boolean) => {
    if (!item.name) return item.c
    /** Where this kind of line goes next from this side, on average. */
    const heading = (kind: boolean) => {
      const next = chains.filter((l) => l.back === kind && (side === 'after' ? l.chain[0] : l.chain.at(-1)) === item).map((l) => (side === 'after' ? l.chain[1]! : l.chain.at(-2)!).c)
      return next.length ? next.reduce((a, b) => a + b, 0) / next.length : null
    }
    const [backward, forward] = [heading(true), heading(false)]
    if (backward === null || forward === null) return item.c
    // The main line keeps the middle, so it never jogs; the loop attaches beside it.
    if (spined && item.lane === SPINE && !back) return item.c
    const way = (backward >= forward ? 1 : -1) * (back ? 1 : -1)
    return item.c + way * Math.min(cross(item.name) / 4, 18)
  }
  for (const gap of steps) {
    for (const s of gap) {
      s.c1 = port(s.upper, 'after', chains[s.edge]!.back)
      s.c2 = port(s.lower, 'before', chains[s.edge]!.back)
    }
  }

  // A decision's branch to the side leaves from its side point and turns once, where
  // nothing in its rank is in the way.
  const tips = new Map<number, { step: Step; at: number }>()
  chains.forEach(({ back, chain }, edge) => {
    const source = back ? chain.at(-1)! : chain[0]!
    if (shape(source.name) !== 'decision') return
    const step = steps[back ? source.rank - 1 : source.rank]!.find((o) => o.edge === edge && (back ? o.lower : o.upper) === source)!
    const to = back ? step.c1 : step.c2
    const half = cross(source.name) / 2
    if (Math.abs(to - source.c) <= half + 4) return
    const [low, high] = [Math.min(source.c, to), Math.max(source.c, to)]
    if (ranks[source.rank]!.some((o) => o !== source && o.c + o.size / 2 > low && o.c - o.size / 2 < high)) return
    if (back) step.c2 = to
    else step.c1 = to
    tips.set(edge, { step, at: source.c + Math.sign(to - source.c) * half })
  })

  // Lanes. Lines from one box, or into one box, may share; the rest each get their own.
  const related = (a: number, b: number) => links[a]!.from === links[b]!.from || links[a]!.to === links[b]!.to
  const levels = steps.map((gap) => {
    const bent = gap.filter((s) => Math.abs(s.c1 - s.c2) > 0.5)
    const key = (s: Step) => {
      const { from, to } = links[s.edge]!
      if (bent.filter((o) => links[o.edge]!.from === from).length > 1) return `from ${from}`
      return bent.filter((o) => links[o.edge]!.to === to).length > 1 ? `to ${to}` : `edge ${s.edge}`
    }
    const keyed = new Map<string, Step[]>()
    for (const s of bent) keyed.set(key(s), [...(keyed.get(key(s)) ?? []), s])
    const bundles = [...keyed.values()]
    /** `a` must be in a lane before `b`'s, or one's way in would lie along the other's way out. */
    const before = (a: Step[], b: Step[]) => a.find((x) => b.some((y) => !related(x.edge, y.edge) && Math.abs(x.c1 - y.c2) < 6))
    for (let tries = 0; tries < 8; tries++) {
      let stuck: Step | undefined
      bundles.forEach((a, i) => bundles.slice(i + 1).forEach((b) => (stuck ??= before(a, b) && before(b, a))))
      if (!stuck) break
      // Each must be before the other: move one box's point of entry aside.
      const { lower, c2 } = stuck
      for (const s of gap) if (s.lower === lower && s.c2 === c2) s.c2 += 8
    }
    const span = (b: Step[]) => [Math.min(...b.flatMap((s) => [s.c1, s.c2])), Math.max(...b.flatMap((s) => [s.c1, s.c2]))] as const
    /** Crossings if `a`'s sideways run comes before `b`'s. */
    const cost = (a: Step[], b: Step[]) => {
      const [aLow, aHigh] = span(a)
      const [bLow, bHigh] = span(b)
      return a.filter((s) => s.c2 > bLow && s.c2 < bHigh).length + b.filter((s) => s.c1 > aLow && s.c1 < aHigh).length
    }
    const left = [...bundles]
    const done: { bundle: Step[]; level: number }[] = []
    while (left.length) {
      const free = left.filter((b) => !left.some((o) => o !== b && before(o, b)))
      const pool = free.length ? free : left
      const price = (b: Step[]) => sum(left.filter((o) => o !== b).map((o) => cost(b, o) - cost(o, b)))
      const next = pool.reduce((best, b) => (price(b) < price(best) ? b : best))
      left.splice(left.indexOf(next), 1)
      const [low, high] = span(next)
      const level = Math.max(
        0,
        ...done.map((d) => {
          const [a, b] = span(d.bundle)
          return (low < b + 8 && a < high + 8) || before(d.bundle, next) ? d.level + 1 : 0
        }),
      )
      done.push({ bundle: next, level })
      for (const s of next) s.level = level
    }
    return done.length ? Math.max(...done.map((d) => d.level)) + 1 : 0
  })

  // Along the main axis: each rank as thick as its biggest box, with the lanes between.
  const thick = ranks.map((rank) => (down ? Math.max(diamonds ? TALL : BOX, ...rank.filter((i) => i.name).map((i) => heightFor(i.name, wide))) : wide))
  const headRoom = down && grouped ? 16 : 0
  const base = down ? (grouped ? 50 : labelled || diamonds ? 42 : 32) : gapRight
  const gaps = levels.map((n) => Math.max(base, n * LANE + 18 + headRoom + (down && labelled ? 8 : 0)))
  const first = down ? (grouped ? HEAD + 2 : 0) + 1 : edgePad
  const total = first + sum(thick) + sum(gaps) + (down ? 1 + (grouped ? PAD + 1 : 0) : edgePad)
  if (!down && total > width + 0.5 && !anyway) return null
  const shift = down ? 0 : Math.max(0, (width - total) / 2)
  const starts = thick.map((_, r) => shift + first + sum(thick.slice(0, r)) + sum(gaps.slice(0, r)))
  const middle = (r: number) => starts[r]! + thick[r]! / 2
  const crossStart = down ? 0 : grouped ? 2 : 0

  const xy = (m: number, c: number): [number, number] => (down ? [c, m] : [m, c + crossStart])

  const boxes: PlacedBox[] = rows.flat().map((name) => {
    const item = items.get(name)!
    const [x, y] = xy(middle(item.rank), item.c)
    const jump = jumps.get(name)
    const base = { name, shape: shape(name), x, y, height: heightFor(name, wide), rank: item.rank }
    if (jump) {
      const text = `${jump.back ? '↻' : '↓'} ${jump.to}`
      const { lines, cut } = wrapName(text, Math.floor((wide - 12) / NAME_CHAR))
      const line = lines.length > 1 ? `${text.slice(0, Math.floor((wide - 12) / NAME_CHAR) - 1)}…` : text
      return { ...base, jump: jump.to, width: Math.min(wide, line.length * NAME_CHAR + 18), lines: [line], cut: cut || lines.length > 1 }
    }
    return { ...base, width: wide, ...wrapName(name, roomFor(name, wide)) }
  })

  /** Where a line meets the outline of a box, along the main axis. */
  const rim = (item: Item, c: number, side: 'after' | 'before') => {
    if (!item.name) return middle(item.rank)
    const deep = down ? heightFor(item.name, wide) : wide
    const reach = shape(item.name) === 'decision' ? Math.max(0, 1 - Math.abs(c - item.c) / (cross(item.name) / 2)) : 1
    return middle(item.rank) + ((side === 'after' ? 1 : -1) * deep * reach) / 2
  }

  // Each line's corners as (main, cross), from the upper box to the lower one.
  const routes = chains.map(({ back, chain }, edge) => {
    const tip = tips.get(edge)
    const points: [number, number][] = []
    chain.slice(1).forEach((lower, i) => {
      const upper = chain[i]!
      const s = steps[upper.rank]!.find((o) => o.edge === edge && o.upper === upper)!
      if (!i && tip && !back) points.push([middle(upper.rank), tip.at], [middle(upper.rank), s.c1])
      else if (!i) points.push([rim(upper, s.c1, 'after'), s.c1])
      if (s.level >= 0) {
        const gapStart = starts[upper.rank]! + thick[upper.rank]!
        const lane = gapStart + (gaps[upper.rank]! - headRoom) / 2 + (s.level - (levels[upper.rank]! - 1) / 2) * LANE
        points.push([lane, s.c1], [lane, s.c2])
      }
      if (i !== chain.length - 2) return
      if (tip && back) points.push([middle(lower.rank), s.c2], [middle(lower.rank), tip.at])
      else points.push([rim(lower, s.c2, 'before'), s.c2])
    })
    return points
  })

  // The runs along the main axis, which a sideways run hops over.
  const straight = routes.flatMap((points, edge) =>
    points.slice(1).flatMap(([m, c], i) => {
      const [m0, c0] = points[i]!
      return Math.abs(c - c0) < 0.5 && Math.abs(m - m0) > 0.5 ? [{ edge, c, low: Math.min(m0, m), high: Math.max(m0, m) }] : []
    }),
  )

  const edges: PlacedEdge[] = links.map((link, edge) => {
    const { back } = chains[edge]!
    const points = back ? [...routes[edge]!].reverse() : routes[edge]!
    const at = (m: number, c: number) => xy(m, c).join(' ')
    // A run along one axis only is written as a horizontal or vertical line.
    const run = (m: number, c: number, sideways: boolean) => (sideways === down ? `H${xy(m, c)[0]}` : `V${xy(m, c)[1]}`)
    let path = `M${at(...points[0]!)}`
    points.slice(1).forEach(([m, c], i) => {
      const [m0, c0] = points[i]!
      if (Math.abs(c - c0) >= 0.5 && Math.abs(m - m0) < 0.5) {
        const way = Math.sign(c - c0)
        const hops = [...new Set(
          straight
            .filter((s) => !related(s.edge, edge) && (s.c - c0) * way > HOP && (c - s.c) * way > HOP && m > s.low + 1 && m < s.high - 1)
            .map((s) => s.c),
        )].sort((a, b) => (a - b) * way)
        const sweep = way > 0 === down ? 1 : 0
        for (const hop of hops) path += `${run(m, hop - HOP * way, true)}A${HOP} ${HOP} 0 0 ${sweep} ${at(m, hop + HOP * way)}`
        path += run(m, c, true)
      } else if (Math.abs(m - m0) >= 0.5) path += run(m, c, false)
    })
    const [tipM, tipC] = points.at(-1)!
    // The arrow points the way its last run goes.
    const [lastM, lastC] = points.at(-2)!
    const way = back ? -1 : 1
    const head =
      Math.abs(lastM - tipM) < 0.5
        ? `M${at(tipM - 4, tipC - 6 * Math.sign(tipC - lastC))}L${at(tipM, tipC)}L${at(tipM + 4, tipC - 6 * Math.sign(tipC - lastC))}`
        : `M${at(tipM - 6 * way, tipC - 4)}L${at(tipM, tipC)}L${at(tipM - 6 * way, tipC + 4)}`
    return {
      from: link.from,
      to: link.target ?? link.to,
      ...(link.target ? { into: link.to } : {}),
      ...(!back && chains[edge]!.chain.every((item) => item.lane === SPINE) && spined ? { main: true } : {}),
      path,
      head,
      points: points.map(([m, c]) => xy(m, c)),
      ...(link.label ? { text: link.label } : {}),
      ...(styleOf(link.label, link.from) ? { style: styleOf(link.label, link.from)! } : {}),
    }
  })

  const frames = flow.groups.map((group) => {
    const mine = group.members.map((n) => boxes.find((b) => b.name === n)!)
    const x = Math.min(...mine.map((b) => b.x - b.width / 2)) - PAD
    const y = Math.min(...mine.map((b) => b.y - b.height / 2)) - HEAD
    return {
      title: group.title,
      x,
      y,
      width: Math.max(...mine.map((b) => b.x + b.width / 2)) + PAD - x,
      height: Math.max(...mine.map((b) => b.y + b.height / 2)) + PAD - y,
    }
  })

  const size = down ? { width: across, height: total } : { width: Math.max(width, total), height: across + crossStart }
  placeLabels(edges, boxes, frames, size, (name) => shape(name) === 'decision')
  return { ...size, direction, list: false, boxes, edges, frames, legend }
}

type Rect = { left: number; right: number; top: number; bottom: number }

const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** The room a label takes where it is put. */
export function labelRect(text: string, { x, y, anchor }: NonNullable<PlacedEdge['label']>): Rect {
  const wide = text.length * CHAR
  const left = anchor === 'start' ? x : anchor === 'end' ? x - wide : x - wide / 2
  return { left, right: left + wide, top: y - 9, bottom: y + 3 }
}

/**
 * Put each label beside its own line, over nothing: no box, label, frame title or other
 * line. One with nowhere to go gets no place, and shows when its line is pointed at.
 */
function placeLabels(edges: PlacedEdge[], boxes: PlacedBox[], frames: FlowLayout['frames'], size: { width: number; height: number }, asks: (name: string) => boolean) {
  const taken: Rect[] = [
    ...boxes.map((b) => ({ left: b.x - b.width / 2, right: b.x + b.width / 2, top: b.y - b.height / 2, bottom: b.y + b.height / 2 })),
    ...frames.map((f) => ({ left: f.x + 4, right: f.x + Math.min(f.width, f.title.length * CHAR + 12), top: f.y + 2, bottom: f.y + 16 })),
  ]
  const segments = edges.map((e) =>
    e.points.slice(1).map(([x, y], i) => {
      const [x0, y0] = e.points[i]!
      return { x0, y0, x1: x, y1: y, rect: { left: Math.min(x0, x) - 0.5, right: Math.max(x0, x) + 0.5, top: Math.min(y0, y) - 0.5, bottom: Math.max(y0, y) + 0.5 } }
    }),
  )
  edges.forEach((edge, i) => {
    if (!edge.text || edge.style) return
    const shared = (s: (typeof segments)[number][number]) => segments.some((other, j) => j !== i && other.some((o) => overlaps(o.rect, s.rect)))
    // A stretch only this line runs along says best which line the words belong to.
    // A decision's answer is read as it leaves; other words sit nearer where the line arrives.
    const ordered = asks(edge.from) ? segments[i]! : [...segments[i]!].reverse()
    const own = [...ordered].sort((a, b) => Number(shared(a)) - Number(shared(b)))
    const places = own.flatMap(({ x0, y0, x1, y1 }): NonNullable<PlacedEdge['label']>[] => {
      const flat = Math.abs(y1 - y0) < 0.5
      return (asks(edge.from) ? [0.25, 0.5, 0.75] : [0.5, 0.25, 0.75]).flatMap((t): NonNullable<PlacedEdge['label']>[] => {
        const x = x0 + (x1 - x0) * t
        const y = y0 + (y1 - y0) * t
        return flat
          ? [{ x, y: y - 4, anchor: 'middle' as const }, { x, y: y + 11, anchor: 'middle' as const }]
          : [{ x: x + 5, y: y + 4, anchor: 'start' as const }, { x: x - 5, y: y + 4, anchor: 'end' as const }]
      })
    })
    const found = places.find((place) => {
      const rect = labelRect(edge.text!, place)
      if (rect.left < 0 || rect.right > size.width || rect.top < 0 || rect.bottom > size.height) return false
      return !taken.some((t) => overlaps(t, rect)) && !segments.some((line) => line.some((s) => overlaps(s.rect, rect)))
    })
    if (!found) return
    edge.label = found
    taken.push(labelRect(edge.text, found))
  })
}

/** Every group's frame holds its own boxes only, and no two overlap. */
function framesClean(flow: Flow, layout: FlowLayout) {
  const rects = layout.frames.map((f) => ({ left: f.x, right: f.x + f.width, top: f.y, bottom: f.y + f.height }))
  return rects.every((frame, i) => {
    const strangers = layout.boxes.filter((b) => !flow.groups[i]!.members.includes(b.name))
    const held = strangers.some((b) => !b.jump && overlaps(frame, { left: b.x - b.width / 2, right: b.x + b.width / 2, top: b.y - b.height / 2, bottom: b.y + b.height / 2 }))
    return !held && !rects.slice(i + 1).some((other) => overlaps(frame, other))
  })
}

/**
 * The diagram at `width`: in the direction asked for, else the other one, else as a list.
 * A diagram with no links has nothing to list, so it is drawn and scrolls.
 */
export function layoutFlow(flow: Flow, width: number, pins: Pins = {}): FlowLayout {
  const other: Axis = flow.direction === 'down' ? 'right' : 'down'
  const planned = planFlow(flow)
  // Where a spine would put a stranger inside a group's frame, give each group its own lane.
  const apart: Plan = { rows: flow.rows, links: flow.links, jumps: new Map(), spine: new Set() }
  const draw = (direction: Axis, anyway: boolean) => {
    // Which plan is chosen from the diagram as it comes, so moving a box doesn't change it.
    const spined = attempt(flow, planned, width, direction, {}, anyway)
    const plan = spined && framesClean(flow, spined) ? planned : apart
    return attempt(flow, plan, width, direction, pins, anyway)
  }
  const found = draw(flow.direction, false) ?? draw(other, false)
  if (found) return found
  if (!flow.links.length) return draw('down', true)!
  return { width, height: 0, direction: 'down', list: true, boxes: [], edges: [], frames: [], legend: [] }
}

/** The same line with its corners rounded, for `style line: curved`. Hops are left as they are. */
export function roundCorners(path: string, radius = 10): string {
  const steps = path.match(/[MHVA][^MHVA]*/g) ?? []
  let [x, y] = [0, 0]
  const segments = steps.map((step) => {
    const kind = step[0]!
    const n = step.slice(1).trim().split(/[ ,]+/).map(Number)
    const from: [number, number] = [x, y]
    if (kind === 'H') x = n[0]!
    else if (kind === 'V') y = n[0]!
    else [x, y] = [n.at(-2)!, n.at(-1)!]
    return { kind, step, from, to: [x, y] as [number, number] }
  })
  let out = ''
  let trimmed = 0
  segments.forEach((s, i) => {
    if (s.kind !== 'H' && s.kind !== 'V') return void (out += s.step)
    const next = segments[i + 1]
    const turns = next && (next.kind === 'H' || next.kind === 'V') && next.kind !== s.kind
    const axis = s.kind === 'H' ? 0 : 1
    const long = Math.abs(s.to[axis] - s.from[axis]) - trimmed
    const ahead = turns ? Math.abs(next.to[1 - axis]! - next.from[1 - axis]!) : 0
    // Never more than half of either run, so two corners can't overlap.
    const r = turns ? Math.max(0, Math.min(radius, long / 2, ahead / 2)) : 0
    const way = Math.sign(s.to[axis] - s.from[axis])
    out += `${s.kind}${s.to[axis] - way * r}`
    trimmed = r
    if (!r) return
    const turn = Math.sign(next!.to[1 - axis]! - next!.from[1 - axis]!)
    const end = axis === 0 ? [s.to[0], s.to[1] + turn * r] : [s.to[0] + turn * r, s.to[1]]
    out += `Q${s.to[0]} ${s.to[1]} ${end[0]} ${end[1]}`
  })
  return out
}
