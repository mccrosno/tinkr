// The `flow` block's format and where everything goes, with no DOM.
//
// A line with `->` is a chain of boxes, and `A ->|yes| B` labels an arrow. A line on its own
// is a box, unless it is one of these (and names boxes that are there):
//
//   direction: right
//   start: Name        end: Name        decision: Name
//   group: Title | Name | Name
//
// A line with an arrow is never read as one of those, so any box name still works.

export const FLOW_LIMITS = { boxes: 40, groups: 8, label: 40 }

export type FlowShape = 'box' | 'start' | 'end' | 'decision'

export interface FlowLink {
  from: string
  to: string
  label?: string
}

export interface FlowGroup {
  title: string
  members: string[]
}

export interface Flow {
  /** Boxes rank by rank: each below (or right of) what points at it. */
  rows: string[][]
  links: FlowLink[]
  direction: 'down' | 'right'
  /** Only the boxes that aren't plain. */
  shapes: Map<string, FlowShape>
  groups: FlowGroup[]
}

const SETTING = /^(direction|start|end|decision|group):\s+(.+)$/
/** `|label|` right against the arrow, so a box such as "|x|" after "-> " stays a box. */
const LABEL = /^\|([^|]*)\|\s*(\S.*)$/

export function parseFlow(source: string): Flow {
  const lines = source.split('\n').map((l) => l.trim()).filter(Boolean)
  if (!lines.length) throw new Error('There are no boxes.')

  const chain = (line: string) =>
    line.split('->').map((part, i) => {
      const m = i ? LABEL.exec(part) : null
      const name = (m ? m[2]! : part).trim()
      if (!name) throw new Error(`"${line}" has an arrow with nothing on one side.`)
      return { name, label: m?.[1]!.trim().slice(0, FLOW_LIMITS.label) || undefined }
    })

  // The boxes there are without the setting lines, to tell a setting from a box.
  const known = new Set(lines.flatMap((line) => (line.includes('->') ? chain(line).map((c) => c.name) : SETTING.test(line) ? [] : [line])))

  const names = new Set<string>()
  const links: FlowLink[] = []
  const shapes = new Map<string, FlowShape>()
  const groups: FlowGroup[] = []
  let direction: Flow['direction'] = 'down'

  const setting = (line: string) => {
    const m = line.includes('->') ? null : SETTING.exec(line)
    if (!m) return false
    const [, key, value] = m as unknown as [string, string, string]
    if (key === 'direction') {
      if (value !== 'right' && value !== 'down') return false
      direction = value
    } else if (key === 'group') {
      const [title = '', ...members] = value.split('|').map((s) => s.trim())
      const wanted = members.filter(Boolean)
      if (!wanted.some((n) => known.has(n))) return false
      const missing = wanted.find((n) => !known.has(n))
      if (missing) throw new Error(`The group "${title}" names "${missing}", which isn't a box.`)
      const twice = wanted.find((n) => groups.some((g) => g.members.includes(n)))
      if (twice) throw new Error(`"${twice}" is in two groups.`)
      groups.push({ title, members: [...new Set(wanted)] })
    } else {
      if (!known.has(value)) return false
      shapes.set(value, key as FlowShape)
    }
    return true
  }

  for (const line of lines) {
    if (setting(line)) continue
    if (!line.includes('->')) {
      names.add(line)
      continue
    }
    const boxes = chain(line)
    boxes.forEach(({ name, label }, i) => {
      names.add(name)
      const from = boxes[i - 1]?.name
      if (from === undefined || from === name) return
      const link = links.find((l) => l.from === from && l.to === name)
      if (!link) links.push({ from, to: name, ...(label ? { label } : {}) })
      else if (label) link.label ??= label
    })
  }
  if (!names.size) throw new Error('There are no boxes.')
  if (names.size > FLOW_LIMITS.boxes) throw new Error(`A flow takes at most ${FLOW_LIMITS.boxes} boxes.`)
  if (groups.length > FLOW_LIMITS.groups) throw new Error(`A flow takes at most ${FLOW_LIMITS.groups} groups.`)

  // A link back to a box that leads here would put the rows in a circle: it's drawn, but
  // doesn't count when placing the boxes.
  const forward = new Map<string, string[]>([...names].map((n) => [n, []]))
  const reaches = (from: string, to: string, seen = new Set<string>()): boolean =>
    from === to || forward.get(from)!.some((next) => !seen.has(next) && !!seen.add(next) && reaches(next, to, seen))
  for (const { from, to } of links) if (!reaches(to, from)) forward.get(from)!.push(to)

  // The longest way down decides the row. There are no circles left, so this settles.
  const row = new Map<string, number>([...names].map((n) => [n, 0]))
  for (let moved = true; moved; ) {
    moved = false
    for (const [from, next] of forward) {
      for (const to of next) {
        if (row.get(to)! > row.get(from)!) continue
        row.set(to, row.get(from)! + 1)
        moved = true
      }
    }
  }
  const rows: string[][] = []
  for (const name of names) (rows[row.get(name)!] ??= []).push(name)
  return { rows: rows.filter(Boolean), links, direction, shapes, groups }
}

export interface PlacedBox {
  name: string
  shape: FlowShape
  /** The middle of the box. */
  x: number
  y: number
  width: number
  height: number
  rank: number
}

export interface PlacedEdge {
  from: string
  to: string
  /** The line and its arrowhead. */
  path: string
  label?: { text: string; x: number; y: number; anchor: 'start' | 'middle'; room: number }
}

export interface FlowLayout {
  width: number
  height: number
  /** What was drawn: "right" falls back to "down" where there isn't room. */
  direction: 'down' | 'right'
  boxes: PlacedBox[]
  edges: PlacedEdge[]
  frames: { title: string; x: number; y: number; width: number; height: number }[]
}

const BOX_HEIGHT = 34
const DIAMOND_HEIGHT = 46
/** Room past the boxes for arrows that skip a rank or go back. */
const SIDE = 22
/** Inside a group's frame: around its boxes, and above them for the title. */
const PAD = 6
const HEAD = 20

/**
 * Where each box goes across the ranks, as a share of the room (0 to 1). Without groups a
 * rank spreads out evenly. With them, each group (and the ungrouped boxes) has a lane of
 * its own, so no frame can overlap another or take in a box that isn't its member.
 */
function lanes(flow: Flow) {
  const share = new Map<string, number>()
  if (!flow.groups.length) {
    for (const names of flow.rows) names.forEach((name, i) => share.set(name, (i + 0.5) / names.length))
    return { share, across: Math.max(...flow.rows.map((r) => r.length)) }
  }
  const groupOf = (name: string) => flow.groups.findIndex((g) => g.members.includes(name))
  const order = [...new Set(flow.rows.flat().map(groupOf))]
  const sizes = order.map((g) => Math.max(...flow.rows.map((r) => r.filter((n) => groupOf(n) === g).length)))
  const across = sizes.reduce((a, b) => a + b, 0)
  let start = 0
  order.forEach((g, lane) => {
    for (const names of flow.rows) {
      const mine = names.filter((n) => groupOf(n) === g)
      mine.forEach((name, i) => share.set(name, (start + (sizes[lane]! - mine.length) / 2 + i + 0.5) / across))
    }
    start += sizes[lane]!
  })
  return { share, across }
}

export function layoutFlow(flow: Flow, width: number): FlowLayout {
  const { share, across } = lanes(flow)
  const rankOf = new Map(flow.rows.flatMap((names, rank) => names.map((n) => [n, rank] as const)))
  const shape = (name: string) => flow.shapes.get(name) ?? 'box'
  const grouped = flow.groups.length > 0
  const diamonds = flow.rows.flat().some((n) => shape(n) === 'decision')
  const labelled = flow.links.some((l) => l.label)
  const tallest = diamonds ? DIAMOND_HEIGHT : BOX_HEIGHT
  const adjacent = (l: FlowLink) => rankOf.get(l.to)! === rankOf.get(l.from)! + 1
  const far = flow.links.some((l) => !adjacent(l))
  const ranks = flow.rows.length

  // Left to right, if every column gets a box wide enough to read.
  const longest = Math.max(0, ...flow.links.map((l) => l.label?.length ?? 0))
  const gapRight = labelled ? Math.min(100, Math.max(48, longest * 6.5 + 24)) : 28
  const edgePad = grouped ? PAD + 2 : 1
  const columnRoom = (width - edgePad * 2 - (ranks - 1) * gapRight) / ranks
  const right = flow.direction === 'right' && columnRoom >= 72

  const boxes = new Map<string, PlacedBox>()
  const place = (name: string, x: number, y: number, wide: number) =>
    boxes.set(name, { name, shape: shape(name), x, y, width: wide, height: shape(name) === 'decision' ? DIAMOND_HEIGHT : BOX_HEIGHT, rank: rankOf.get(name)! })

  let total: number
  let height: number
  /** The line arrows that aren't between neighbouring ranks run along. */
  let margin: number
  let rowStep = 0
  if (right) {
    const wide = Math.min(160, columnRoom)
    const content = edgePad * 2 + ranks * wide + (ranks - 1) * gapRight
    const left = edgePad + Math.max(0, (width - content) / 2)
    const top = grouped ? 8 : 0
    const lane = tallest + (grouped ? 34 : 20)
    for (const [name, at] of share) place(name, left + wide / 2 + rankOf.get(name)! * (wide + gapRight), top + at * across * lane, wide)
    total = Math.max(width, content)
    margin = top + across * lane + 6
    height = top + across * lane + (far ? SIDE : 0)
  } else {
    const side = far ? SIDE * 2 : 0
    const gap = grouped ? 18 : 12
    total = Math.max(width, across * (80 + gap) + side)
    const inner = total - side
    const wide = Math.min(190, inner / across - gap)
    rowStep = grouped ? 84 : labelled || diamonds ? 76 : 66
    const top = (grouped ? HEAD + 2 : 0) + 1
    for (const [name, at] of share) place(name, inner * at, top + tallest / 2 + rankOf.get(name)! * rowStep, wide)
    margin = inner + SIDE
    height = top + (ranks - 1) * rowStep + tallest + 1 + (grouped ? PAD + 1 : 0)
  }

  const edges: PlacedEdge[] = flow.links.map((link) => {
    const a = boxes.get(link.from)!
    const b = boxes.get(link.to)!
    // Where several arrows meet, their labels stay by the box each one leaves.
    const meet = flow.links.filter((l) => l.to === link.to).length > 1 && flow.links.filter((l) => l.from === link.from).length === 1
    const label = (x: number, y: number, room: number, anchor: 'start' | 'middle' = 'start') => (link.label ? { label: { text: link.label, x, y, anchor, room } } : {})
    const base = { from: link.from, to: link.to }
    if (right && adjacent(link)) {
      const [x1, x2] = [a.x + a.width / 2, b.x - b.width / 2]
      // With labels the line turns early, leaving the longer run for the words.
      const turn = x1 + (labelled ? 10 : (x2 - x1) / 2)
      const path = `M${x1} ${a.y}H${turn}V${b.y}H${x2}M${x2 - 6} ${b.y - 4}L${x2} ${b.y}L${x2 - 6} ${b.y + 4}`
      return { ...base, path, ...(meet ? label(x1 + 3, a.y - 5, x2 - x1 - 6) : label((turn + x2) / 2, b.y - 5, x2 - turn - 4, 'middle')) }
    }
    if (right) {
      const bx = b.x + (a.rank === b.rank ? 6 : 0)
      const end = b.y + b.height / 2
      const path = `M${a.x} ${a.y + a.height / 2}V${margin}H${bx}V${end}M${bx - 4} ${end + 6}L${bx} ${end}L${bx + 4} ${end + 6}`
      return { ...base, path, ...label((a.x + bx) / 2, margin - 4, Math.max(a.width, Math.abs(a.x - bx)), 'middle') }
    }
    if (adjacent(link)) {
      const [y1, y2] = [a.y + a.height / 2, b.y - b.height / 2]
      const mid = b.y - rowStep / 2
      const path = `M${a.x} ${y1}V${mid}H${b.x}V${y2}M${b.x - 4} ${y2 - 6}L${b.x} ${y2}L${b.x + 4} ${y2 - 6}`
      return { ...base, path, ...(meet ? label(a.x + 5, mid - 4, a.width / 2) : label(b.x + 5, mid + 13, b.width / 2)) }
    }
    // Out of the right side of one box, along the margin, into the right side of the other.
    const [start, end] = [a.x + a.width / 2, b.x + b.width / 2]
    const by = b.y + (a.rank === b.rank ? 6 : 0)
    const path = `M${start} ${a.y}H${margin}V${by}H${end}M${end + 6} ${by - 4}L${end} ${by}L${end + 6} ${by + 4}`
    return { ...base, path, ...label(start + 4, a.y - 4, 60) }
  })

  const frames = flow.groups.map((group) => {
    const mine = group.members.map((n) => boxes.get(n)!)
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

  return { width: total, height, direction: right ? 'right' : 'down', boxes: [...boxes.values()], edges, frames }
}
