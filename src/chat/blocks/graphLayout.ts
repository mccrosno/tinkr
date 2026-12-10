// The `graph` block's format and where everything goes, with no DOM. A network has no top or
// bottom, so it can't be ranked like a flow. Instead:
//
//   1. Each connected part is laid out by itself, on a loose grid: rows, and half-columns, so a
//      node can sit centred between two others. Starting beside their neighbours, nodes are
//      moved and swapped (simulated annealing with a fixed seed, so the same text always gives
//      the same picture) to cross less, keep lines off other nodes and stay short and tidy.
//   2. The parts are packed side by side, then under each other.
//   3. Each line is drawn straight, or bent just enough to go round a node in its way, and
//      each label is put where it covers nothing.
//
// A narrow card has fewer columns to choose from, so the same steps stand the diagram upright.

import { DASHES, wrapName } from './flowLayout'

export const GRAPH_LIMITS = { nodes: 30, links: 50, name: 60, label: 30 }

export interface GraphLink {
  from: string
  to: string
  /** `->` points at `to`, `<->` at both, `--` at neither. */
  arrows: 'to' | 'both' | 'none'
  label?: string
}

export interface Graph {
  nodes: string[]
  links: GraphLink[]
}

const JOINT = /(<->|->|(?<=\s)--(?=\s|$))/

export function parseGraph(source: string): Graph {
  const nodes = new Set<string>()
  const links: GraphLink[] = []
  const add = (name: string) => {
    if (name.length > GRAPH_LIMITS.name) throw new Error(`"${name.slice(0, 30)}…" is too long for a node: keep names under ${GRAPH_LIMITS.name} characters.`)
    nodes.add(name)
    if (nodes.size > GRAPH_LIMITS.nodes) throw new Error(`A graph takes at most ${GRAPH_LIMITS.nodes} nodes: split it into smaller ones.`)
  }

  for (const line of source.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const parts = line.split(JOINT)
    if (parts.length === 1) {
      add(line)
      continue
    }
    let from = parts[0]!.trim()
    if (!from) throw new Error(`"${line}" has a line with nothing on one side.`)
    add(from)
    for (let i = 1; i < parts.length; i += 2) {
      // What follows the first ": " is the label, so "localhost:80" stays one name.
      const [, to = '', words = ''] = /^(.*?)(?::\s+(.*))?$/.exec(parts[i + 1]!.trim())!
      const name = to.trim()
      if (!name) throw new Error(`"${line}" has a line with nothing on one side.`)
      add(name)
      const arrows = parts[i] === '->' ? 'to' : parts[i] === '<->' ? 'both' : 'none'
      const label = words.trim().slice(0, GRAPH_LIMITS.label) || undefined
      if (from !== name) join(links, { from, to: name, arrows, ...(label ? { label } : {}) })
      from = name
    }
  }
  if (!nodes.size) throw new Error('There are no nodes.')
  if (links.length > GRAPH_LIMITS.links) throw new Error(`A graph takes at most ${GRAPH_LIMITS.links} links: split it into smaller ones.`)
  return { nodes: [...nodes], links }
}

/** Add a link, folding it into one already there between the two where they say no different. */
function join(links: GraphLink[], link: GraphLink) {
  const same = links.find((l) => (l.from === link.from && l.to === link.to) || (l.from === link.to && l.to === link.from))
  if (!same) return void links.push(link)
  const reversed = same.from !== link.from
  if (same.label && link.label && same.label !== link.label) {
    // Two things to say: two lines, unless this one repeats a line already there.
    const twin = links.find((l) => l.from === link.from && l.to === link.to)
    if (!twin) links.push(link)
    return
  }
  same.label ??= link.label
  if (same.arrows === link.arrows && (!reversed || link.arrows !== 'to')) return
  if (same.arrows === 'none') {
    Object.assign(same, { from: link.from, to: link.to, arrows: link.arrows })
  } else if (link.arrows !== 'none') same.arrows = 'both'
}

export interface GraphNode {
  name: string
  /** The middle of the box. */
  x: number
  y: number
  width: number
  height: number
  lines: string[]
  cut: boolean
  shape: string
}

type Point = [number, number]

export interface GraphEdge extends GraphLink {
  path: string
  /** The arrowheads, apart so a dashed line keeps solid ones. */
  head: string
  /** Points along the line, from `from` to `to`. */
  points: Point[]
  /** The middle of the label. Without one, it shows when the line is pointed at. */
  at?: { x: number; y: number }
  /** Which of the legend's dash patterns it is drawn in, from 1. */
  style?: number
}

export interface GraphLayout {
  width: number
  height: number
  /** No drawing keeps the lines off the nodes at this width: show the links as a list. */
  list: boolean
  nodes: GraphNode[]
  edges: GraphEdge[]
  /** Where one line passes over another: a short stretch of the upper one. */
  bridges: { from: string; to: string; path: string }[]
  legend: { text: string; style: number }[]
}

export interface GraphOptions {
  /** Nodes the user moved: their middle, across as a share of the width and down in pixels. */
  pins?: Record<string, [number, number]>
  /** Shapes a style line asked for. */
  shapes?: Map<string, string>
  /** Nodes a style line gave an icon, which needs room beside the name. */
  icons?: Set<string>
}

/** Pixels a character takes: names are 12px, labels 11px. A little generous. */
export const NAME_CHAR = 6.4
const LABEL_CHAR = 6.1
export const LABEL_HEIGHT = 15
export const labelWidth = (text: string) => Math.ceil(text.length * LABEL_CHAR) + 8

type Rect = { left: number; right: number; top: number; bottom: number }

const grown = (n: { x: number; y: number; width: number; height: number }, by: number): Rect => ({
  left: n.x - n.width / 2 - by,
  right: n.x + n.width / 2 + by,
  top: n.y - n.height / 2 - by,
  bottom: n.y + n.height / 2 + by,
})

const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/** Whether the segment between two points enters the rectangle. */
export function segmentHits([ax, ay]: Point, [bx, by]: Point, r: Rect) {
  let low = 0
  let high = 1
  for (const [from, by_, min, max] of [[ax, bx - ax, r.left, r.right], [ay, by - ay, r.top, r.bottom]] as const) {
    if (Math.abs(by_) < 1e-9) {
      if (from <= min || from >= max) return false
      continue
    }
    const a = (min - from) / by_
    const b = (max - from) / by_
    low = Math.max(low, Math.min(a, b))
    high = Math.min(high, Math.max(a, b))
    if (low >= high) return false
  }
  return true
}

const side = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)

/** Whether two segments cross somewhere inside both. */
const crosses = (a: Point, b: Point, c: Point, d: Point) =>
  side(a[0], a[1], b[0], b[1], c[0], c[1]) * side(a[0], a[1], b[0], b[1], d[0], d[1]) < 0 &&
  side(c[0], c[1], d[0], d[1], a[0], a[1]) * side(c[0], c[1], d[0], d[1], b[0], b[1]) < 0

/** The same numbers every time for the same text. */
function random(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const hash = (text: string) => {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0
  return h
}

/** The grid a part is arranged on. A node's slot is [half-column, row]. */
interface Grid {
  /** The last half-column there is room for. */
  last: number
  /** Pixels in a half-column and a row. */
  unit: number
  row: number
  /** What each row and half-column used costs. */
  tall: number
  wide: number
}

interface Part {
  /** Half sizes of each node, with a little air. */
  half: Point[]
  links: { a: number; b: number; directed: boolean }[]
}

const CROSS = 90
const THROUGH = 400
const SHARP = 160
const SHARPEST = (32 * Math.PI) / 180

/** Put a connected part on the grid. Returns each node's slot. */
function arrange({ half, links }: Part, grid: Grid, seed: number): Point[] {
  const n = half.length
  if (n === 1) return [[0, 0]]
  const near = half.map(() => new Set<number>())
  const mine = half.map(() => [] as number[])
  links.forEach(({ a, b }, e) => {
    near[a]!.add(b)
    near[b]!.add(a)
    mine[a]!.push(e)
    mine[b]!.push(e)
  })

  const at: Point[] = Array.from({ length: n }, () => [0, 0])
  const placed = new Array<boolean>(n).fill(false)
  const px = (i: number): Point => [at[i]![0] * grid.unit, at[i]![1] * grid.row]
  /** A node needs its own half-column and the next, in its row. */
  const free = (x: number, y: number, but: number, other = -1) =>
    x >= 0 && x <= grid.last && at.every((p, i) => i === but || i === other || !placed[i] || p[1] !== y || Math.abs(p[0] - x) >= 2)

  const through = (e: number, i: number) => {
    const { a, b } = links[e]!
    if (i === a || i === b) return 0
    const [x, y] = px(i)
    const [w, h] = half[i]!
    return segmentHits(px(a), px(b), { left: x - w, right: x + w, top: y - h, bottom: y + h }) ? THROUGH : 0
  }
  /** What a line costs by itself. */
  const length = (e: number) => {
    const { a, b, directed } = links[e]!
    const dx = at[b]![0] - at[a]![0]
    const dy = at[b]![1] - at[a]![1]
    const far = Math.max(0, Math.hypot(dx / 2, dy) - 1)
    // Straight across or straight down reads best, and arrows read down or to the right.
    const slanted = dx && dy ? 4 : 0
    const backwards = directed ? (dy < 0 ? 7 : !dy && dx < 0 ? 4 : 0) : 0
    return 8 * far + 11 * far * far + slanted + backwards
  }
  /** What a node costs by where its neighbours are: lines too close together, and off-centre. */
  const around = (i: number) => {
    const [x, y] = px(i)
    const angles: number[] = []
    let sx = 0
    let sy = 0
    for (const o of near[i]!) {
      const [ox, oy] = px(o)
      angles.push(Math.atan2(oy - y, ox - x))
      sx += ox
      sy += oy
    }
    if (angles.length < 2) return 0
    angles.sort((a, b) => a - b)
    let cost = (Math.abs(sx / angles.length - x) / grid.unit) * 3 + (Math.abs(sy / angles.length - y) / grid.row) * 3
    for (let k = 0; k < angles.length; k++) {
      const gap = k ? angles[k]! - angles[k - 1]! : angles[0]! + Math.PI * 2 - angles.at(-1)!
      if (gap < SHARPEST) cost += SHARP * (1 - gap / SHARPEST)
    }
    return cost
  }
  const spread = () => {
    let left = Infinity
    let right = -Infinity
    let top = Infinity
    let bottom = -Infinity
    for (const [x, y] of at) {
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
    return (right - left) * grid.wide + (bottom - top) * grid.tall
  }

  /** Every cost that changes when the nodes in `moved` do. */
  const local = (moved: number[]) => {
    const lines = new Set(moved.flatMap((i) => mine[i]!))
    const touched = new Set(moved.flatMap((i) => [i, ...near[i]!]))
    let cost = spread()
    for (const e of lines) {
      const { a, b } = links[e]!
      cost += length(e)
      for (let i = 0; i < n; i++) cost += through(e, i)
      const [p, q] = [px(a), px(b)]
      for (let f = 0; f < links.length; f++) {
        // A pair of moved lines is counted once.
        if (f === e || (f < e && lines.has(f))) continue
        const other = links[f]!
        if (other.a !== a && other.a !== b && other.b !== a && other.b !== b && crosses(p, q, px(other.a), px(other.b))) cost += CROSS
      }
    }
    for (let e = 0; e < links.length; e++) if (!lines.has(e)) for (const i of moved) cost += through(e, i)
    for (const i of touched) cost += around(i)
    return cost
  }
  const total = () => local(at.map((_, i) => i))

  // Start from the busiest node, each next one as near its neighbours as there is room.
  const order: number[] = []
  const seen = new Set<number>()
  const busiest = half.map((_, i) => i).sort((a, b) => near[b]!.size - near[a]!.size || a - b)
  for (const start of busiest) {
    if (seen.has(start)) continue
    seen.add(start)
    for (const queue = [start]; queue.length; ) {
      const i = queue.shift()!
      order.push(i)
      for (const o of near[i]!) if (!seen.has(o)) seen.add(o), queue.push(o)
    }
  }
  for (const i of order) {
    const known = [...near[i]!].filter((o) => placed[o])
    const cx = known.length ? known.reduce((s, o) => s + at[o]![0], 0) / known.length : grid.last / 2
    const cy = known.length ? known.reduce((s, o) => s + at[o]![1], 0) / known.length : 0
    let best: Point = [0, n]
    let least = Infinity
    for (let y = -n; y <= n; y++) {
      for (let x = 0; x <= grid.last; x++) {
        if (!free(x, y, i)) continue
        const far = Math.hypot((x - cx) / 2, y - cy) + (known.length && y <= cy ? 0.15 : 0)
        if (far < least) (least = far), (best = [x, y])
      }
    }
    at[i] = best
    placed[i] = true
  }

  const next = random(seed)
  const pick = (m: number) => Math.floor(next() * m)
  /** Try one change, keeping it if `keep` likes the difference it makes. */
  const trial = (i: number, x: number, y: number, other: number, keep: (change: number) => boolean) => {
    const moved = other < 0 ? [i] : [i, other]
    const was = moved.map((m) => at[m]!)
    const before = local(moved)
    if (other < 0) at[i] = [x, y]
    else {
      at[i] = was[1]!
      at[other] = was[0]!
    }
    const change = local(moved) - before
    if (keep(change)) return change
    moved.forEach((m, k) => (at[m] = was[k]!))
    return 0
  }

  let now = total()
  let best = at.map((p) => p)
  let least = now
  const steps = Math.min(12000, 900 * n)
  const [hot, cold] = [90, 1]
  for (let step = 0; step < steps; step++) {
    const heat = hot * (cold / hot) ** (step / steps)
    const keep = (change: number) => change <= 0 || next() < Math.exp(-change / heat)
    const i = pick(n)
    if (next() < 0.3) {
      const other = pick(n)
      if (other !== i) now += trial(i, 0, 0, other, keep)
    } else {
      // Mostly beside one of its neighbours, sometimes just nearby.
      const friends = [...near[i]!]
      const [bx, by] = next() < 0.6 && friends.length ? at[friends[pick(friends.length)]!]! : at[i]!
      const x = bx + pick(5) - 2
      const y = by + pick(3) - 1
      if (free(x, y, i)) now += trial(i, x, y, -1, keep)
    }
    if (now < least - 0.01) (least = now), (best = at.map((p) => p))
  }
  best.forEach((p, i) => (at[i] = p))

  // Then take every improvement there is, one node or pair at a time.
  const better = (change: number) => change < -0.01
  for (let pass = 0, moved = true; moved && pass < 6; pass++) {
    moved = false
    const ys = at.map((p) => p[1])
    const [low, high] = [Math.min(...ys) - 1, Math.max(...ys) + 1]
    for (let i = 0; i < n; i++) {
      for (let y = low; y <= high; y++) for (let x = 0; x <= grid.last; x++) if (free(x, y, i) && trial(i, x, y, -1, better)) moved = true
      for (let o = i + 1; o < n; o++) if (trial(i, 0, 0, o, better)) moved = true
    }
  }
  const left = Math.min(...at.map((p) => p[0]))
  const top = Math.min(...at.map((p) => p[1]))
  return at.map(([x, y]) => [x - left, y - top])
}

/** The connected parts, biggest first, each in the order written. */
function parts({ nodes, links }: Graph): string[][] {
  const root = new Map(nodes.map((n) => [n, n]))
  const find = (n: string): string => (root.get(n) === n ? n : find(root.get(n)!))
  for (const { from, to } of links) root.set(find(from), find(to))
  const out = new Map<string, string[]>()
  for (const n of nodes) out.set(find(n), [...(out.get(find(n)) ?? []), n])
  return [...out.values()].sort((a, b) => b.length - a.length)
}

type Size = Pick<GraphNode, 'width' | 'height' | 'lines' | 'cut' | 'shape'>

function measure(name: string, most: number, options: GraphOptions): Size {
  const shape = options.shapes?.get(name) ?? 'box'
  const icon = options.icons?.has(name) ? 16 : 0
  const pointed = shape === 'diamond' ? 1.45 : shape === 'ellipse' || shape === 'hexagon' || shape === 'slant' ? 1.2 : 1
  const { lines, cut } = wrapName(name, Math.floor((most / pointed - 12 - icon) / NAME_CHAR))
  const words = Math.max(...lines.map((l) => l.length)) * NAME_CHAR + 22 + icon
  const width = Math.ceil(Math.min(most, Math.max(60, words * pointed)))
  return { width, height: shape === 'diamond' || lines.length > 1 ? 46 : 34, lines, cut, shape }
}

/** Whether a point is inside a node's outline, a pixel out. */
function inside([x, y]: Point, n: GraphNode) {
  const dx = Math.abs(x - n.x) / (n.width / 2 + 1)
  const dy = Math.abs(y - n.y) / (n.height / 2 + 1)
  if (n.shape === 'diamond') return dx + dy < 1
  if (n.shape === 'ellipse') return dx * dx + dy * dy < 1
  return dx < 1 && dy < 1
}

const SAMPLES = 32

/** The line between two nodes bent `bend` pixels to one side, cut off at their outlines. */
function curve(a: GraphNode, b: GraphNode, bend: number) {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const long = Math.hypot(dx, dy) || 1
  // The control point of a quadratic curve is twice as far out as the curve reaches.
  const c: Point = [(a.x + b.x) / 2 - (dy / long) * bend * 2, (a.y + b.y) / 2 + (dx / long) * bend * 2]
  const p: Point = [a.x, a.y]
  const q: Point = [b.x, b.y]
  const on = (t: number): Point => [0, 1].map((k) => (1 - t) ** 2 * p[k]! + 2 * (1 - t) * t * c[k]! + t ** 2 * q[k]!) as Point
  const rim = (node: GraphNode, from: number, to: number) => {
    // Halve the way between a point inside the node and one outside it.
    for (let i = 0; i < 20; i++) {
      const middle = (from + to) / 2
      if (inside(on(middle), node)) from = middle
      else to = middle
    }
    return to
  }
  const t0 = rim(a, 0, 1)
  const t1 = rim(b, 1, 0)
  const start = on(t0)
  const end = on(t1)
  const control = [0, 1].map((k) => (1 - t0) * (1 - t1) * p[k]! + ((1 - t0) * t1 + t0 * (1 - t1)) * c[k]! + t0 * t1 * q[k]!) as Point
  const points = Array.from({ length: SAMPLES + 1 }, (_, i) => on(t0 + ((t1 - t0) * i) / SAMPLES))
  return { start, end, control, points }
}

const num = (v: number) => Math.round(v * 10) / 10
const written = ([x, y]: Point) => `${num(x)} ${num(y)}`

/** A small chevron at `tip`, pointing away from `from`. */
function chevron(tip: Point, from: Point) {
  const long = Math.hypot(tip[0] - from[0], tip[1] - from[1]) || 1
  const [ux, uy] = [(tip[0] - from[0]) / long, (tip[1] - from[1]) / long]
  const back = (w: number): Point => [tip[0] - ux * 7 - uy * w, tip[1] - uy * 7 + ux * w]
  return `M${written(back(4))}L${written(tip)}L${written(back(-4))}`
}

const pairs = (points: Point[]) => points.slice(1).map((p, i) => [points[i]!, p] as const)
const hitsLine = (points: Point[], r: Rect) => pairs(points).some(([a, b]) => segmentHits(a, b, r))

const bounds = (points: Point[]): Rect => {
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }
}

/** Where two lines cross, with the direction of the first there. */
function meeting(first: Point[], second: Point[]) {
  // Most pairs are nowhere near each other. A level line has no height, so leave a pixel.
  const [one, two] = [bounds(first), bounds(second)]
  if (one.left > two.right + 1 || two.left > one.right + 1 || one.top > two.bottom + 1 || two.top > one.bottom + 1) return null
  for (const [a, b] of pairs(first)) {
    for (const [c, d] of pairs(second)) {
      // A crossing right on a sampled point counts too: even diagonals meet exactly there.
      const [rx, ry, sx, sy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]]
      const under = rx * sy - ry * sx
      if (Math.abs(under) < 1e-9) continue
      const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / under
      const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / under
      if (t < 0 || t >= 1 || u < 0 || u >= 1) continue
      const long = Math.hypot(rx, ry) || 1
      return { at: [a[0] + rx * t, a[1] + ry * t] as Point, way: [rx / long, ry / long] as Point }
    }
  }
  return null
}

/** Draw every line between nodes already placed, and say whether all keep off the nodes. */
function route(graph: Graph, nodes: GraphNode[], size: { width: number; height: number }, styled: (label?: string) => number | undefined) {
  const byName = new Map(nodes.map((n) => [n.name, n]))
  const drawn: { link: GraphLink; line: ReturnType<typeof curve> }[] = []
  let clear = true
  for (const link of graph.links) {
    const a = byName.get(link.from)!
    const b = byName.get(link.to)!
    const twins = graph.links.filter((l) => (l.from === link.from && l.to === link.to) || (l.from === link.to && l.to === link.from))
    // Two lines between the same pair bow apart.
    const own = twins.length > 1 ? (link === twins[0] ? 1 : -1) * 11 * (link.from === twins[0]!.from ? 1 : -1) : 0
    const others = nodes.filter((n) => n !== a && n !== b)
    let best: ReturnType<typeof curve> | undefined
    let least = Infinity
    for (const more of [0, 14, -14, 26, -26, 40, -40, 56, -56, 76, -76, 100, -100]) {
      const line = curve(a, b, own + more)
      const through = others.filter((n) => hitsLine(line.points, grown(n, 3))).length
      const outside = line.points.some(([x, y]) => x < 1 || x > size.width - 1 || y < 1 || y > size.height - 1)
      const crossed = drawn.filter((d) => d.link.from !== a.name && d.link.to !== a.name && d.link.from !== b.name && d.link.to !== b.name && meeting(line.points, d.line.points)).length
      const cost = through * 1000 + (outside ? 500 : 0) + crossed * 20 + Math.abs(more) / 4
      if (cost < least) (least = cost), (best = line)
      if (!through && !outside && !crossed && !more) break
    }
    if (others.some((n) => hitsLine(best!.points, grown(n, 0)))) clear = false
    drawn.push({ link, line: best! })
  }

  const edges: GraphEdge[] = drawn.map(({ link, line }) => {
    const { start, end, control, points } = line
    const straight = Math.abs(side(start[0], start[1], end[0], end[1], control[0], control[1])) / (Math.hypot(end[0] - start[0], end[1] - start[1]) || 1) < 0.5
    const head = (link.arrows !== 'none' ? chevron(end, control) : '') + (link.arrows === 'both' ? chevron(start, control) : '')
    const style = styled(link.label)
    return { ...link, path: `M${written(start)}${straight ? `L${written(end)}` : `Q${written(control)} ${written(end)}`}`, head, points, ...(style ? { style } : {}) }
  })

  const bridges: GraphLayout['bridges'] = []
  edges.forEach((over, i) => {
    for (const under of edges.slice(0, i)) {
      if ([under.from, under.to].some((n) => n === over.from || n === over.to)) continue
      const met = meeting(over.points, under.points)
      if (!met) continue
      const { at, way } = met
      const end = (s: number): Point => [at[0] + way[0] * 7 * s, at[1] + way[1] * 7 * s]
      bridges.push({ from: over.from, to: over.to, path: `M${written(end(-1))}L${written(end(1))}` })
    }
  })
  return { edges, bridges, clear }
}

/** Where a label's words sit. */
export const labelRect = (text: string, { x, y }: { x: number; y: number }): Rect => {
  const wide = labelWidth(text)
  return { left: x - wide / 2, right: x + wide / 2, top: y - LABEL_HEIGHT / 2, bottom: y + LABEL_HEIGHT / 2 }
}

/** Put each label on its own line, or beside it, over no node, label, arrowhead or other line. */
function placeLabels(edges: GraphEdge[], nodes: GraphNode[], size: { width: number; height: number }) {
  const taken: Rect[] = nodes.map((n) => grown(n, 2))
  const tips = edges.flatMap((e) =>
    [...(e.arrows !== 'none' ? [e.points.at(-1)!] : []), ...(e.arrows === 'both' ? [e.points[0]!] : [])].map(([x, y]) => ({ left: x - 6, right: x + 6, top: y - 6, bottom: y + 6 })),
  )
  const long = (e: GraphEdge) => Math.hypot(e.points.at(-1)![0] - e.points[0]![0], e.points.at(-1)![1] - e.points[0]![1])
  // The shortest lines have the fewest places, so they choose first.
  for (const edge of [...edges].sort((a, b) => long(a) - long(b))) {
    if (!edge.label || edge.style) continue
    const wide = labelWidth(edge.label)
    const along = [0.5, 0.4, 0.6, 0.32, 0.68, 0.25, 0.75].map((t) => edge.points[Math.round(t * SAMPLES)]!)
    const places = [
      ...along.map(([x, y]) => ({ x, y })),
      ...along.flatMap(([x, y]) => [
        { x: x + wide / 2 + 5, y },
        { x: x - wide / 2 - 5, y },
        { x, y: y - LABEL_HEIGHT / 2 - 4 },
        { x, y: y + LABEL_HEIGHT / 2 + 4 },
      ]),
    ]
    const found = places.find((place) => {
      const rect = labelRect(edge.label!, place)
      if (rect.left < 0 || rect.right > size.width || rect.top < 0 || rect.bottom > size.height) return false
      if ([...taken, ...tips].some((t) => overlaps(t, rect))) return false
      return !edges.some((other) => other !== edge && hitsLine(other.points, rect))
    })
    if (!found) continue
    edge.at = found
    taken.push(labelRect(edge.label, found))
  }
}

/** The arrangement of each part, kept while only the pixels of a width change. */
const arranged = new Map<string, Point[]>()

function slots(part: Part, grid: Grid, seed: number) {
  const key = JSON.stringify([part, grid, seed])
  let found = arranged.get(key)
  if (!found) {
    found = arrange(part, grid, seed)
    if (arranged.size > 60) arranged.delete(arranged.keys().next().value!)
    arranged.set(key, found)
  }
  return found
}

const EDGE = 8
const BETWEEN = 28

function attempt(graph: Graph, width: number, options: GraphOptions, air: number, seed: number): GraphLayout {
  const room = width - EDGE * 2
  const times = new Map<string, number>()
  for (const { label } of graph.links) if (label) times.set(label, (times.get(label) ?? 0) + 1)
  const legend = [...times].filter(([, n]) => n >= 3).slice(0, DASHES.length - 1).map(([text], i) => ({ text, style: i + 1 }))
  const styled = (label?: string) => legend.find((l) => l.text === label)?.style
  const words = Math.max(0, ...graph.links.map((l) => (l.label && !styled(l.label) ? labelWidth(l.label) : 0)))

  // The widest a node may be: two must fit side by side. In steps, so a resize rarely changes it.
  const most = Math.max(64, Math.min(156, Math.floor((room - 20) / 2 / 8) * 8))
  const sizes = new Map(graph.nodes.map((n) => [n, measure(n, most, options)]))
  const widest = Math.max(...[...sizes.values()].map((s) => s.width))
  const tallest = Math.max(...[...sizes.values()].map((s) => s.height))
  // Room across for a label between neighbours, as far as the card has it.
  const gap = Math.max(20, Math.min(Math.max(34, words + 22), room - widest * 2)) + air
  const unit = (widest + gap) / 2
  const row = tallest + (words ? 46 : 38) + air
  const roomy = width >= 460

  const placed = parts(graph).map((names) => {
    const index = new Map(names.map((n, i) => [n, i]))
    const part: Part = {
      half: names.map((n) => [sizes.get(n)!.width / 2 + 9, sizes.get(n)!.height / 2 + 7]),
      links: graph.links.flatMap((l) => (index.has(l.from) ? [{ a: index.get(l.from)!, b: index.get(l.to)!, directed: l.arrows === 'to' }] : [])),
    }
    const fits = Math.max(0, Math.floor((room - widest) / unit))
    const last = Math.min(fits, 2 * Math.ceil(Math.sqrt(names.length)) + 4)
    const at = slots(part, { last, unit, row, tall: roomy ? 24 : 9, wide: roomy ? 5 : 3 }, seed + hash(names.join('\n')))
    const nodes = names.map((name, i) => ({ name, ...sizes.get(name)!, x: at[i]![0] * unit, y: at[i]![1] * row }))
    const left = Math.min(...nodes.map((n) => n.x - n.width / 2))
    for (const n of nodes) n.x -= left
    return {
      nodes,
      width: Math.max(...nodes.map((n) => n.x + n.width / 2)),
      height: Math.max(...at.map((p) => p[1])) * row + tallest,
    }
  })

  // Parts go along shelves, each shelf centred.
  const shelves: { items: typeof placed; width: number; height: number }[] = []
  for (const part of placed) {
    let shelf = shelves.find((s) => s.width + BETWEEN + part.width <= room)
    if (!shelf) shelves.push((shelf = { items: [], width: -BETWEEN, height: 0 }))
    shelf.items.push(part)
    shelf.width += BETWEEN + part.width
    shelf.height = Math.max(shelf.height, part.height)
  }
  // Room above and below for a line that has to bow round a node in the end row.
  const bow = graph.links.length ? 14 : 0
  let y = EDGE + bow
  for (const shelf of shelves) {
    let x = (width - shelf.width) / 2
    for (const part of shelf.items) {
      const down = (shelf.height - part.height) / 2
      for (const n of part.nodes) {
        n.x = Math.round(n.x + x)
        n.y = Math.round(n.y + y + down + tallest / 2)
      }
      x += part.width + BETWEEN
    }
    y += shelf.height + BETWEEN + air
  }
  const byName = new Map(placed.flatMap((p) => p.nodes).map((n) => [n.name, n]))
  const nodes: GraphNode[] = graph.nodes.map((n) => byName.get(n)!)
  let height = y - BETWEEN - air + EDGE + bow

  // What the user moved goes where they put it. If that would put one node on another (the
  // card is narrower than when they were moved), the drawing is left as it comes.
  const moved = nodes.map((node) => {
    const pin = options.pins?.[node.name]
    return pin ? { ...node, ...within(node, pin[0] * width, pin[1], width) } : node
  })
  if (options.pins && !moved.some((a, i) => moved.slice(i + 1).some((b) => overlaps(grown(a, 3), grown(b, 3))))) {
    moved.forEach((to, i) => Object.assign(nodes[i]!, to))
    height = Math.max(height, ...nodes.map((n) => n.y + n.height / 2 + EDGE))
  }

  const size = { width, height: Math.ceil(height) }
  const { edges, bridges, clear } = route(graph, nodes, size, styled)
  placeLabels(edges, nodes, size)
  return { ...size, list: !clear, nodes, edges, bridges, legend }
}

/** A middle for a node that keeps all of it on the card. */
export function within(node: { width: number; height: number }, x: number, y: number, width: number) {
  return {
    x: Math.round(Math.min(width - node.width / 2 - 2, Math.max(node.width / 2 + 2, x))),
    y: Math.round(Math.min(4000, Math.max(node.height / 2 + 2, y))),
  }
}

/** How much is wrong with a drawing: a line through a node, a label with no place, crossings. */
const faults = (l: GraphLayout) => (l.list ? 1000 : 0) + l.edges.filter((e) => e.label && !e.style && !e.at).length * 3 + l.bridges.length * 2

/** How much air and which seed each diagram was best with, so dragging doesn't ask again. */
const chosen = new Map<string, [number, number]>()

export function layoutGraph(graph: Graph, width: number, options: GraphOptions = {}): GraphLayout {
  const wide = Math.max(220, Math.floor(width))
  // Chosen without the moved nodes, so dragging one doesn't rearrange the rest.
  const plain = { ...options, pins: undefined }
  const key = JSON.stringify([graph, wide, [...(options.shapes ?? [])], [...(options.icons ?? [])]])
  let best = chosen.get(key)
  if (!best) {
    let least = Infinity
    // A few tries, with more air in the later ones, until one has nothing wrong with it.
    const tries = [[0, 1], [10, 2], [0, 3], [22, 4]] as const
    for (const [air, seed] of tries.slice(0, graph.nodes.length > 16 ? 2 : tries.length)) {
      const found = faults(attempt(graph, wide, plain, air, seed))
      if (found < least) (least = found), (best = [air, seed])
      // A big graph is slow to arrange and will cross somewhere: one good drawing will do.
      if (!found || (found < 100 && graph.nodes.length > 16)) break
    }
    if (chosen.size > 60) chosen.delete(chosen.keys().next().value!)
    chosen.set(key, best!)
  }
  return attempt(graph, wide, options, ...best!)
}
