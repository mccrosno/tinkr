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

import { FLOW_LIMITS, rankFlow, type Flow, type FlowLink, type FlowShape } from './flowModel'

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
  /** A line pointing both ways: the arrowhead at its start. */
  tail?: string
  /** The corners of the line, from `from` to `to`. */
  points: [number, number][]
  text?: string
  /** Where the words go. `y` is the first line's baseline; `lines` is there when a long label is broken in two. */
  label?: { x: number; y: number; anchor: 'start' | 'middle' | 'end'; lines?: string[] }
  /** Which of the legend's dash patterns it is drawn in, from 1. */
  style?: number
  /** Part of the main path. */
  main?: boolean
  /** Two lines folded into one that points both ways. */
  both?: boolean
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
  /** A group can have several frames, one for each run of its boxes; `group` is its place in the flow. */
  frames: { group: number; title: string; x: number; y: number; width: number; height: number }[]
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
/** Further apart than this (along the flow), a group's steps get a frame each rather than one long frame. */
const FRAME_GAP = 110
const LANE = 10
const HOP = 4
/** A line takes a box's side only where its way runs at least this far past the box. */
const SIDE_ROOM = 20
/** A loop back runs up its own column, so it needs less room beside the box than a line that would otherwise leave from the bottom. */
const LOOP_ROOM = 12
/** How far the tick where a line breaks for another reaches either side of it. */
const TICK = 3
/** The straight stretch kept at each end of a slanted line, and the height its gap is given (in lanes). */
const STUB = 9
/** Half the length of the tick that ends a gap in a slanted line. */
const SLANT_TICK = 6
/** The straight stretch into the box is longer, so the arrowhead has room before it. */
const STUB_IN = 18
const SLANT_LEVELS = 5

/** How a line is drawn where it crosses another. */
export type Crossing = 'break' | 'hop' | 'square' | 'plain'
/** What the flow cards are drawn with; the preference sets it. */
export const flowLook: { crossing: Crossing } = { crossing: 'break' }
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

function attempt(flow: Flow, plan: Plan, width: number, direction: Axis, pins: Pins, anyway: boolean, compact = true): FlowLayout | null {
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
  const own = grouped && !spined ? [...new Set(rows.flat().map(groupOf))] : []
  if (own.length && !own.includes(-1)) own.push(-1)
  // Between each two group lanes is a gutter (numbered from GUTTER) for the lines passing from one
  // to the other, so they run right beside the boxes instead of out at the far edge. A gutter no
  // line uses takes no room.
  const GUTTER = 1000
  const lanes = spined ? [LOOPS, SPINE, SIDE, FAR] : grouped ? own.flatMap((g, i) => (i ? [GUTTER + i - 1, g] : [g])) : [-1]
  const laneOf = (name: string) => (spined ? (spine.has(name) ? SPINE : SIDE) : grouped ? lanes.indexOf(groupOf(name)) : 0)
  /** The lane for a line passing between two boxes. */
  const threadLane = (upper: Item, lower: Item, back: boolean) => {
    if (spined) {
      if (back) return lower.lane === SPINE ? LOOPS : FAR
      // Where the main path waits below a group, it still drops straight down the spine.
      const open = upper.lane === SPINE && lower.lane === SPINE && !rows.slice(upper.rank + 1, lower.rank).flat().some((n) => spine.has(n))
      return open ? SPINE : SIDE
    }
    // Lanes alternate group, gutter, group: the line takes the gutter just after the nearer group.
    return upper.lane === lower.lane ? upper.lane : lanes.indexOf(GUTTER + Math.min(upper.lane, lower.lane) / 2)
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

  // ---- Routing. Every line is settled in one pass: which side of each box it uses, which column it
  // runs down, and where it touches the box. For each line a few candidate routes are built out of
  // the columns placement reserved, each is scored (turns first, then crossings, then length), and
  // the best is kept. Nothing here is a special case: a decision's side exit, a loop's side entry
  // and a line dropping straight down beside its target are all just the route with the fewest turns.
  const cross = (name: string) => (down ? items.get(name)!.size : heightFor(name, wide))
  const halfOf = (item: Item) => cross(item.name) / 2
  const related = (a: number, b: number) => links[a]!.from === links[b]!.from || links[a]!.to === links[b]!.to
  /** The distance between two points on one side of a box. */
  const PORT_GAP = 14
  const [TURN, CROSSING, ALONG] = [600, 1000, 9000]
  type Mode = -1 | 0 | 1
  /** `top`/`bottom` are the two ends of the chain: 0 is the face (a straight stub), -1 and 1 the side the line leaves by. */
  type Pick = { top: Mode; bottom: Mode; trunk: 'own' | 'top' | 'bottom' | 'out'; out: number }
  interface Geo {
    cols: { c1: number; c2: number }[]
    stubs: { rank: number; lo: number; hi: number }[]
    through: { rank: number; x: number }[]
    gaps: Map<number, { c1: number; c2: number }>
    turns: number
    length: number
  }
  const ports = { top: chains.map(() => NaN), bottom: chains.map(() => NaN) }
  const endItem = (edge: number, end: 'top' | 'bottom') => (end === 'top' ? chains[edge]!.chain[0]! : chains[edge]!.chain.at(-1)!)
  const faceRoom = (item: Item) => Math.max(0, halfOf(item) - 10)
  const portNow = (edge: number, end: 'top' | 'bottom') => {
    const item = endItem(edge, end)
    const at = ports[end][edge]!
    return item.name && !Number.isNaN(at) ? at : item.c
  }
  const blocked = (rank: number, own: Item, low: number, high: number) =>
    ranks[rank]!.some((o) => o !== own && o.c + o.size / 2 > low && o.c - o.size / 2 < high)
  /** Which ends may leave or enter by a side: a decision's corners, any loop, a two-way pair's first box, and a plain box's side on arrival. */
  const sideOk = (edge: number, end: 'top' | 'bottom') => {
    const item = endItem(edge, end)
    if (!item.name || jumps.has(item.name)) return false
    const { back } = chains[edge]!
    const source = (end === 'top') !== back
    const decision = shape(item.name) === 'decision'
    return source ? true : back || (!decision && !links[edge]!.both)
  }

  /** The corners of a candidate, or null where it would pass through a box or leave the card. */
  const geo = (edge: number, pick: Pick): Geo | null => {
    const { back, chain } = chains[edge]!
    const n = chain.length - 1
    const [top, bottom] = [chain[0]!, chain[n]!]
    if (pick.trunk === 'top' && (pick.top !== 0 || n < 2)) return null
    if (pick.trunk === 'bottom' && (pick.bottom !== 0 || n < 2)) return null
    const [pt, pb] = [portNow(edge, 'top'), portNow(edge, 'bottom')]
    if (pick.trunk === 'out' && (n < 2 || (!pick.top && !pick.bottom))) return null
    // 'out': the line's own column, moved out just far enough to clear the side of the box it enters or leaves by.
    const clear = (m: Item) => {
      let x = m.c
      for (const [item, sign] of [[top, pick.top], [bottom, pick.bottom]] as const) {
        if (!sign) continue
        const near = item.c + sign * (halfOf(item) + (back ? LOOP_ROOM : SIDE_ROOM) + 4)
        x = sign > 0 ? Math.max(x, near) : Math.min(x, near)
      }
      return x
    }
    const xs = chain.slice(1, -1).map((m) => (pick.trunk === 'top' ? pt : pick.trunk === 'bottom' ? pb : pick.trunk === 'out' ? clear(m) : m.c))
    const cols: Geo['cols'] = []
    if (n === 1) {
      if (pick.top === 0 && pick.bottom === 0) cols.push({ c1: pt, c2: pb })
      else if (pick.bottom === 0) cols.push({ c1: pb, c2: pb })
      else if (pick.top === 0) cols.push({ c1: pt, c2: pt })
      else cols.push({ c1: pick.out, c2: pick.out })
    } else {
      for (let i = 0; i < n; i++) cols.push({ c1: i === 0 ? (pick.top === 0 ? pt : xs[0]!) : xs[i - 1]!, c2: i === n - 1 ? (pick.bottom === 0 ? pb : xs[n - 2]!) : xs[i]! })
    }
    const stubs: Geo['stubs'] = []
    const room = back ? LOOP_ROOM : SIDE_ROOM
    for (const [end, item, x] of [['top', top, cols[0]!.c1], ['bottom', bottom, cols[n - 1]!.c2]] as const) {
      const sign = end === 'top' ? pick.top : pick.bottom
      if (!sign) continue
      if (!sideOk(edge, end) || sign * (x - item.c) <= halfOf(item) + room) return null
      if (x < 4 || x > across - 4) return null
      const [lo, hi] = [Math.min(item.c, x), Math.max(item.c, x)]
      if (blocked(item.rank, item, lo, hi)) return null
      stubs.push({ rank: item.rank, lo, hi })
    }
    // A column that isn't the line's own must be free in every rank it passes.
    if (pick.trunk !== 'own') {
      for (const [k, m] of chain.slice(1, -1).entries()) if (blocked(m.rank, m, xs[k]! - THREAD / 2, xs[k]! + THREAD / 2)) return null
    }
    const through = chain.slice(1, -1).map((m, k) => ({ rank: m.rank, x: xs[k]! }))
    const gaps = new Map(cols.map((c, i) => [chain[i]!.rank, c] as const))
    const turns = cols.filter((c) => Math.abs(c.c1 - c.c2) > 0.5).length * 2 + stubs.length
    const length = sum(cols.map((c) => Math.abs(c.c1 - c.c2))) + sum(stubs.map((s) => s.hi - s.lo))
    return { cols, stubs, through, gaps, turns, length }
  }

  /** Crossings and lines lying along each other, between two chosen routes. */
  const meet = (a: Geo, ae: number, b: Geo, be: number) => {
    if (related(ae, be)) return { crossed: 0, along: 0 }
    let [crossed, along] = [0, 0]
    const inside = (x: number, p: { c1: number; c2: number }) => x > Math.min(p.c1, p.c2) + 0.5 && x < Math.max(p.c1, p.c2) - 0.5
    const bent = (p: { c1: number; c2: number }) => Math.abs(p.c1 - p.c2) > 0.5
    for (const [g, p] of a.gaps) {
      const q = b.gaps.get(g)
      if (!q) continue
      if (Math.abs(p.c1 - q.c1) < 3 || Math.abs(p.c2 - q.c2) < 3) along++
      // Whichever sideways run comes first, the other's upright part may cut through it.
      const first = (u: typeof p, v: typeof p) => Number(bent(u) && inside(v.c1, u)) + Number(bent(v) && inside(u.c2, v))
      crossed += Math.min(first(p, q), first(q, p))
    }
    for (const [x, y] of [[a, b], [b, a]] as const) {
      for (const s of x.stubs) {
        crossed += y.through.filter((t) => t.rank === s.rank && t.x > s.lo + 0.5 && t.x < s.hi - 0.5).length
        for (const o of y.stubs) if (o.rank === s.rank && x === a && Math.min(o.hi, s.hi) - Math.max(o.lo, s.lo) > 2) along++
      }
    }
    return { crossed, along }
  }

  /** What a candidate costs; lower is better. */
  const cost = (edge: number, pick: Pick, g: Geo, others: [number, Geo][]) => {
    const { back } = chains[edge]!
    let price = g.turns * TURN + g.length
    if (pick.trunk !== 'own') price += 15
    // A loop comes in by the side, and leaves by the side, whenever it can.
    if (back && pick.top === 0) price += 3000
    if (back && pick.bottom === 0) price += 1500
    for (const [o, og] of others) {
      const { crossed, along } = meet(g, edge, og, o)
      price += crossed * CROSSING + along * ALONG
    }
    return price
  }

  const picks: Pick[] = chains.map(() => ({ top: 0, bottom: 0, trunk: 'own', out: 0 }))
  const geos: Geo[] = chains.map((_, edge) => geo(edge, picks[edge]!)!)
  const sideKey = (item: Item, sign: number) => `${item.name}:${sign}`
  /** Candidates for a line, best first. A box side takes one line only. */
  const choose = (edge: number, used: Map<string, number>, others: [number, Geo][]) => {
    const { back, chain } = chains[edge]!
    const n = chain.length - 1
    const [top, bottom] = [chain[0]!, chain[n]!]
    const modes: Mode[] = [0, -1, 1]
    let best: { pick: Pick; g: Geo; price: number } | null = null
    for (const t of modes) {
      for (const b of modes) {
        for (const trunk of ['own', 'top', 'bottom', 'out'] as const) {
          // Two sides on one rank gap: the line goes out round the outer edges of both boxes.
          const sign = t || b
          const room = (back ? LOOP_ROOM : SIDE_ROOM) + 4
          const out = n === 1 && t && b ? (sign > 0 ? Math.max(top.c + halfOf(top), bottom.c + halfOf(bottom)) + room : Math.min(top.c - halfOf(top), bottom.c - halfOf(bottom)) - room) : 0
          if (n === 1 && t && b && t !== b) continue
          if ((t && used.get(sideKey(top, t)) !== undefined) || (b && used.get(sideKey(bottom, b)) !== undefined)) continue
          if (t && b && top === bottom) continue
          const pick: Pick = { top: t, bottom: b, trunk, out }
          const g = geo(edge, pick)
          if (!g) continue
          const price = cost(edge, pick, g, others)
          if (!best || price < best.price - 1e-9) best = { pick, g, price }
        }
      }
    }
    return best!
  }
  /** Lines that must be right first: loops (the least room), then pairs, then the longest. */
  const priority = chains
    .map((_, edge) => edge)
    .sort((a, b) => Number(chains[b]!.back) - Number(chains[a]!.back) || Number(!!links[b]!.both) - Number(!!links[a]!.both) || chains[b]!.chain.length - chains[a]!.chain.length || a - b)

  /** Where each line touches its boxes: lines leaving a box share a point, lines arriving from different boxes each get their own. */
  const allocatePorts = () => {
    const faces = new Map<string, { edge: number; end: 'top' | 'bottom'; key: string; want: number }[]>()
    chains.forEach(({ back, chain }, edge) => {
      for (const end of ['top', 'bottom'] as const) {
        if ((end === 'top' ? picks[edge]!.top : picks[edge]!.bottom) !== 0) continue
        const item = endItem(edge, end)
        if (!item.name) continue
        const source = (end === 'top') !== back
        const n = chain.length - 1
        // What the line heads for: the column next to it, or (between neighbours) the other box's own point.
        const next = n === 1 ? portNow(edge, end === 'top' ? 'bottom' : 'top') : (end === 'top' ? chain[1]! : chain[n - 1]!).c
        const far = (back ? chain[n]! : chain[0]!).name
        const key = links[edge]!.both ? `both ${edge}` : source ? 'out' : `from ${far}`
        const face = `${item.name}:${end}`
        faces.set(face, [...(faces.get(face) ?? []), { edge, end, key, want: next }])
      }
    })
    for (const uses of faces.values()) {
      const item = endItem(uses[0]!.edge, uses[0]!.end)
      const room = faceRoom(item)
      const groups = new Map<string, typeof uses>()
      for (const u of uses) groups.set(u.key, [...(groups.get(u.key) ?? []), u])
      // A point leaves the middle of the face only where that makes its line straight: every line in
      // the group heads for one column, and the face reaches it. Otherwise it keeps the middle and
      // the line jogs in the gap, as a fork does.
      const list = [...groups.values()]
        .map((g) => {
          const heading = sum(g.map((u) => u.want)) / g.length
          const straight = g.every((u) => Math.abs(u.want - heading) < 0.5) && Math.abs(heading - item.c) <= room
          return { g, heading, straight, want: straight ? heading : item.c }
        })
        .sort((a, b) => a.heading - b.heading)
      // The point that makes a straight line stays where it is; the others make way for it.
      const at = spaced(list.map((l) => l.want), list.map((l) => (l.straight ? 50 : 1)),list.map(() => PORT_GAP), item.c - room - PORT_GAP / 2, item.c + room + PORT_GAP / 2)
      list.forEach(({ g }, i) => {
        for (const u of g) ports[u.end][u.edge] = Math.min(item.c + room, Math.max(item.c - room, at[i]!))
      })
    }
  }

  for (let round = 0; round < 3; round++) {
    const used = new Map<string, number>()
    const placed: [number, Geo][] = []
    for (const edge of priority) {
      const best = choose(edge, used, round ? placed.concat(chains.map((_, o) => [o, geos[o]!] as [number, Geo]).filter(([o]) => o !== edge && !placed.some(([p]) => p === o))) : placed)
      picks[edge] = best.pick
      geos[edge] = best.g
      placed.push([edge, best.g])
      const { chain } = chains[edge]!
      if (best.pick.top) used.set(sideKey(chain[0]!, best.pick.top), edge)
      if (best.pick.bottom) used.set(sideKey(chain.at(-1)!, best.pick.bottom), edge)
    }
    ports.top.fill(NaN)
    ports.bottom.fill(NaN)
    allocatePorts()
    chains.forEach((_, edge) => (geos[edge] = geo(edge, picks[edge]!) ?? geos[edge]!))
  }
  /** Each line's steps, in order from its upper box down. */
  const lineSteps = chains.map(({ chain }, edge) => chain.slice(0, -1).map((u) => steps[u.rank]!.find((o) => o.edge === edge && o.upper === u)!))
  lineSteps.forEach((list, edge) =>
    list.forEach((s, i) => {
      s.c1 = geos[edge]!.cols[i]!.c1
      s.c2 = geos[edge]!.cols[i]!.c2
    }),
  )

  // Two lines between neighbouring ranks that must cross would need long sideways runs one
  // above the other, crossing close to a corner. Drawn across, each line leaves from the side
  // it is heading for, and the two make a clean X. Each keeps a short straight stretch at both
  // ends, so its arrowhead sits on the box the usual way and not at a shallow slant.
  const slanted = new Set<Step>()
  for (const gap of steps) {
    const plain = gap.filter((s) => {
      const { chain, back } = chains[s.edge]!
      const pick = picks[s.edge]!
      return chain.length === 2 && !back && !links[s.edge]!.both && !pick.top && !pick.bottom && s.upper.name && s.lower.name && Math.abs(s.c1 - s.c2) > 0.5
    })
    const crossed = new Set<Step>()
    plain.forEach((a, i) =>
      plain.slice(i + 1).forEach((b) => {
        if (links[a.edge]!.from === links[b.edge]!.from || links[a.edge]!.to === links[b.edge]!.to) return
        if ((a.c1 - b.c1) * (a.c2 - b.c2) < 0) [a, b].forEach((s) => crossed.add(s))
      }),
    )
    // Once a gap has slanted lines, its other bent lines slant too: a sideways run would
    // cut straight through them.
    if (crossed.size) plain.forEach((s) => slanted.add(s))
  }
  slanted.forEach((s) => {
    const room = Math.max(0, cross(s.upper.name) / 2 - 10)
    s.c1 = s.upper.c + Math.sign(s.c2 - s.upper.c) * Math.min(room, cross(s.upper.name) / 4, 18)
  })

  // Lanes. Lines from one box, or into one box, may share; the rest each get their own.
  const levels = steps.map((gap) => {
    const bent = gap.filter((s) => Math.abs(s.c1 - s.c2) > 0.5 && !slanted.has(s))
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
    // A slanted line needs height to slant in, or it lies nearly flat.
    const room = gap.some((s) => slanted.has(s)) ? SLANT_LEVELS : 0
    return Math.max(room, done.length ? Math.max(...done.map((d) => d.level)) + 1 : 0)
  })

  // Along the main axis: each rank as thick as its biggest box, with the lanes between.
  const thick = ranks.map((rank) => (down ? Math.max(diamonds ? TALL : BOX, ...rank.filter((i) => i.name).map((i) => heightFor(i.name, wide))) : wide))
  // Room for a frame's bottom edge and the next frame's title is kept only between ranks where
  // a frame ends or starts. Inside a group the gap is as tight as outside any.
  const frameOf = (item: Item) => (item.name ? flow.groups.findIndex((g) => g.members.includes(item.name)) : -1)
  const framed = (r: number) => {
    const [here, next] = [new Set(ranks[r]!.map(frameOf)), new Set((ranks[r + 1] ?? []).map(frameOf))]
    return [...here].some((g) => g >= 0 && !next.has(g)) || [...next].some((g) => g >= 0 && !here.has(g))
  }
  // ...and only where those frames would sit one above the other. A box in a different lane, beside
  // the frame, has its own frame and title clear of it, so the two ranks can be as close as the line allows.
  const stacked = (r: number) => {
    const [upper, lower] = [ranks[r]!.filter((i) => i.name), (ranks[r + 1] ?? []).filter((i) => i.name)]
    return upper.some((u) => lower.some((v) => frameOf(u) !== frameOf(v) && (frameOf(u) >= 0 || frameOf(v) >= 0) && Math.abs(u.c - v.c) < (u.size + v.size) / 2 + 2 * PAD))
  }
  const headRoom = levels.map((_, r) => (down && grouped && framed(r) && stacked(r) ? 16 : 0))
  // A gap is as tall as the routes through it need. Words need room only where a labelled line has
  // nothing longer to sit on (a line that stays in one gap, or an answer leaving a diamond); a gap
  // with no such line can be as short as the arrowhead allows.
  const wordsIn = (r: number) =>
    ranks[r]!.some((i) => i.name && shape(i.name) === 'decision') ||
    chains.some(({ chain }, edge) => !!links[edge]!.label && !styleOf(links[edge]!.label, links[edge]!.from) && chain[0]!.rank <= r && chain.at(-1)!.rank > r && (chain.length === 2 || chain.length === 3) && !picks[edge]!.top && !picks[edge]!.bottom)
  // Between two frames (headRoom) the gap also holds the first one's bottom edge and the next one's title.
  const base = (r: number) => (down ? (grouped && headRoom[r] ? 44 : wordsIn(r) ? 42 : 32) : gapRight)
  const gaps = levels.map((n, r) => Math.max(base(r), n * LANE + 18 + headRoom[r]! + (down && wordsIn(r) ? 8 : 0)))
  const first = down ? (grouped ? HEAD + 2 : 0) + 1 : edgePad
  const tail = down ? 1 + (grouped ? PAD + 1 : 0) : edgePad
  const strict = thick.map((_, r) => first + sum(thick.slice(0, r)) + sum(gaps.slice(0, r)))

  // Packed rows. Rows don't have to be a full gap apart where nothing sits between them: a box in the
  // next lane over needs only the room its own line needs, and may stand beside the box above it. Each
  // pair of ranks is kept apart by what really lies between them: boxes that overlap across, the room a
  // line needs (arrow, stub, a track for a sideways run), and the boxes a stub or a run passes.
  const packed = (() => {
    if (!down || !compact || ranks.length < 2) return null
    const hh = (i: Item) => heightFor(i.name, wide) / 2
    const real = ranks.map((rank) => rank.filter((i) => i.name))
    const need: { from: number; d: number }[][] = ranks.map(() => [])
    /** The middle of rank `to` is at least `d` below the middle of rank `from`. */
    const add = (from: number, to: number, d: number) => {
      if (to > from) need[to]!.push({ from, d })
    }
    for (let r = 0; r < real.length; r++) {
      for (let s = r + 1; s < real.length; s++) {
        for (const u of real[r]!) {
          for (const v of real[s]!) {
            if (Math.abs(u.c - v.c) >= (u.size + v.size) / 2 + 2) continue
            // Different frames one above the other keep the room for the frame's edge and the next one's title.
            const stack = grouped && frameOf(u) !== frameOf(v) && (frameOf(u) >= 0 || frameOf(v) >= 0)
            add(r, s, hh(u) + hh(v) + (stack ? PAD + HEAD + 4 : 12))
          }
        }
      }
    }
    // Where a sideways run needs tracks, the two ranks keep the whole gap they were given.
    levels.forEach((n, g) => {
      if (n > 0) add(g, g + 1, thick[g]! / 2 + thick[g + 1]! / 2 + gaps[g]!)
    })
    chains.forEach(({ chain }, edge) => {
      const [top, bottom] = [chain[0]!, chain.at(-1)!]
      const pick = picks[edge]!
      const [out, into] = [pick.top ? 0 : hh(top), pick.bottom ? 0 : hh(bottom)]
      const words = !!links[edge]!.label && !styleOf(links[edge]!.label, links[edge]!.from)
      // The straight stretch the line needs between where it leaves and where it arrives.
      const room = pick.top && pick.bottom ? (words ? 30 : 18) : pick.top ? 24 : pick.bottom ? 16 : words && chain.length <= 3 ? 42 : 32
      add(top.rank, bottom.rank, room + out + into)
      // A sideways stub passes the boxes of other ranks beside it: it must clear them.
      for (const stub of geos[edge]!.stubs) {
        real.forEach((list, r2) => {
          if (r2 === stub.rank) return
          for (const w of list) {
            const side = w.size / 2 + (grouped && frameOf(w) >= 0 ? PAD : 0)
            if (w.c + side <= stub.lo - 2 || w.c - side >= stub.hi + 2) continue
            // A framed box has its title above it and its frame's edge below, which the stub clears too.
            const framed = grouped && frameOf(w) >= 0
            if (r2 > stub.rank) add(stub.rank, r2, hh(w) + (framed ? HEAD + 6 : 10))
            else add(r2, stub.rank, hh(w) + (framed ? PAD + 10 : 10))
          }
        })
      }
      // A run down a column keeps clear of the boxes above where it leaves and below where it arrives.
      const columns = geos[edge]!.cols.flatMap((c) => [c.c1, c.c2])
      real.forEach((list, r2) => {
        for (const w of list) {
          if (w === top || w === bottom || !columns.some((x) => Math.abs(x - w.c) < w.size / 2 + 3)) continue
          if (r2 < top.rank) add(r2, top.rank, hh(w) - out + 4)
          else if (r2 > bottom.rank) add(bottom.rank, r2, hh(w) + 4 - into)
        }
      })
    })
    const m: number[] = []
    for (let r = 0; r < ranks.length; r++) {
      m[r] = r ? Math.max(m[r - 1]! + 10, ...need[r]!.map((n) => m[n.from]! + n.d)) : first + thick[0]! / 2
    }
    return m.map((v, r) => v - thick[r]! / 2)
  })()
  const total = (packed ? packed.at(-1)! + thick.at(-1)! : first + sum(thick) + sum(gaps)) + tail
  if (!down && total > width + 0.5 && !anyway) return null
  const shift = down ? 0 : Math.max(0, (width - total) / 2)
  const starts = (packed ?? strict).map((v) => shift + v)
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
  const routes = chains.map(({ chain }, edge) => {
    const pick = picks[edge]!
    const points: [number, number][] = []
    const list = lineSteps[edge]!
    list.forEach((s, i) => {
      const [upper, lower] = [chain[i]!, chain[i + 1]!]
      if (!i) {
        if (pick.top) points.push([middle(upper.rank), upper.c + pick.top * halfOf(upper)], [middle(upper.rank), s.c1])
        else points.push([rim(upper, s.c1, 'after'), s.c1])
      }
      if (s.level >= 0) {
        const gapStart = starts[upper.rank]! + thick[upper.rank]!
        const lane = gapStart + (gaps[upper.rank]! - headRoom[upper.rank]!) / 2 + (s.level - (levels[upper.rank]! - 1) / 2) * LANE
        points.push([lane, s.c1], [lane, s.c2])
      }
      if (slanted.has(s)) {
        // Straight out of the upper box, across, then straight into the lower one.
        const out = rim(upper, s.c1, 'after') + STUB
        const into = rim(lower, s.c2, 'before') - STUB_IN
        points.push([out, s.c1], [into, s.c2])
      }
      if (i !== list.length - 1) return
      if (pick.bottom) points.push([middle(lower.rank), s.c2], [middle(lower.rank), lower.c + pick.bottom * halfOf(lower)])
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

  // What a slanted line can cross, as stretches on the page: other slanted lines and the runs
  // along the main axis.
  const crossable = [
    ...routes.flatMap((points, edge) =>
      points.slice(1).flatMap(([m, c], i) => {
        const [m0, c0] = points[i]!
        return Math.abs(m - m0) >= 0.5 && Math.abs(c - c0) >= 0.5 ? [{ edge, slant: true, a: xy(m0, c0), b: xy(m, c) }] : []
      }),
    ),
    ...straight.map((s) => ({ edge: s.edge, slant: false, a: xy(s.low, s.c), b: xy(s.high, s.c) })),
  ]

  const edges: PlacedEdge[] = links.map((link, edge) => {
    const { back } = chains[edge]!
    const points = back ? [...routes[edge]!].reverse() : routes[edge]!
    const at = (m: number, c: number) => xy(m, c).join(' ')
    const num = (n: number) => Math.round(n * 10) / 10
    /**
     * A slanted stretch. Where it crosses another line it stops at a flat tick each side, lying
     * along that other line, and carries on: the same break as a sideways run makes. Of two
     * slanted lines the one drawn later is the one that breaks. The gap is wider the shallower
     * the crossing, so the other line passes through it clear of both ticks.
     */
    const slant = (m0: number, c0: number, m: number, c: number) => {
      const [ax, ay] = xy(m0, c0)
      const [bx, by] = xy(m, c)
      const len = Math.hypot(bx - ax, by - ay)
      const [ux, uy] = [(bx - ax) / len, (by - ay) / len]
      const cuts = flowLook.crossing === 'plain' ? [] : crossable
        .filter((o) => o.edge !== edge && !related(o.edge, edge) && (!o.slant || o.edge < edge))
        .flatMap((o) => {
          const [dx, dy] = [o.b[0] - o.a[0], o.b[1] - o.a[1]]
          const den = ux * dy - uy * dx
          if (Math.abs(den) < 1e-6) return []
          const [wx, wy] = [o.a[0] - ax, o.a[1] - ay]
          const at = (wx * dy - wy * dx) / den
          const along = (wx * uy - wy * ux) / den
          if (along < 0 || along > 1) return []
          const gap = num(Math.min(14, Math.max(HOP, (HOP * Math.hypot(dx, dy)) / Math.abs(den))))
          // The ticks lie along the line that passes, so the gap is cut at its angle.
          const way: [number, number] = [(dx / Math.hypot(dx, dy)) * SLANT_TICK, (dy / Math.hypot(dx, dy)) * SLANT_TICK]
          return at - gap > 1.5 && at + gap < len - 1.5 ? [{ at, gap, way }] : []
        })
        .sort((p, q) => p.at - q.at)
        .filter((cut, i, all) => !i || cut.at - cut.gap > all[i - 1]!.at + all[i - 1]!.gap)
      const tick = (d: number, [nx, ny]: [number, number]) => `M${num(ax + ux * d - nx)} ${num(ay + uy * d - ny)}L${num(ax + ux * d + nx)} ${num(ay + uy * d + ny)}`
      const point = (d: number) => `${num(ax + ux * d)} ${num(ay + uy * d)}`
      // A hop goes over the line, to the right of the way this line runs; a square one is a
      // bump of the same height.
      const bump = (d: number, h: number) => `${num(ax + ux * d - uy * h)} ${num(ay + uy * d + ux * h)}`
      const angle = num((Math.atan2(uy, ux) * 180) / Math.PI)
      const over = ({ at, gap, way }: (typeof cuts)[number]) =>
        flowLook.crossing === 'hop'
          ? `L${point(at - gap)}A${gap} ${HOP} ${angle} 0 1 ${point(at + gap)}`
          : flowLook.crossing === 'square'
            ? `L${point(at - gap)}L${bump(at - gap, HOP)}L${bump(at + gap, HOP)}L${point(at + gap)}`
            : `L${point(at - gap)}${tick(at - gap, way)}${tick(at + gap, way)}M${point(at + gap)}`
      return cuts.map(over).join('') + `L${bx} ${by}`
    }
    // A run along one axis only is written as a horizontal or vertical line.
    const run = (m: number, c: number, sideways: boolean) => (sideways === down ? `H${xy(m, c)[0]}` : `V${xy(m, c)[1]}`)
    let path = `M${at(...points[0]!)}`
    points.slice(1).forEach(([m, c], i) => {
      const [m0, c0] = points[i]!
      if (Math.abs(c - c0) >= 0.5 && Math.abs(m - m0) < 0.5) {
        const way = Math.sign(c - c0)
        const hops = flowLook.crossing === 'plain' ? [] : [...new Set(
          straight
            .filter((s) => !related(s.edge, edge) && (s.c - c0) * way > HOP && (c - s.c) * way > HOP && m > s.low + 1 && m < s.high - 1)
            .map((s) => s.c),
        )].sort((a, b) => (a - b) * way)
        const sweep = way > 0 === down ? 1 : 0
        for (const hop of hops) {
          path += run(m, hop - HOP * way, true)
          // Where one line crosses another: a round hop over it, a square one, a gap in it
          // (which stays open: nothing is drawn across), or (with no hops at all) a plain cross.
          if (flowLook.crossing === 'square') path += `L${at(m - HOP, hop - HOP * way)}L${at(m - HOP, hop + HOP * way)}L${at(m, hop + HOP * way)}`
          else if (flowLook.crossing === 'break') {
            // The crossed line stops at a flat tick each side of the line that passes:  ---| | |---
            const [before, after] = [hop - HOP * way, hop + HOP * way]
            const tick = (c: number) => `M${at(m - TICK, c)}L${at(m + TICK, c)}`
            path += `${tick(before)}${tick(after)}M${at(m, after)}`
          }
          else path += `A${HOP} ${HOP} 0 0 ${sweep} ${at(m, hop + HOP * way)}`
        }
        path += run(m, c, true)
      } else if (Math.abs(m - m0) >= 0.5 && Math.abs(c - c0) >= 0.5) path += slant(m0, c0, m, c)
      else if (Math.abs(m - m0) >= 0.5) path += run(m, c, false)
    })
    // The arrow points the way a run goes: `tip` is where it ends, `last` the corner before it.
    const arrow = ([tipM, tipC]: [number, number], [lastM, lastC]: [number, number], way: number) =>
      Math.abs(lastM - tipM) < 0.5
        ? `M${at(tipM - 4, tipC - 6 * Math.sign(tipC - lastC))}L${at(tipM, tipC)}L${at(tipM + 4, tipC - 6 * Math.sign(tipC - lastC))}`
        : `M${at(tipM - 6 * way, tipC - 4)}L${at(tipM, tipC)}L${at(tipM - 6 * way, tipC + 4)}`
    const head = arrow(points.at(-1)!, points.at(-2)!, back ? -1 : 1)
    // Two lines folded into one point both ways: the same arrow at the start, the other way round.
    const tail = link.both ? arrow(points[0]!, points[1]!, Math.sign(points[0]![0] - points[1]![0]) || 1) : undefined
    return {
      from: link.from,
      to: link.target ?? link.to,
      ...(link.target ? { into: link.to } : {}),
      ...(!back && chains[edge]!.chain.every((item) => item.lane === SPINE) && spined ? { main: true } : {}),
      path,
      head,
      ...(tail ? { tail, both: true } : {}),
      points: points.map(([m, c]) => xy(m, c)),
      ...(link.label ? { text: link.label } : {}),
      ...(styleOf(link.label, link.from) ? { style: styleOf(link.label, link.from)! } : {}),
    }
  })
  // Packed rows must come out clean: where a line would touch a box, or two boxes or lines would lie
  // on each other, the rows go back to a full gap apart.
  if (packed && !tidy(boxes, edges, links)) return attempt(flow, plan, width, direction, pins, anyway, false)

  const frames = flow.groups.flatMap((group, at) => {
    const mine = group.members.map((n) => boxes.find((b) => b.name === n)!).sort((a, b) => (down ? a.y - b.y : a.x - b.x))
    const strangers = boxes.filter((b) => !b.jump && !group.members.includes(b.name))
    const around = (run: PlacedBox[]) => {
      const x = Math.min(...run.map((b) => b.x - b.width / 2)) - PAD
      const y = Math.min(...run.map((b) => b.y - b.height / 2)) - HEAD
      return {
        group: at,
        title: group.title,
        x,
        y,
        width: Math.max(...run.map((b) => b.x + b.width / 2)) + PAD - x,
        height: Math.max(...run.map((b) => b.y + b.height / 2)) + PAD - y,
      }
    }
    const holds = (f: { x: number; y: number; width: number; height: number }) =>
      strangers.some((s) => overlaps({ left: f.x, right: f.x + f.width, top: f.y, bottom: f.y + f.height }, { left: s.x - s.width / 2, right: s.x + s.width / 2, top: s.y - s.height / 2, bottom: s.y + s.height / 2 }))
    // A group whose steps are far apart (a customer who orders, then waits, then receives) gets
    // a frame for each run of steps. One frame across a long empty stretch would have other
    // groups' boxes and lines running through it, and read as if they belonged to the group.
    const start = (b: PlacedBox) => (down ? b.y - b.height / 2 : b.x - b.width / 2)
    const end = (b: PlacedBox) => (down ? b.y + b.height / 2 : b.x + b.width / 2)
    const runs: PlacedBox[][] = []
    for (const box of mine) {
      const run = runs[runs.length - 1]
      const apart = run ? start(box) - Math.max(...run.map(end)) > FRAME_GAP : false
      if (run && !apart && !holds(around([...run, box]))) run.push(box)
      else runs.push([box])
    }
    return runs.map(around)
  })

  const size = down ? { width: across, height: total } : { width: Math.max(width, total), height: across + crossStart }
  placeLabels(edges, boxes, frames, size, (name) => shape(name) === 'decision')
  return { ...size, direction, list: false, boxes, edges, frames, legend }
}

type Rect = { left: number; right: number; top: number; bottom: number }

const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** Whether the stretch from (x0, y0) to (x1, y1) passes through the rectangle. */
function cuts(x0: number, y0: number, x1: number, y1: number, r: Rect): boolean {
  let [lo, hi] = [0, 1]
  for (const [p, q, min, max] of [[x0, x1 - x0, r.left, r.right], [y0, y1 - y0, r.top, r.bottom]] as const) {
    if (Math.abs(q) < 1e-9) {
      if (p <= min || p >= max) return false
      continue
    }
    const [a, b] = [(min - p) / q, (max - p) / q]
    lo = Math.max(lo, Math.min(a, b))
    hi = Math.min(hi, Math.max(a, b))
    if (lo >= hi) return false
  }
  return true
}

/** No box on another, no line through a box that isn't its end, no two lines of different boxes lying along each other. */
function tidy(boxes: PlacedBox[], edges: PlacedEdge[], links: { from: string; to: string }[]): boolean {
  const rect = (b: PlacedBox): Rect => ({ left: b.x - b.width / 2, right: b.x + b.width / 2, top: b.y - b.height / 2, bottom: b.y + b.height / 2 })
  const grown = (r: Rect, by: number): Rect => ({ left: r.left - by, right: r.right + by, top: r.top - by, bottom: r.bottom + by })
  if (boxes.some((a, i) => boxes.slice(i + 1).some((b) => overlaps(grown(rect(a), 2), rect(b))))) return false
  const runs = edges.flatMap((e, edge) =>
    e.points.slice(1).map(([x, y], i) => {
      const [x0, y0] = e.points[i]!
      return { edge, x0, y0, x1: x, y1: y }
    }),
  )
  for (const s of runs) {
    const { from, to } = links[s.edge]!
    for (const b of boxes) {
      if (b.name === from || b.name === to) continue
      if (cuts(s.x0, s.y0, s.x1, s.y1, { ...rect(b), left: rect(b).left + 1, right: rect(b).right - 1, top: rect(b).top + 1, bottom: rect(b).bottom - 1 })) return false
    }
  }
  const related = (a: number, b: number) => links[a]!.from === links[b]!.from || links[a]!.to === links[b]!.to
  return !runs.some((a, i) =>
    runs.slice(i + 1).some((b) => {
      if (a.edge === b.edge || related(a.edge, b.edge)) return false
      const flatA = Math.abs(a.y1 - a.y0) < 0.5
      const flatB = Math.abs(b.y1 - b.y0) < 0.5
      const tallA = Math.abs(a.x1 - a.x0) < 0.5
      const tallB = Math.abs(b.x1 - b.x0) < 0.5
      if (flatA && flatB) return Math.abs(a.y0 - b.y0) < 3 && Math.min(Math.max(a.x0, a.x1), Math.max(b.x0, b.x1)) - Math.max(Math.min(a.x0, a.x1), Math.min(b.x0, b.x1)) > 2
      if (tallA && tallB) return Math.abs(a.x0 - b.x0) < 3 && Math.min(Math.max(a.y0, a.y1), Math.max(b.y0, b.y1)) - Math.max(Math.min(a.y0, a.y1), Math.min(b.y0, b.y1)) > 2
      return false
    }),
  )
}

/** How far a line stretch runs. */
const length = (s: { x0: number; y0: number; x1: number; y1: number }) => Math.abs(s.x1 - s.x0) + Math.abs(s.y1 - s.y0)
/** The height of a label, and the room kept for an arrowhead at the end of a line. */
const LABEL_HEIGHT = 12
const ARROW = 14

/** A long label broken in two at the space nearest its middle; null when it is short or has no space. */
export function splitLabel(text: string): [string, string] | null {
  if (text.length < 14) return null
  const middle = text.length / 2
  let at = -1
  for (let i = text.indexOf(' '); i >= 0; i = text.indexOf(' ', i + 1)) if (at < 0 || Math.abs(i - middle) < Math.abs(at - middle)) at = i
  return at > 0 ? [text.slice(0, at), text.slice(at + 1)] : null
}

/** The room a label takes where it is put. */
export function labelRect(text: string, { x, y, anchor, lines }: NonNullable<PlacedEdge['label']>): Rect {
  const rows = lines ?? [text]
  const wide = Math.max(...rows.map((l) => l.length)) * CHAR
  const left = anchor === 'start' ? x : anchor === 'end' ? x - wide : x - wide / 2
  return { left, right: left + wide, top: y - 9, bottom: y + 3 + (rows.length - 1) * LABEL_HEIGHT }
}

/**
 * Put each label on its own line, where it covers nothing else: no box, label, frame title or
 * other line. The same rule everywhere, so labels read as part of the line and not as
 * scattered notes: a decision's answer sits on the stretch leaving the diamond, any other
 * label in the middle of the longest stretch only this line runs along. The line is hidden
 * behind the words by a halo (see blocks.css). Where no such stretch is long enough the words
 * go beside the line instead; one with nowhere to go gets no place, and shows when its line
 * is pointed at.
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
    // On the line: the middle of the stretch, clear of the arrowhead at the end of the last one.
    const last = segments[i]!.at(-1)
    const stretches = (asks(edge.from) ? own : [...own].sort((a, b) => Number(shared(a)) - Number(shared(b)) || length(b) - length(a)))
    // One line of words, or two for a long label: the first that fits a stretch is used, so a
    // long label stays on its line instead of being thrown to the side.
    const split = splitLabel(edge.text)
    const variants: string[][] = split ? [[edge.text], split] : [[edge.text]]
    const mark = (lines: string[]) => (lines.length > 1 ? { lines } : {})
    const on = stretches.flatMap((s): NonNullable<PlacedEdge['label']>[] => {
      const flat = Math.abs(s.y1 - s.y0) < 0.5
      const room = length(s) - (s === last ? ARROW : 0)
      const t = room / 2 / length(s)
      return variants.flatMap((lines) => {
        const wide = Math.max(...lines.map((l) => l.length)) * CHAR + 8
        if (room < (flat ? wide : lines.length * LABEL_HEIGHT + 4)) return []
        // The block of words is centred on the line.
        return [{ x: s.x0 + (s.x1 - s.x0) * t, y: s.y0 + (s.y1 - s.y0) * t + 4 - ((lines.length - 1) * LABEL_HEIGHT) / 2, anchor: 'middle' as const, ...mark(lines) }]
      })
    })
    const beside = variants.flatMap((lines) =>
      own.flatMap(({ x0, y0, x1, y1 }): NonNullable<PlacedEdge['label']>[] => {
        const flat = Math.abs(y1 - y0) < 0.5
        const extra = (lines.length - 1) * LABEL_HEIGHT
        return (asks(edge.from) ? [0.25, 0.5, 0.75] : [0.5, 0.25, 0.75]).flatMap((t): NonNullable<PlacedEdge['label']>[] => {
          const x = x0 + (x1 - x0) * t
          const y = y0 + (y1 - y0) * t
          return flat
            ? [{ x, y: y - 4 - extra, anchor: 'middle' as const, ...mark(lines) }, { x, y: y + 11, anchor: 'middle' as const, ...mark(lines) }]
            : [{ x: x + 5, y: y + 4 - extra / 2, anchor: 'start' as const, ...mark(lines) }, { x: x - 5, y: y + 4 - extra / 2, anchor: 'end' as const, ...mark(lines) }]
        })
      }),
    )
    const found = [...on, ...beside].find((place, k) => {
      const rect = labelRect(edge.text!, place)
      if (rect.left < 0 || rect.right > size.width || rect.top < 0 || rect.bottom > size.height) return false
      // On its own line is the point; the places beside it must be clear of every line.
      return !taken.some((t) => overlaps(t, rect)) && !segments.some((line, j) => (k < on.length && j === i ? false : line.some((s) => overlaps(s.rect, rect))))
    })
    if (!found) return
    edge.label = found
    taken.push(labelRect(edge.text, found))
  })
}

/** Every group's frame holds its own boxes only, and no two overlap. */
function framesClean(flow: Flow, layout: FlowLayout) {
  // One frame round all of a group, as if it were never split into runs: the plan is judged on
  // whether the group sits together, since that is what keeps the diagram compact.
  const rects = flow.groups.map((g) => {
    const mine = layout.boxes.filter((b) => g.members.includes(b.name))
    return { left: Math.min(...mine.map((b) => b.x - b.width / 2)) - PAD, right: Math.max(...mine.map((b) => b.x + b.width / 2)) + PAD, top: Math.min(...mine.map((b) => b.y - b.height / 2)) - HEAD, bottom: Math.max(...mine.map((b) => b.y + b.height / 2)) + PAD }
  })
  return rects.every((frame, i) => {
    const strangers = layout.boxes.filter((b) => !flow.groups[i]!.members.includes(b.name))
    const held = strangers.some((b) => !b.jump && overlaps(frame, { left: b.x - b.width / 2, right: b.x + b.width / 2, top: b.y - b.height / 2, bottom: b.y + b.height / 2 }))
    return !held && !rects.slice(i + 1).some((other) => overlaps(frame, other))
  })
}

/**
 * Two boxes that point at each other ("request" one way, "response" the other) are drawn as
 * one line with a head at each end and both words in its label. Two lines between the same
 * pair of boxes ran side by side and tangled with whatever else left either box.
 */
export function mergePairs(flow: Flow): Flow {
  const rank = new Map(flow.rows.flatMap((row, r) => row.map((n) => [n, r] as const)))
  const taken = new Set<number>()
  const links: FlowLink[] = []
  flow.links.forEach((link, i) => {
    if (taken.has(i)) return
    // Only two steps that trade requests: a decision's "no" back to the step before it is a loop,
    // and one line with a word and one without is a step and its way back, not a conversation.
    const talk = (m: FlowLink) => flow.shapes.get(m.from) !== 'decision' && flow.shapes.get(m.to) !== 'decision'
    const j = flow.links.findIndex((m, k) => k > i && !taken.has(k) && m.from === link.to && m.to === link.from && talk(m) && !m.label === !link.label)
    if (j < 0) return void links.push(link)
    taken.add(j)
    // The one that goes down the rows leads; the other is the way back.
    const [first, second] = rank.get(link.to)! >= rank.get(link.from)! ? [link, flow.links[j]!] : [flow.links[j]!, link]
    const words = [...new Set([first.label, second.label].filter((w): w is string => !!w))].join(' / ').slice(0, FLOW_LIMITS.label)
    links.push({ from: first.from, to: first.to, both: true, ...(words ? { label: words } : {}) })
  })
  return links.length === flow.links.length ? flow : { ...flow, links }
}

/**
 * The diagram at `width`: in the direction asked for, else the other one, else as a list.
 * A diagram with no links has nothing to list, so it is drawn and scrolls.
 */
export function layoutFlow(written: Flow, width: number, pins: Pins = {}, columns = true, free = false): FlowLayout {
  if (!free && freeAllowed) return withoutFree(() => layoutFlow(written, width, pins, columns))
  const whole = layoutOne(written, width, pins)
  // A free placement competes with the layered chart folded into columns: whichever comes out shorter.
  const isFree = freeLayouts.has(whole)
  const layered = isFree ? withoutFree(() => layoutOne(written, width, pins)) : whole
  const folded = columns ? withoutFree(() => inColumns(mergePairs(written), layered, width, pins)) : null
  const down = !folded ? whole : isFree && whole.height <= folded.height ? whole : folded
  // A chart asked to run left to right that had to turn downwards is cut into bands instead,
  // unless that would be much taller than the chart drawn downwards.
  const banded = columns && written.direction === 'right' && layered.direction === 'down' && !layered.list ? withoutFree(() => inBands(mergePairs(written), width, pins)) : null
  return banded && banded.height <= down.height * BAND_TOLERANCE ? banded : down
}

let freeAllowed = true
/** `make`, with the layout that places boxes freely turned off. */
function withoutFree<T>(make: () => T): T {
  const before = freeAllowed
  freeAllowed = false
  try {
    return make()
  } finally {
    freeAllowed = before
  }
}

/** A chart taller than this is cut into columns, if the card has the width. */
const COLUMN_MIN_HEIGHT = 520
const COLUMN_GAP = 16
const COLUMN_MIN_WIDTH = 220
/** Columns are used only if they make the chart this much shorter, or a further column this much shorter again. */
const COLUMN_GAIN = 0.72
const COLUMN_STEP = 0.9
/** How many cuts are tried for a number of columns before it is given up. */
const CUT_TRIES = 12

/** A drawn line moved right by `dx` and down by `dy`. */
function shiftPathBy(path: string, dx: number, dy: number): string {
  const r = (v: number) => Math.round(v * 10) / 10
  return path.replace(/([MHVLA])([^MHVLA]*)/g, (_, cmd: string, args: string) => {
    const n = args.trim().split(/[ ,]+/).filter(Boolean).map(Number)
    if (cmd === 'V') return `V${n.map((y) => r(y + dy)).join(' ')}`
    if (cmd === 'H') return `H${n.map((x) => r(x + dx)).join(' ')}`
    if (cmd === 'A') return `A${n.map((v, i) => (i === 5 ? r(v + dx) : i === 6 ? r(v + dy) : v)).join(' ')}`
    return `${cmd}${n.map((v, i) => r(v + (i % 2 ? dy : dx))).join(' ')}`
  })
}

/**
 * The part of a chart that holds `mine`, as a flow of its own. A line leaving for another part ends at
 * a marker, named "→ box" (on to a later part) or "↻ box" (back to an earlier one); `columnOf` says
 * which part a box is in.
 */
function subFlow(flow: Flow, mine: Set<string>, columnOf: (name: string) => number, col: number, direction: Axis) {
  const marker = new Set<string>()
  const links = flow.links.flatMap((l): FlowLink[] => {
    if (mine.has(l.from) && mine.has(l.to)) return [l]
    if (!mine.has(l.from)) return []
    const name = `${columnOf(l.to) > col ? '→' : '↻'} ${l.to}`
    marker.add(name)
    return [{ from: l.from, to: name, ...(l.label ? { label: l.label } : {}) }]
  })
  // A marker stands in the lane of the box its line leaves, not in a lane of its own, which would
  // take a whole extra column of width for one small box.
  const homeOf = (name: string) => flow.groups.findIndex((g) => links.some((l) => l.to === name && g.members.includes(l.from)))
  const members = new Map(flow.groups.map((g, i) => [i, [...g.members.filter((m) => mine.has(m)), ...[...marker].filter((m) => homeOf(m) === i)] as string[]] as const))
  const keep = [...members].filter(([, m]) => m.length)
  const shapes = new Map([...flow.shapes].filter(([n]) => mine.has(n)))
  const sub = rankFlow(new Set([...mine, ...marker]), links, direction, shapes, keep.map(([i, m]) => ({ title: flow.groups[i]!.title, members: m })))
  return { sub, marker, keep }
}

/** A drawn part of a chart moved by (`dx`, `dy`), its markers turned into the small boxes that say where a line carries on. */
function moved(part: FlowLayout, markers: Set<string>, dx: number, dy: number) {
  const isMarker = (n: string) => markers.has(n)
  return {
    boxes: part.boxes.map((b): PlacedBox => {
      const at = { ...b, x: b.x + dx, y: b.y + dy }
      if (!isMarker(b.name)) return at
      const room = Math.floor((b.width - 12) / NAME_CHAR)
      const text = b.name.length > room ? `${b.name.slice(0, room - 1)}…` : b.name
      return { ...at, shape: 'jump', jump: b.name.slice(2), lines: [text], cut: b.name.length > room, height: BOX }
    }),
    edges: part.edges.map((e): PlacedEdge => ({
      ...e,
      ...(isMarker(e.to) ? { to: e.to.slice(2), into: e.to } : {}),
      path: shiftPathBy(e.path, dx, dy),
      head: shiftPathBy(e.head, dx, dy),
      ...(e.tail ? { tail: shiftPathBy(e.tail, dx, dy) } : {}),
      points: e.points.map(([x, y]): [number, number] => [x + dx, y + dy]),
      ...(e.label ? { label: { ...e.label, x: e.label.x + dx, y: e.label.y + dy } } : {}),
    })),
    frames: part.frames.map((f) => ({ ...f, x: f.x + dx, y: f.y + dy })),
  }
}

/**
 * A tall chart cut into columns side by side, where that makes it much shorter. The steps are
 * cut by rank and each column is drawn as a chart of its own; a line that crosses to another
 * column ends at a marker naming where it carries on. Null where it isn't worth it.
 */
function inColumns(flow: Flow, whole: FlowLayout, width: number, pins: Pins): FlowLayout | null {
  if (whole.list || whole.direction !== 'down' || whole.legend.length || whole.height < COLUMN_MIN_HEIGHT) return null
  const real = whole.boxes.filter((b) => !b.jump)
  const rankOf = new Map(real.map((b) => [b.name, b.rank]))
  const ranks = Math.max(...real.map((b) => b.rank)) + 1
  /** Where each rank starts down the page. */
  const top = Array.from({ length: ranks }, (_, r) => Math.min(...real.filter((b) => b.rank === r).map((b) => b.y - b.height / 2)))
  const names = flow.rows.flat()
  if (names.some((n) => !rankOf.has(n))) return null

  let best: FlowLayout | null = null
  for (const k of width >= 1000 ? [2, 3, 4] : [2, 3]) {
    const room = Math.floor((width - (k - 1) * COLUMN_GAP) / k)
    if (room < COLUMN_MIN_WIDTH) break
    // The cut ranks: near an even split of the height, where the fewest lines cross.
    const ideal = Array.from({ length: k - 1 }, (_, i) => {
      const at = (whole.height * (i + 1)) / k
      return Math.max(1, top.findIndex((t) => t >= at) < 0 ? ranks - 1 : top.findIndex((t) => t >= at))
    })
    const choices = ideal.reduce<number[][]>((all, cut) => all.flatMap((c) => [-3, -2, -1, 0, 1, 2, 3].map((d) => [...c, cut + d])), [[]])
    const scored = choices
      .filter((cuts) => cuts.every((c, i) => c >= 1 && c < ranks && (!i || c > cuts[i - 1]!)))
      .map((cuts) => {
        const column = (name: string) => cuts.filter((c) => rankOf.get(name)! >= c).length
        const crossing = flow.links.filter((l) => column(l.from) !== column(l.to)).length
        const sizes = [0, ...cuts, ranks].slice(1).map((c, i) => c - [0, ...cuts][i]!)
        // Each group in a column takes a lane of its own across it, which is what makes one wide.
        const lanes = Math.max(...Array.from({ length: k }, (_, col) => flow.groups.filter((g) => g.members.some((m) => column(m) === col)).length))
        return { cuts, lanes, crossing, spread: Math.max(...sizes) - Math.min(...sizes) }
      })
      .sort((a, b) => a.lanes - b.lanes || a.crossing - b.crossing || a.spread - b.spread)
    // The best cut may need more width than the card has (three lanes in one column, say), so the
    // next ones are tried, in the same order, until one draws without cutting a name and fits.
    for (const chosen of scored.slice(0, CUT_TRIES)) {
      const columnOf = (name: string) => chosen.cuts.filter((c) => rankOf.get(name)! >= c).length

      const parts: FlowLayout[] = []
      const markers: Set<string>[] = []
      let used = 0
      for (let col = 0; col < k; col++) {
        const mine = new Set(names.filter((n) => columnOf(n) === col))
        if (!mine.size) break
        const { sub, marker, keep } = subFlow(flow, mine, columnOf, col, 'down')
        // A column that doesn't fit its share asks for more, as long as the rest keep their minimum.
        const most = width - used - (k - 1 - col) * (COLUMN_GAP + COLUMN_MIN_WIDTH)
        const again = (at: number) => layoutOne({ ...sub, ...(flow.icons ? { icons: flow.icons } : {}) }, at, pins)
        const first = Math.min(room, most)
        let drawn = again(first)
        const squeezed = (d: FlowLayout) => d.list || d.boxes.some((b) => b.cut && !b.jump)
        for (let more = first + 50; squeezed(drawn) && more <= most; more += 50) drawn = again(more)
        if (drawn.list || drawn.legend.length) break
        // Boxes squeezed until a name is cut off are not a neater chart, only a shorter one.
        if (drawn.boxes.some((b) => b.cut && !b.jump)) break
        used += drawn.width + COLUMN_GAP
        // Frames keep their place among the whole chart's groups, which is what colours them.
        drawn.frames = drawn.frames.map((f) => ({ ...f, group: keep[f.group]![0] }))
        parts.push(drawn)
        markers.push(marker)
      }
      if (parts.length !== k) continue

      // Side by side, each as wide as it came out.
      let left = 0
      const placed = parts.map((part, col) => {
        const dx = left
        left += part.width + COLUMN_GAP
        return moved(part, markers[col]!, dx, 0)
      })
      const result: FlowLayout = {
        width: left - COLUMN_GAP,
        height: Math.max(...parts.map((p) => p.height)),
        direction: 'down',
        list: false,
        boxes: placed.flatMap((p) => p.boxes),
        edges: placed.flatMap((p) => p.edges),
        frames: placed.flatMap((p) => p.frames),
        legend: [],
      }
      if (result.width > width + 0.5) continue
      const gain = result.height / (best?.height ?? whole.height)
      if (gain <= (best ? COLUMN_STEP : COLUMN_GAIN)) best = result
      // The first cut (fewest lanes, fewest crossing lines) that draws cleanly and fits is the one.
      break
    }
  }
  return best
}

/** A chart cut into rows of a left-to-right chart each, stacked, where one row can't hold it all. */
const BAND_GAP = 30
const BAND_TRIES = 12
/** Bands are used for a chart that was asked to go left to right if they are at most this much taller than it going down. */
const BAND_TOLERANCE = 1.15

/**
 * A chart that was asked to run left to right, but is too long for the card's width, cut by rank
 * into bands: each is a left-to-right chart of its own, one under the other, and a line that
 * crosses to another band ends at a marker naming where it carries on. Null if no cut draws.
 */
function inBands(flow: Flow, width: number, pins: Pins): FlowLayout | null {
  const names = flow.rows.flat()
  const ranks = flow.rows.length
  if (ranks < 4) return null
  const rankOf = new Map(flow.rows.flatMap((row, r) => row.map((n): [string, number] => [n, r])))
  for (const bands of [2, 3, 4]) {
    if (ranks < bands * 2) break
    const ideal = Array.from({ length: bands - 1 }, (_, i) => Math.round((ranks * (i + 1)) / bands))
    const choices = ideal.reduce<number[][]>((all, cut) => all.flatMap((c) => [0, -1, 1, -2, 2].map((d) => [...c, cut + d])), [[]])
    const scored = choices
      .filter((cuts) => cuts.every((c, i) => c >= 2 && c <= ranks - 2 && (!i || c - cuts[i - 1]! >= 2)))
      .map((cuts) => {
        const bandOf = (name: string) => cuts.filter((c) => rankOf.get(name)! >= c).length
        const sizes = [0, ...cuts, ranks].slice(1).map((c, i) => c - [0, ...cuts][i]!)
        return { cuts, crossing: flow.links.filter((l) => bandOf(l.from) !== bandOf(l.to)).length, spread: Math.max(...sizes) - Math.min(...sizes) }
      })
      .sort((a, b) => a.crossing - b.crossing || a.spread - b.spread)
    for (const { cuts } of scored.slice(0, BAND_TRIES)) {
      const bandOf = (name: string) => cuts.filter((c) => rankOf.get(name)! >= c).length
      const drawn: { part: FlowLayout; marker: Set<string> }[] = []
      for (let band = 0; band <= cuts.length; band++) {
        const mine = new Set(names.filter((n) => bandOf(n) === band))
        const { sub, marker, keep } = subFlow(flow, mine, bandOf, band, 'right')
        const part = layoutOne({ ...sub, ...(flow.icons ? { icons: flow.icons } : {}) }, width, pins)
        if (part.list || part.direction !== 'right' || part.legend.length || part.width > width + 0.5) break
        if (part.boxes.some((b) => b.cut && !b.jump)) break
        part.frames = part.frames.map((f) => ({ ...f, group: keep[f.group]![0] }))
        drawn.push({ part, marker })
      }
      if (drawn.length !== cuts.length + 1) continue
      let top = 0
      const placed = drawn.map(({ part, marker }) => {
        const at = top
        top += part.height + BAND_GAP
        return moved(part, marker, 0, at)
      })
      return {
        width: Math.max(...drawn.map((d) => d.part.width)),
        height: top - BAND_GAP,
        direction: 'right',
        list: false,
        boxes: placed.flatMap((p) => p.boxes),
        edges: placed.flatMap((p) => p.edges),
        frames: placed.flatMap((p) => p.frames),
        legend: [],
      }
    }
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// Free placement. The layered layout above keeps every box in a rank (a row) and every group in a lane
// (a column), which leaves whole corners empty. Here the boxes are put into the cells of a grid wherever
// they make the chart smallest and the lines shortest, and each line is then routed round what is there.

const FREE_EDGE = 28
const FREE_HGAP = 56
const FREE_VGAP = 46
const FREE_TURN = 40
const FREE_CROSS = 50
const FREE_ALONG = 1e5

/** Charts drawn by the free layout, so that the column cutting leaves them alone. */
const freeLayouts = new WeakSet<FlowLayout>()

/** Random numbers that come out the same every time, so a chart doesn't change between draws. */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Cells = Map<string, [number, number]>

/** A group's boxes (by number) split into runs: boxes in cells that touch, side by side or at a corner, are one run. */
function runsOf(members: number[], col: number[], row: number[]): number[][] {
  const left = new Set(members)
  const runs: number[][] = []
  while (left.size) {
    const first = left.values().next().value as number
    left.delete(first)
    const run = [first]
    for (let k = 0; k < run.length; k++) {
      for (const m of [...left]) {
        if (Math.abs(col[m]! - col[run[k]!]!) <= 1 && Math.abs(row[m]! - row[run[k]!]!) <= 1) {
          left.delete(m)
          run.push(m)
        }
      }
    }
    runs.push(run)
  }
  return runs
}

/** The cells a run of boxes spans. */
function cellRect(run: number[], col: number[], row: number[]) {
  return { c0: Math.min(...run.map((i) => col[i]!)), c1: Math.max(...run.map((i) => col[i]!)), r0: Math.min(...run.map((i) => row[i]!)), r1: Math.max(...run.map((i) => row[i]!)) }
}

/**
 * A cell in a grid `columns` wide for each box: where the chart comes out shortest, with lines going
 * down and short and straight where they can, and every group a block of its own with no stranger in it.
 */
export function placeCells(flow: Flow, columns: number): Cells[] {
  const names = flow.rows.flat()
  const n = names.length
  const index = new Map(names.map((name, i) => [name, i]))
  const rank = flow.rows.flatMap((row, r) => row.map((name) => [name, r] as const))
  const rankOf = new Map(rank)
  const links = flow.links.map((l) => ({ a: index.get(l.from)!, b: index.get(l.to)!, back: rankOf.get(l.to)! < rankOf.get(l.from)! }))
  const groupOf = names.map((name) => flow.groups.findIndex((g) => g.members.includes(name)))
  const members = flow.groups.map((g) => g.members.map((m) => index.get(m)!).filter((i) => i !== undefined))
  const rows = Math.min(n, flow.rows.length + 2)
  const col: number[] = []
  const row: number[] = []

  const cost = () => {
    let total = 0
    let low = 0
    const taken = new Set<number>()
    for (let i = 0; i < n; i++) {
      low = Math.max(low, row[i]!)
      taken.add(row[i]! * columns + col[i]!)
    }
    total += 110 * (low + 1)
    const lines: { a: number; b: number; v: [number, number, number]; h: [number, number, number] }[] = []
    for (const { a, b, back } of links) {
      const dr = row[b]! - row[a]!
      const dc = col[b]! - col[a]!
      const across = Math.abs(dc)
      if (!back) {
        if (dr < 0) total += 150 + -dr * 25 + across * 1.5
        else if (dr === 0) total += dc === 1 ? 5 : dc > 1 ? 9 + across * 3 : 30 + across * 3
        else {
          total += 2.5 * (dr - 1) + 1.5 * across + (across ? 5 : 0)
          // A straight drop past another box is a detour.
          if (!across && dr > 1) for (let r = row[a]! + 1; r < row[b]!; r++) if (taken.has(r * columns + col[a]!)) total += 12
        }
      } else if (dr >= 0) total += 28 + dr * 10 + across * 1.5
      else total += 1.2 * (-dr - 1) + 1.2 * across + 4
      // The line as an L: down (or up) its own column to the other's row, then across.
      lines.push({ a, b, v: [col[a]!, Math.min(row[a]!, row[b]!), Math.max(row[a]!, row[b]!)], h: [row[b]!, Math.min(col[a]!, col[b]!), Math.max(col[a]!, col[b]!)] })
    }
    for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j < lines.length; j++) {
        const [p, q] = [lines[i]!, lines[j]!]
        if (p.a === q.a || p.b === q.b || p.a === q.b || p.b === q.a) continue
        const cut = (v: (typeof p)['v'], h: (typeof p)['h']) => v[0] > h[1] && v[0] < h[2] && h[0] > v[1] && h[0] < v[2]
        if (cut(p.v, q.h)) total += 6
        if (cut(q.v, p.h)) total += 6
      }
    }
    // A group is a block of cells, which no other box is inside and no other group overlaps.
    // A group's boxes that touch (a cell apart at most) share a frame; apart, each run has one of its own.
    const rects = members.flatMap((m, g) => runsOf(m, col, row).map((run) => ({ g, run, ...cellRect(run, col, row) })))
    rects.forEach((r, k) => {
      for (let i = 0; i < n; i++) if (groupOf[i] !== r.g && col[i]! >= r.c0 && col[i]! <= r.c1 && row[i]! >= r.r0 && row[i]! <= r.r1) total += 400
      total += 1.5 * ((r.c1 - r.c0 + 1) * (r.r1 - r.r0 + 1) - r.run.length) + 4
      rects.slice(k + 1).forEach((o) => {
        const w = Math.min(r.c1, o.c1) - Math.max(r.c0, o.c0) + 1
        const h = Math.min(r.r1, o.r1) - Math.max(r.r0, o.r0) + 1
        if (w > 0 && h > 0) total += 400 * w * h
      })
    })
    return total
  }

  // Start from the ranks: one row for each, its boxes spread across.
  const free = new Set<number>()
  flow.rows.forEach((names2, r) => {
    names2.forEach((name, k) => {
      let c = names2.length > 1 ? Math.round((k * (columns - 1)) / (names2.length - 1)) : Math.floor((columns - 1) / 2)
      let rr = r
      while (free.has(rr * columns + c)) {
        c = (c + 1) % columns
        if (!c) rr++
      }
      free.add(rr * columns + c)
      col[index.get(name)!] = c
      row[index.get(name)!] = Math.min(rr, rows - 1)
    })
  })
  if (new Set(col.map((c, i) => row[i]! * columns + c)).size !== n) return []

  const start = { col: [...col], row: [...row] }
  const found: { col: number[]; row: number[]; cost: number }[] = []
  for (const seed of [1, 2, 3, 4]) {
    // Each search starts over from the ranks, so the answers differ and can be told apart by how the lines then route.
    // The first two start over from the ranks; the others keep working on the best of those.
    const from = seed <= 2 || !found.length ? start : found.reduce((a, b) => (b.cost < a.cost ? b : a))
    let best = { col: [...from.col], row: [...from.row], cost: Infinity }
    const random = seeded(seed * 7919 + n * 31 + columns)
    col.splice(0, n, ...from.col)
    row.splice(0, n, ...from.row)
    let now = cost()
    best.cost = now
    const steps = 9000
    for (let step = 0; step < steps; step++) {
      const heat = 60 * Math.pow(0.05 / 60, step / steps)
      const i = Math.floor(random() * n)
      const [c, r] = [Math.floor(random() * columns), Math.floor(random() * rows)]
      let other = -1
      for (let k = 0; k < n; k++) if (col[k] === c && row[k] === r) other = k
      const [oc, or] = [col[i]!, row[i]!]
      col[i] = c
      row[i] = r
      if (other >= 0) {
        col[other] = oc
        row[other] = or
      }
      const next = cost()
      if (next <= now || random() < Math.exp((now - next) / heat)) {
        now = next
        if (now < best.cost) best = { col: [...col], row: [...row], cost: now }
      } else {
        col[i] = oc
        row[i] = or
        if (other >= 0) {
          col[other] = c
          row[other] = r
        }
      }
    }
    found.push(best)
  }
  // No empty rows or columns; the same arrangement found twice counts once.
  const seen = new Set<string>()
  return found
    .sort((a, b) => a.cost - b.cost)
    .flatMap((best) => {
      const usedRows = [...new Set(best.row)].sort((a, b) => a - b)
      const usedCols = [...new Set(best.col)].sort((a, b) => a - b)
      const out: Cells = new Map()
      names.forEach((name, i) => out.set(name, [usedCols.indexOf(best.col[i]!), usedRows.indexOf(best.row[i]!)]))
      const id = JSON.stringify([...out])
      if (seen.has(id)) return []
      seen.add(id)
      return [out]
    })
}

interface FreePort {
  side: 0 | 1 | 2 | 3
  off: number
  /** On the outline of the box. */
  x: number
  y: number
  /** The first point of the routing grid out from it. */
  node: number
  stub: number
}

/** Whether the stretch crosses the inside of any of the rectangles. */
function blockedBy(rects: Rect[], x0: number, y0: number, x1: number, y1: number) {
  return rects.some((r) => cuts(x0, y0, x1, y1, r))
}

/** The chart drawn with the boxes in `cells`, `W` wide, in a card `width` wide; null where a line can't be routed. */
export function buildFree(flow: Flow, cells: Cells, W: number, width: number, tries = 0): FlowLayout | null {
  const names = flow.rows.flat()
  const shapeOf = (name: string): FlowShape => flow.shapes.get(name) ?? 'box'
  const roomFor = (name: string) => Math.floor((shapeOf(name) === 'decision' ? W * 0.66 : W - 8) / NAME_CHAR) - (flow.icons?.has(name) ? 3 : 0)
  const size = new Map(
    names.map((name) => {
      const wrapped = wrapName(name, roomFor(name))
      return [name, { ...wrapped, h: shapeOf(name) === 'decision' || wrapped.lines.length > 1 ? TALL : BOX }] as const
    }),
  )
  if (names.some((n) => size.get(n)!.cut)) return null
  const U = Math.max(...[...cells.values()].map(([c]) => c)) + 1
  const R = Math.max(...[...cells.values()].map(([, r]) => r)) + 1
  const hgap0 = FREE_HGAP + 8 * tries
  const vgap = FREE_VGAP + 10 * tries
  if (2 * FREE_EDGE + U * W + (U - 1) * hgap0 > width + 0.5) return null
  const hgap = U > 1 ? Math.min(hgap0 + 60, (width - 2 * FREE_EDGE - U * W) / (U - 1)) : 0
  const lead = (width - (2 * FREE_EDGE + U * W + (U - 1) * hgap)) / 2
  const colX = Array.from({ length: U }, (_, c) => lead + FREE_EDGE + W / 2 + c * (W + hgap))

  // One frame for each run of a group's boxes that touch.
  const cellOf = names.map((name) => cells.get(name)!)
  const colOf = cellOf.map(([c]) => c)
  const rowOf = cellOf.map(([, r]) => r)
  const blocks = flow.groups.flatMap((group, at2) => runsOf(group.members.map((m) => names.indexOf(m)), colOf, rowOf).map((run) => ({ group: at2, title: group.title, run })))
  const starts = (r: number) => blocks.some((u) => Math.min(...u.run.map((i) => rowOf[i]!)) === r)
  const ends = (r: number) => blocks.some((u) => Math.max(...u.run.map((i) => rowOf[i]!)) === r)
  const rowH = Array.from({ length: R }, (_, r) => Math.max(BOX, ...names.filter((n) => cells.get(n)![1] === r).map((n) => size.get(n)!.h)))
  const rowTop: number[] = []
  let at = starts(0) ? HEAD + 4 : 6
  for (let r = 0; r < R; r++) {
    if (r) at += vgap + (starts(r) ? HEAD + PAD : 0) + (ends(r - 1) ? PAD : 0)
    rowTop.push(at)
    at += rowH[r]!
  }
  const height = at + 6 + (ends(R - 1) ? PAD : 0)
  const rowC = rowTop.map((t, r) => t + rowH[r]! / 2)

  const boxes: PlacedBox[] = names.map((name) => {
    const [c, r] = cells.get(name)!
    const s = size.get(name)!
    return { name, shape: shapeOf(name), x: colX[c]!, y: rowC[r]!, width: W, height: s.h, rank: r, lines: s.lines, cut: s.cut }
  })
  const box = new Map(boxes.map((b) => [b.name, b]))
  const rectOf = (b: PlacedBox): Rect => ({ left: b.x - b.width / 2, right: b.x + b.width / 2, top: b.y - b.height / 2, bottom: b.y + b.height / 2 })

  const frames = blocks.map(({ group, title, run }) => {
    const mine = run.map((i) => box.get(names[i]!)!)
    const x = Math.min(...mine.map((b) => b.x - b.width / 2)) - PAD
    const y = Math.min(...mine.map((b) => b.y - b.height / 2)) - HEAD
    return { group, title, members: run.map((i) => names[i]!), x, y, width: Math.max(...mine.map((b) => b.x + b.width / 2)) + PAD - x, height: Math.max(...mine.map((b) => b.y + b.height / 2)) + PAD - y }
  })
  for (const [i, f] of frames.entries()) {
    const frame: Rect = { left: f.x, right: f.x + f.width, top: f.y, bottom: f.y + f.height }
    if (boxes.some((b) => !f.members.includes(b.name) && overlaps(frame, rectOf(b)))) return null
    if (frames.slice(i + 1).some((o) => overlaps(frame, { left: o.x, right: o.x + o.width, top: o.y, bottom: o.y + o.height }))) return null
  }

  // The routing grid: lines through the middle of each box (and beside it, for lines that share a side),
  // through each row, and several side by side in every channel between boxes.
  const obstacles: Rect[] = [
    ...boxes.map(rectOf),
    ...frames.map((f) => ({ left: f.x + 1, right: f.x + Math.min(f.width, f.title.length * CHAR + 12) + 3, top: f.y + 1, bottom: f.y + 18 })),
  ]
  const round = (v: number) => Math.round(v * 10) / 10
  const lanes = (low: number, high: number) => {
    const mid = (low + high) / 2
    const out = [mid]
    for (let k = 1; mid - k * LANE >= low + 12 - 0.01; k++) out.push(mid - k * LANE, mid + k * LANE)
    return out
  }
  const xSet = new Set<number>()
  colX.forEach((cx) => [0, -14, 14, -28, 28].filter((o) => Math.abs(o) <= W / 2 - 14).forEach((o) => xSet.add(round(cx + o))))
  for (let c = -1; c < U; c++) {
    const low = c < 0 ? 0 : colX[c]! + W / 2
    const high = c + 1 >= U ? width : colX[c + 1]! - W / 2
    lanes(low, high).forEach((x) => xSet.add(round(x)))
  }
  const ySet = new Set<number>()
  rowC.forEach((cy) => [0, -10, 10].forEach((o) => ySet.add(round(cy + o))))
  for (let r = 0; r <= R; r++) {
    const low = r ? rowTop[r - 1]! + rowH[r - 1]! : 0
    const high = r < R ? rowTop[r]! : height
    // Below a frame and above the next the lines keep clear of the frame's edge and title.
    lanes(low + (r && ends(r - 1) ? PAD : 0), high - (r < R && starts(r) ? HEAD + PAD : 0)).forEach((y) => ySet.add(round(y)))
  }
  const xs = [...xSet].sort((a, b) => a - b)
  const ys = [...ySet].sort((a, b) => a - b)
  const NY = ys.length
  const node = (ix: number, iy: number) => ix * NY + iy
  const free = xs.flatMap((x) => ys.map((y) => !obstacles.some((o) => x > o.left && x < o.right && y > o.top && y < o.bottom)))
  const next = new Int32Array(xs.length * NY * 4).fill(-1)
  for (let ix = 0; ix < xs.length; ix++) {
    for (let iy = 0; iy < NY; iy++) {
      const a = node(ix, iy)
      if (!free[a]) continue
      if (ix + 1 < xs.length && free[node(ix + 1, iy)] && !blockedBy(obstacles, xs[ix]!, ys[iy]!, xs[ix + 1]!, ys[iy]!)) {
        next[a * 4] = node(ix + 1, iy)
        next[node(ix + 1, iy) * 4 + 2] = a
      }
      if (iy + 1 < NY && free[node(ix, iy + 1)] && !blockedBy(obstacles, xs[ix]!, ys[iy]!, xs[ix]!, ys[iy + 1]!)) {
        next[a * 4 + 1] = node(ix, iy + 1)
        next[node(ix, iy + 1) * 4 + 3] = a
      }
    }
  }
  const px = (nd: number) => xs[Math.floor(nd / NY)]!
  const py = (nd: number) => ys[nd % NY]!

  /** Where a box can be left or entered: side 0 right, 1 bottom, 2 left, 3 top. */
  const portsOf = (b: PlacedBox): FreePort[] => {
    const decision = b.shape === 'decision'
    const [left, right, top, bottom] = [b.x - b.width / 2, b.x + b.width / 2, b.y - b.height / 2, b.y + b.height / 2]
    const out: FreePort[] = []
    const gridAt = (x: number, y: number, dx: number, dy: number) => {
      const ix = xs.findIndex((v) => Math.abs(v - x) < 0.06)
      const iy = ys.findIndex((v) => Math.abs(v - y) < 0.06)
      // The box's edge isn't a grid line: look outward from it for the first line that is clear.
      if (dx) {
        if (iy < 0) return null
        for (let k = dx > 0 ? 0 : xs.length - 1; k >= 0 && k < xs.length; k += dx) {
          if ((xs[k]! - x) * dx >= 12 && free[node(k, iy)]) return { node: node(k, iy), stub: Math.abs(xs[k]! - x) }
        }
      } else {
        if (ix < 0) return null
        for (let k = dy > 0 ? 0 : NY - 1; k >= 0 && k < NY; k += dy) {
          if ((ys[k]! - y) * dy >= 12 && free[node(ix, k)]) return { node: node(ix, k), stub: Math.abs(ys[k]! - y) }
        }
      }
      return null
    }
    for (const off of decision ? [0] : [0, -14, 14, -28, 28]) {
      if (Math.abs(off) > W / 2 - 14) continue
      const x = round(b.x + off)
      const down = gridAt(x, bottom, 0, 1)
      if (down) out.push({ side: 1, off, x, y: bottom, ...down })
      const up = gridAt(x, top, 0, -1)
      if (up) out.push({ side: 3, off, x, y: top, ...up })
    }
    for (const off of decision ? [0] : [0, -10, 10]) {
      const y = round(b.y + off)
      const east = gridAt(right, y, 1, 0)
      if (east) out.push({ side: 0, off, x: right, y, ...east })
      const west = gridAt(left, y, -1, 0)
      if (west) out.push({ side: 2, off, x: left, y, ...west })
    }
    return out
  }
  const ports = new Map(boxes.map((b) => [b.name, portsOf(b)]))

  const rankOf = new Map(flow.rows.flatMap((row, r) => row.map((n) => [n, r] as const)))
  const links = flow.links
  const back = links.map((l) => rankOf.get(l.to)! < rankOf.get(l.from)!)
  const related = (a: number, b: number) => links[a]!.from === links[b]!.from || links[a]!.to === links[b]!.to
  const frameIds = frames.map((f) => f.members)
  const frameRect = frames.map((f): Rect => ({ left: f.x, right: f.x + f.width, top: f.y, bottom: f.y + f.height }))

  // What each line may leave and enter by, and what it costs to use that side.
  const exitCost = (edge: number, side: number): number | null => {
    const decision = shapeOf(links[edge]!.from) === 'decision'
    if (back[edge]) return decision ? (side === 0 || side === 2 ? 0 : null) : side === 0 || side === 2 ? 0 : side === 3 ? 120 : null
    if (decision) return side === 3 ? null : 0
    return side === 1 ? 0 : side === 3 ? 300 : links[edge]!.both ? 0 : 6
  }
  const entryCost = (edge: number, side: number): number | null => {
    const decision = shapeOf(links[edge]!.to) === 'decision'
    // A loop comes in by a side, level with the middle of the box.
    if (back[edge]) return side === 0 || side === 2 ? 0 : null
    if (decision) return side === 3 ? 0 : side === 0 || side === 2 ? 3 : null
    if (links[edge]!.both) return side === 3 ? 0 : null
    return side === 3 ? 0 : side === 1 ? 300 : 4
  }

  // Occupancy, so lines keep to tracks of their own and are charged for crossing.
  const segUse = new Map<number, Set<number>>()
  const nodeUse = new Map<number, { edge: number; kind: 'h' | 'v' | 'turn' }[]>()
  const route: number[][] = links.map(() => [])
  const portUse = new Map<string, { edge: number; role: 'out' | 'in' }[]>()
  const picked: { start?: FreePort; end?: FreePort }[] = links.map(() => ({}))
  const key = (a: number, b: number) => (a < b ? a * 1e6 + b : b * 1e6 + a)
  const portKey = (name: string, p: FreePort) => `${name}:${p.side}:${p.off}`
  const forget = (edge: number) => {
    const path = route[edge]!
    for (let i = 1; i < path.length; i++) segUse.get(key(path[i - 1]!, path[i]!))?.delete(edge)
    for (const n of path) {
      const list = nodeUse.get(n)
      if (list) nodeUse.set(n, list.filter((e) => e.edge !== edge))
    }
    const { start, end } = picked[edge]!
    if (start) portUse.set(portKey(links[edge]!.from, start), (portUse.get(portKey(links[edge]!.from, start)) ?? []).filter((e) => e.edge !== edge))
    if (end) portUse.set(portKey(links[edge]!.to, end), (portUse.get(portKey(links[edge]!.to, end)) ?? []).filter((e) => e.edge !== edge))
    route[edge] = []
    picked[edge] = {}
  }
  const remember = (edge: number) => {
    const path = route[edge]!
    path.forEach((n, i) => {
      if (i) {
        const k = key(path[i - 1]!, n)
        segUse.set(k, (segUse.get(k) ?? new Set()).add(edge))
      }
      const [before, after] = [path[i - 1], path[i + 1]]
      const horizontal = before !== undefined && after !== undefined && py(before) === py(after) ? 'h' : before !== undefined && after !== undefined && px(before) === px(after) ? 'v' : 'turn'
      nodeUse.set(n, [...(nodeUse.get(n) ?? []), { edge, kind: horizontal }])
    })
    const { start, end } = picked[edge]!
    if (start) portUse.set(portKey(links[edge]!.from, start), [...(portUse.get(portKey(links[edge]!.from, start)) ?? []), { edge, role: 'out' }])
    if (end) portUse.set(portKey(links[edge]!.to, end), [...(portUse.get(portKey(links[edge]!.to, end)) ?? []), { edge, role: 'in' }])
  }

  const find = (edge: number): boolean => {
    const link = links[edge]!
    const [from, to] = [box.get(link.from)!, box.get(link.to)!]
    const starts2 = (ports.get(link.from) ?? []).flatMap((p) => {
      const c = exitCost(edge, p.side)
      // A loop leaves by the side level with the middle of the box.
      if (c === null || (back[edge] && p.off !== 0 && (p.side === 0 || p.side === 2))) return []
      const taken = portUse.get(portKey(link.from, p)) ?? []
      // A point lines leave by may be shared by lines that leave the same box, but not with a line that arrives there.
      if (taken.some((e) => e.role === 'in' || link.both || links[e.edge]!.both || shapeOf(link.from) === 'decision')) return []
      return [{ p, g: p.stub + c + Math.abs(p.off) * 0.15 }]
    })
    const goals = new Map<number, { p: FreePort; extra: number }>()
    for (const p of ports.get(link.to) ?? []) {
      const c = entryCost(edge, p.side)
      if (c === null || (back[edge] && p.off !== 0 && (p.side === 0 || p.side === 2))) continue
      const taken = portUse.get(portKey(link.to, p)) ?? []
      // Lines arriving from different boxes never share a point.
      if (taken.some((e) => e.role === 'out' || link.both || links[e.edge]!.both || links[e.edge]!.from !== link.from)) continue
      goals.set(p.node, { p, extra: p.stub + c + Math.abs(p.off) * 0.15 })
    }
    if (!starts2.length || !goals.size || from === to) return false
    const goalList = [...goals.keys()]
    const heuristic = (n: number) => Math.min(...goalList.map((g) => Math.abs(px(n) - px(g)) + Math.abs(py(n) - py(g))))
    const outward = [0, 1, 2, 3]
    const dist = new Map<number, number>()
    const parent = new Map<number, number>()
    type Item = { f: number; g: number; state: number; goal?: number; seq: number }
    const heap: Item[] = []
    let seq = 0
    const push = (item: Omit<Item, 'seq'>) => {
      heap.push({ ...item, seq: seq++ })
      let i = heap.length - 1
      while (i > 0) {
        const p = (i - 1) >> 1
        if (heap[p]!.f < heap[i]!.f || (heap[p]!.f === heap[i]!.f && heap[p]!.seq < heap[i]!.seq)) break
        ;[heap[p], heap[i]] = [heap[i]!, heap[p]!]
        i = p
      }
    }
    const pop = () => {
      const top = heap[0]!
      const last = heap.pop()!
      if (heap.length) {
        heap[0] = last
        let i = 0
        for (;;) {
          const [l, r] = [2 * i + 1, 2 * i + 2]
          let m = i
          const less = (a: Item, b: Item) => a.f < b.f || (a.f === b.f && a.seq < b.seq)
          if (l < heap.length && less(heap[l]!, heap[m]!)) m = l
          if (r < heap.length && less(heap[r]!, heap[m]!)) m = r
          if (m === i) break
          ;[heap[m], heap[i]] = [heap[i]!, heap[m]!]
          i = m
        }
      }
      return top
    }
    const startOf = new Map<number, FreePort>()
    for (const { p, g } of starts2) {
      const state = p.node * 4 + outward[p.side]!
      if (g < (dist.get(state) ?? Infinity)) {
        dist.set(state, g)
        parent.set(state, -1)
        startOf.set(state, p)
        push({ f: g + heuristic(p.node), g, state })
      }
    }
    const foreign = (x0: number, y0: number, x1: number, y1: number) => {
      let inside = 0
      frameRect.forEach((r, g) => {
        if (frameIds[g]!.includes(link.from) || frameIds[g]!.includes(link.to)) return
        const [a, b] = [Math.max(Math.min(x0, x1), r.left), Math.min(Math.max(x0, x1), r.right)]
        const [c, d] = [Math.max(Math.min(y0, y1), r.top), Math.min(Math.max(y0, y1), r.bottom)]
        if (b > a && d > c) inside += b - a + (d - c)
      })
      return inside * 2
    }
    let found: { state: number; goal: number; g: number } | null = null
    while (heap.length) {
      const item = pop()
      if (item.goal !== undefined) {
        found = { state: item.state, goal: item.goal, g: item.g }
        break
      }
      if (item.g > (dist.get(item.state) ?? Infinity) + 1e-9) continue
      const [n, d] = [Math.floor(item.state / 4), item.state % 4]
      const goal = goals.get(n)
      if (goal) {
        // The line comes in along the way into the box, or turns first.
        const inward = (goal.p.side + 2) % 4
        const g = item.g + goal.extra + (d === inward ? 0 : FREE_TURN)
        push({ f: g, g, state: item.state, goal: n })
      }
      for (let nd = 0; nd < 4; nd++) {
        if (nd === (d + 2) % 4) continue
        const v = next[n * 4 + nd]!
        if (v < 0) continue
        let g = item.g + Math.abs(px(v) - px(n)) + Math.abs(py(v) - py(n)) + (nd === d ? 0 : FREE_TURN) + foreign(px(n), py(n), px(v), py(v))
        for (const other of segUse.get(key(n, v)) ?? []) if (!related(edge, other)) g += FREE_ALONG
        for (const use of nodeUse.get(v) ?? []) {
          if (related(edge, use.edge)) continue
          const mine = nd % 2 === 0 ? 'h' : 'v'
          g += use.kind !== 'turn' && use.kind !== mine ? FREE_CROSS : 300
        }
        const state = v * 4 + nd
        if (g < (dist.get(state) ?? Infinity) - 1e-9) {
          dist.set(state, g)
          parent.set(state, item.state)
          push({ f: g + heuristic(v), g, state })
        }
      }
    }
    if (!found) return false
    const states: number[] = []
    for (let s = found.state; s !== -1; s = parent.get(s)!) states.push(s)
    states.reverse()
    route[edge] = states.map((s) => Math.floor(s / 4))
    picked[edge] = { start: startOf.get(states[0]!)!, end: goals.get(found.goal)!.p }
    return true
  }

  const order = links.map((_, i) => i).sort((a, b) => {
    const len = (e: number) => {
      const [p, q] = [cells.get(links[e]!.from)!, cells.get(links[e]!.to)!]
      return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1])
    }
    return Number(back[a]) - Number(back[b]) || len(a) - len(b) || a - b
  })
  for (const edge of order) {
    if (!find(edge)) return buildFreeAgain(flow, cells, W, width, tries)
    remember(edge)
  }
  // A second pass: each line again, now that the others are all in place.
  for (const edge of order) {
    const [oldRoute, oldPicked] = [route[edge]!, picked[edge]!]
    forget(edge)
    if (!find(edge)) {
      route[edge] = oldRoute
      picked[edge] = oldPicked
    }
    remember(edge)
  }

  // The corners of each line, from where it leaves the box to where it arrives.
  const lines = links.map((_, edge) => {
    const { start, end } = picked[edge]!
    const raw: [number, number][] = [[start!.x, start!.y], ...route[edge]!.map((n): [number, number] => [px(n), py(n)]), [end!.x, end!.y]]
    return raw.filter((p, i) => {
      const [a, b] = [raw[i - 1], raw[i + 1]]
      if (!a || !b) return true
      return !((Math.abs(a[0] - p[0]) < 0.05 && Math.abs(p[0] - b[0]) < 0.05) || (Math.abs(a[1] - p[1]) < 0.05 && Math.abs(p[1] - b[1]) < 0.05))
    })
  })

  const times = new Map<string, number>()
  for (const { from, label } of links) if (label && shapeOf(from) !== 'decision') times.set(label, (times.get(label) ?? 0) + 1)
  const legend = [...times].filter(([, n2]) => n2 >= 3).slice(0, DASHES.length - 1).map(([text], i) => ({ text, style: i + 1 }))
  const styleOf = (label?: string, from?: string) => (from && shapeOf(from) === 'decision' ? undefined : legend.find((l) => l.text === label)?.style)

  const runs = lines.flatMap((pts, edge) =>
    pts.slice(1).flatMap(([x, y], i) => {
      const [x0, y0] = pts[i]!
      return Math.abs(x - x0) < 0.05 && Math.abs(y - y0) > 0.5 ? [{ edge, x, lo: Math.min(y0, y), hi: Math.max(y0, y) }] : []
    }),
  )
  const num = (v: number) => Math.round(v * 10) / 10
  const edges: PlacedEdge[] = links.map((link, edge) => {
    const pts = lines[edge]!
    let path = `M${num(pts[0]![0])} ${num(pts[0]![1])}`
    pts.slice(1).forEach(([x, y], i) => {
      const [x0] = pts[i]!
      if (Math.abs(x - x0) < 0.05) return void (path += `V${num(y)}`)
      // A run across hops, or is broken for, the lines that run up and down through it.
      const way = Math.sign(x - x0)
      const hops = flowLook.crossing === 'plain' ? [] : [...new Set(runs.filter((v) => !related(v.edge, edge) && (v.x - x0) * way > HOP && (x - v.x) * way > HOP && y > v.lo + 1 && y < v.hi - 1).map((v) => v.x))].sort((a, b) => (a - b) * way)
      for (const hop of hops) {
        path += `H${num(hop - HOP * way)}`
        if (flowLook.crossing === 'square') path += `L${num(hop - HOP * way)} ${num(y - HOP)}L${num(hop + HOP * way)} ${num(y - HOP)}L${num(hop + HOP * way)} ${num(y)}`
        else if (flowLook.crossing === 'break') path += `M${num(hop - HOP * way)} ${num(y - TICK)}L${num(hop - HOP * way)} ${num(y + TICK)}M${num(hop + HOP * way)} ${num(y - TICK)}L${num(hop + HOP * way)} ${num(y + TICK)}M${num(hop + HOP * way)} ${num(y)}`
        else path += `A${HOP} ${HOP} 0 0 ${way > 0 ? 1 : 0} ${num(hop + HOP * way)} ${num(y)}`
      }
      path += `H${num(x)}`
    })
    const arrow = ([tx, ty]: [number, number], [lx, ly]: [number, number]) =>
      Math.abs(lx - tx) < 0.5
        ? `M${num(tx - 4)} ${num(ty - 6 * Math.sign(ty - ly))}L${num(tx)} ${num(ty)}L${num(tx + 4)} ${num(ty - 6 * Math.sign(ty - ly))}`
        : `M${num(tx - 6 * Math.sign(tx - lx))} ${num(ty - 4)}L${num(tx)} ${num(ty)}L${num(tx - 6 * Math.sign(tx - lx))} ${num(ty + 4)}`
    return {
      from: link.from,
      to: link.to,
      path,
      head: arrow(pts.at(-1)!, pts.at(-2)!),
      ...(link.both ? { tail: arrow(pts[0]!, pts[1]!), both: true } : {}),
      points: pts.map(([x, y]): [number, number] => [x, y]),
      ...(link.label ? { text: link.label } : {}),
      ...(styleOf(link.label, link.from) ? { style: styleOf(link.label, link.from)! } : {}),
    }
  })

  if (!tidy(boxes, edges, links)) return buildFreeAgain(flow, cells, W, width, tries)
  const size2 = { width, height }
  placeLabels(edges, boxes, frames, size2, (name) => shapeOf(name) === 'decision')
  const layout: FlowLayout = { ...size2, direction: 'down', list: false, boxes, edges, frames: frames.map(({ group, title, x, y, width: w, height: h }) => ({ group, title, x, y, width: w, height: h })), legend }
  freeLayouts.add(layout)
  return layout
}

/** More room between the boxes, when the lines didn't fit in what there was. */
function buildFreeAgain(flow: Flow, cells: Cells, W: number, width: number, tries: number): FlowLayout | null {
  return tries < 3 ? buildFree(flow, cells, W, width, tries + 1) : null
}

/** The chart on a free grid, or null where the layered one is as good or a line can't be drawn. */
export function layoutFree(flow: Flow, width: number): FlowLayout | null {
  if (flow.direction !== 'down' || !flow.links.length || flow.rows.flat().length < 4) return null
  // Placing and routing take a moment, and the same chart is asked for again at every redraw.
  const key = JSON.stringify([flow.rows, flow.links, flow.groups, [...flow.shapes], flow.icons ? [...flow.icons.keys()] : 0])
  const hit = freeCache.get(`${key}@${width}`)
  if (hit !== undefined) return hit && copyOf(hit)
  let best: { layout: FlowLayout; score: number } | null = null
  for (const W of [190, 150, 112]) {
    const columns = Math.floor((width - 2 * FREE_EDGE + FREE_HGAP) / (W + FREE_HGAP))
    if (columns < 2) continue
    const at = `${key}#${columns}`
    if (!cellCache.has(at)) cellCache.set(at, placeCells(flow, columns))
    // Each arrangement is judged by the chart it gives once the lines are routed, not by the guess made while placing.
    for (const cells of cellCache.get(at)!) {
      const layout = buildFree(flow, cells, W, width)
      const score = layout && freeScore(flow, layout)
      if (layout && (!best || score! < best.score)) best = { layout, score: score! }
    }
  }
  if (freeCache.size > 40) freeCache.delete(freeCache.keys().next().value!)
  if (cellCache.size > 40) cellCache.delete(cellCache.keys().next().value!)
  freeCache.set(`${key}@${width}`, best?.layout ?? null)
  return best && copyOf(best.layout)
}

/** How many times one line crosses another that it has no box in common with. */
function countCrossings(layout: FlowLayout): number {
  let crossings = 0
  const segs = layout.edges.map((e) => e.points.slice(1).map(([x, y], i) => ({ x0: e.points[i]![0], y0: e.points[i]![1], x1: x, y1: y })))
  segs.forEach((a, i) =>
    segs.slice(i + 1).forEach((b, k) => {
      const [p, q] = [layout.edges[i]!, layout.edges[i + 1 + k]!]
      if (p.from === q.from || p.to === q.to || p.from === q.to || p.to === q.from) return
      for (const u of a) for (const v of b) {
        const [uh, vh] = [Math.abs(u.y1 - u.y0) < 0.5, Math.abs(v.y1 - v.y0) < 0.5]
        if (uh === vh) continue
        const [h, w] = uh ? [u, v] : [v, u]
        if (w.x0 > Math.min(h.x0, h.x1) && w.x0 < Math.max(h.x0, h.x1) && h.y0 > Math.min(w.y0, w.y1) && h.y0 < Math.max(w.y0, w.y1)) crossings++
      }
    }),
  )
  return crossings
}

/** How far unrelated lines run side by side, closer than a lane and a half: a bundle is hard to follow. */
export function bundled(layout: FlowLayout): number {
  let total = 0
  const segs = layout.edges.map((e) => e.points.slice(1).map(([x, y], i) => ({ x0: e.points[i]![0], y0: e.points[i]![1], x1: x, y1: y })))
  segs.forEach((a, i) =>
    segs.slice(i + 1).forEach((b, k) => {
      const [p, q] = [layout.edges[i]!, layout.edges[i + 1 + k]!]
      if (p.from === q.from || p.to === q.to || p.from === q.to || p.to === q.from) return
      for (const u of a) for (const v of b) {
        const [uh, vh] = [Math.abs(u.y1 - u.y0) < 0.5, Math.abs(v.y1 - v.y0) < 0.5]
        if (uh !== vh) continue
        const [c0, c1, d0, d1] = uh ? [u.y0, v.y0, u.x0, u.x1] : [u.x0, v.x0, u.y0, u.y1]
        const [e0, e1] = uh ? [v.x0, v.x1] : [v.y0, v.y1]
        if (Math.abs(c0 - c1) > LANE * 1.5) continue
        const lap = Math.min(Math.max(d0, d1), Math.max(e0, e1)) - Math.max(Math.min(d0, d1), Math.min(e0, e1))
        if (lap > 12) total += lap
      }
    }),
  )
  return total
}

/** How good a free chart is, lower being better: short, few turns, few crossings, no line through a frame that isn't its own. */
function freeScore(flow: Flow, layout: FlowLayout): number {
  let turns = 0
  let length = 0
  let inside = 0
  const frames = layout.frames.map((f): Rect & { group: number } => ({ left: f.x, right: f.x + f.width, top: f.y, bottom: f.y + f.height, group: f.group }))
  const members = (group: number) => flow.groups[group]?.members ?? []
  layout.edges.forEach((e) => {
    turns += Math.max(0, e.points.length - 2)
    e.points.slice(1).forEach(([x, y], i) => {
      const [x0, y0] = e.points[i]!
      length += Math.abs(x - x0) + Math.abs(y - y0)
      frames.forEach((r) => {
        if (members(r.group).includes(e.from) || members(r.group).includes(e.to)) return
        const [a, b] = [Math.max(Math.min(x0, x), r.left), Math.min(Math.max(x0, x), r.right)]
        const [c, d] = [Math.max(Math.min(y0, y), r.top), Math.min(Math.max(y0, y), r.bottom)]
        if (b >= a && d >= c && (b > a || d > c)) inside += b - a + (d - c)
      })
    })
  })
  const crossings = countCrossings(layout)
  const unplaced = layout.edges.filter((e) => e.text && !e.label).length
  return layout.height * 4 + turns * 12 + length * 0.1 + inside * 1.5 + crossings * 25 + unplaced * 300
}

const freeCache = new Map<string, FlowLayout | null>()
const cellCache = new Map<string, Cells[]>()

/** A layout the caller may change without changing the one kept. */
function copyOf(layout: FlowLayout): FlowLayout {
  const copy: FlowLayout = { ...layout, frames: layout.frames.map((f) => ({ ...f })) }
  freeLayouts.add(copy)
  return copy
}

function layoutOne(written: Flow, width: number, pins: Pins): FlowLayout {
  const flow = mergePairs(written)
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
  if (found) {
    // The layered chart is the fallback; a free placement is used where it is clearly smaller.
    // Only a big chart is worth it, and only if it comes out clearly shorter without many more turns in its lines.
    const free = !freeAllowed || Object.keys(pins).length || found.direction !== 'down' || found.height < 480 ? null : layoutFree(flow, width)
    const turns = (l: FlowLayout) => l.edges.reduce((sum, e) => sum + Math.max(0, e.points.length - 2), 0)
    return free && free.height < found.height * 0.92 && turns(free) <= turns(found) + (found.height >= 700 ? 4 : free.height <= found.height * 0.5 ? 5 : 0) && countCrossings(free) <= countCrossings(found) + 1 ? free : found
  }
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
