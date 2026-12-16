// The `flow` block: boxes with arrows between them. The format is in flowModel.ts and where
// everything goes in flowLayout.ts. A box can be dragged within its rank, which is kept.

import { cardIcon } from './cardIcons'
import { atWidth, clipText, el, iconButton, svg } from './dom'
import { DASHES, layoutFlow, roundCorners, type FlowLayout, type PlacedBox, type PlacedEdge, type Pins } from './flowLayout'
import type { Flow } from './flowModel'
import type { HoverCard } from './hover'
import { boxPosition, looksFor, type StyleRule } from './styling'

type State = { get(): unknown; set(value: unknown): void }

/** The moved boxes kept for this card, checked, since it was stored. */
function readPins(flow: Flow, kept: unknown): Pins {
  const stored = (kept as { pins?: unknown } | null)?.pins
  const names = new Set(flow.rows.flat())
  return Object.fromEntries(Object.entries(stored && typeof stored === 'object' ? stored : {}).filter(([name, at]) => names.has(name) && typeof at === 'number' && at >= 0 && at <= 1)) as Pins
}

/** Pointing at a box picks out it, its arrows and the boxes they lead to or come from. */
function pickOut(root: Element, flow: Flow, name: string | null) {
  const near = new Set([name, ...flow.links.flatMap((l) => (l.from === name ? [l.to] : l.to === name ? [l.from] : []))])
  // A marker lights up with either end of the line it stands for.
  root.querySelectorAll<SVGElement>('[data-node]').forEach((box) => {
    const marker = box.dataset.jump !== undefined && (box.dataset.jump === name || box.dataset.after === name)
    box.classList.toggle('tkb-dim', name !== null && !marker && !near.has(box.dataset.node!))
  })
  root.querySelectorAll<SVGElement>('[data-from]').forEach((edge) => {
    const mine = edge.dataset.from === name || edge.dataset.to === name
    edge.classList.toggle('tkb-dim', name !== null && !mine)
    edge.classList.toggle('tkb-on', mine)
  })
}

function outline({ shape, x, y, width, height }: PlacedBox, asked?: string) {
  const [left, right, top, bottom] = [x - width / 2, x + width / 2, y - height / 2, y + height / 2]
  const points = (...at: [number, number][]) => svg('polygon', { points: at.map((p) => p.join(',')).join(' ') })
  if (asked === 'ellipse') return svg('ellipse', { cx: x, cy: y, rx: width / 2, ry: height / 2 })
  if (asked === 'hexagon') return points([left + 10, top], [right - 10, top], [right, y], [right - 10, bottom], [left + 10, bottom], [left, y])
  if (asked === 'slant') return points([left + 10, top], [right, top], [right - 10, bottom], [left, bottom])
  if (shape === 'decision') return points([x, top], [right, y], [x, bottom], [left, y])
  return svg('rect', { x: x - width / 2, y: y - height / 2, width, height })
}

/** The box and where it leads, for a screen reader, which can't follow the arrows. */
function described(flow: Flow, box: PlacedBox) {
  const next = flow.links.filter((l) => l.from === box.name).map((l) => (l.label ? `${l.to} (${l.label})` : l.to))
  const kind = box.shape === 'box' ? '' : `, ${box.shape}`
  return `${box.name}${kind}${next.length ? `. Leads to ${next.join(', ')}` : ''}`
}

/** Pointing at a line picks it out, with the boxes at its ends, and says what it is. */
function pointedAt(root: SVGSVGElement, line: SVGElement, edge: PlacedEdge, tips?: HoverCard) {
  const off = () => {
    root.querySelectorAll<SVGElement>('.tkb-dim').forEach((n) => n.classList.remove('tkb-dim'))
    root.querySelectorAll<SVGElement>('.tkb-on').forEach((n) => n.classList.remove('tkb-on'))
    tips?.hide()
  }
  line.addEventListener('pointerenter', (e) => {
    root.querySelectorAll<SVGElement>('[data-node]').forEach((n) => n.classList.toggle('tkb-dim', n.dataset.node !== edge.from && n.dataset.node !== edge.to))
    root.querySelectorAll<SVGElement>('[data-from]').forEach((n) => {
      const mine = n.dataset.from === edge.from && n.dataset.to === edge.to
      n.classList.toggle('tkb-dim', !mine)
      n.classList.toggle('tkb-on', mine)
    })
    tips?.show({ x: e.clientX, y: e.clientY }, { title: edge.text, rows: [{ label: `${edge.from} ${edge.both ? '↔' : '→'} ${edge.to}` }] })
  })
  line.addEventListener('pointerleave', off)
}

function draw(flow: Flow, layout: FlowLayout, tips?: HoverCard, drag?: (node: SVGGElement, box: PlacedBox) => void, rules?: StyleRule[]) {
  const root = svg('svg', { width: layout.width, height: layout.height, role: 'group', 'aria-label': 'flow diagram' })
  // A group has a color of its own (the chart palette, in turn): its frame, its boxes and the
  // lines leaving them wear it, so a path can be followed from lane to lane.
  const hueOf = (name: string) => {
    const i = flow.groups.findIndex((g) => g.members.includes(name))
    return i < 0 ? {} : { style: `--tkb-hue: var(--tk-chart-${(i % 8) + 1})` }
  }
  const hued = (name: string, base: string) => (hueOf(name).style ? `${base} tkb-hued` : base)
  for (const edge of layout.edges) {
    const ends = { 'data-from': edge.from, 'data-to': edge.to, ...hueOf(edge.from) }
    const dashes = edge.style ? { 'stroke-dasharray': DASHES[edge.style]! } : {}
    const line = hued(edge.from, edge.main ? 'tkb-edge tkb-main' : 'tkb-edge')
    const path = 'curved' in looksFor(rules, 'line', edge.from, edge.to) ? roundCorners(edge.path) : edge.path
    root.append(svg('path', { class: line, d: path, ...dashes, ...ends }), svg('path', { class: `${line} tkb-head`, d: edge.head, ...ends }))
    if (edge.tail) root.append(svg('path', { class: `${line} tkb-head`, d: edge.tail, ...ends }))
    // A wide unseen copy, so a thin line is easy to point at.
    const reach = svg('path', { class: 'tkb-edge-reach', d: path })
    pointedAt(root, reach, edge, tips)
    root.append(reach)
  }
  // Frames come after the lines, so none strikes through a group's title.
  for (const frame of layout.frames) {
    const group = svg(
      'g',
      { class: 'tkb-group tkb-hued', style: `--tkb-hue: var(--tk-chart-${(frame.group % 8) + 1})` },
      svg('rect', { x: frame.x, y: frame.y, width: frame.width, height: frame.height }),
      svg('text', { x: frame.x + 8, y: frame.y + 13 }, clipText(frame.title, frame.width - 12)),
    )
    group.dataset.tkPart = 'chat.block.group'
    root.append(group)
  }
  // Labels go over every line, so none is struck through by a later one.
  for (const { from, to, text, label } of layout.edges) {
    if (!label) continue
    // A long label is broken in two lines, each its own tspan from the same x.
    const words = (label.lines ?? [text!]).map((line, i) => svg('tspan', i ? { x: label.x, dy: 12 } : {}, line))
    root.append(svg('text', { class: hued(from, 'tkb-edge-label'), ...hueOf(from), x: label.x, y: label.y, 'text-anchor': label.anchor, 'data-from': from, 'data-to': to }, ...words))
  }
  for (const box of layout.boxes) {
    const { name, shape, x, y, lines, cut } = box
    if (box.jump !== undefined) {
      root.append(marker(root, flow, box, layout, tips))
      continue
    }
    const look = looksFor(rules, 'box', name)
    // An icon sits left of the name, which moves over to make room.
    const middle = look.icon ? x + 8 : x
    const words = svg('text', { 'text-anchor': 'middle' }, ...lines.map((line, i) => svg('tspan', { x: middle, y: y + 4 + (i - (lines.length - 1) / 2) * 13 }, line)))
    const longest = Math.max(...lines.map((line) => line.length)) * 6.8
    const node = svg(
      'g',
      { class: hued(name, `tkb-node tkb-${shape}`), ...hueOf(name), tabindex: 0, 'data-node': name, 'data-tk-kind': shape, 'aria-label': described(flow, box) },
      outline(box, look.shape),
      words,
      ...(look.icon ? [cardIcon(look.icon, 13, middle - longest / 2 - 11, y)] : []),
    )
    node.dataset.tkPart = 'chat.block.node'
    // The hover card is for what the drawing couldn't fit: a cut name, or a label of its lines.
    const hidden = layout.edges.filter((e) => e.text && !e.label && !e.style && (e.from === name || e.to === name))
    const on = (point?: { x: number; y: number }) => {
      pickOut(root, flow, name)
      if (!cut && !hidden.length) return
      const rows = hidden.map((e) => ({ label: `${e.from} → ${e.to}`, value: e.text }))
      tips?.show(point ?? { x: node.getBoundingClientRect().right, y: node.getBoundingClientRect().top }, { title: name, rows })
    }
    const off = () => {
      pickOut(root, flow, null)
      tips?.hide()
    }
    node.addEventListener('pointerenter', (e) => on({ x: e.clientX, y: e.clientY }))
    node.addEventListener('focus', () => on())
    node.addEventListener('pointerleave', off)
    node.addEventListener('blur', off)
    drag?.(node, box)
    root.append(node)
  }
  return root
}

/** Stands in for a long line: names where it goes, and takes you there. */
function marker(root: SVGSVGElement, flow: Flow, box: PlacedBox, layout: FlowLayout, tips?: HoverCard) {
  const to = box.jump!
  const after = layout.edges.find((e) => e.into === box.name)!.from
  const node = svg(
    'g',
    { class: 'tkb-node tkb-jump', tabindex: 0, role: 'button', 'data-node': box.name, 'data-jump': to, 'data-after': after, 'aria-label': `Continues at ${to}` },
    outline(box),
    svg('text', { x: box.x, y: box.y + 4, 'text-anchor': 'middle' }, box.lines[0]!),
  )
  node.dataset.tkPart = 'chat.block.node'
  const target = () => [...root.querySelectorAll<SVGGElement>('[data-node]')].find((n) => n.dataset.node === to)
  const on = () => {
    pickOut(root, flow, to)
    if (box.cut) tips?.show({ x: node.getBoundingClientRect().right, y: node.getBoundingClientRect().top }, { rows: [{ label: `Continues at ${to}` }] })
  }
  const off = () => {
    pickOut(root, flow, null)
    tips?.hide()
  }
  const go = () => {
    target()?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    target()?.focus({ preventScroll: true })
  }
  node.addEventListener('pointerenter', on)
  node.addEventListener('focus', on)
  node.addEventListener('pointerleave', off)
  node.addEventListener('blur', off)
  node.addEventListener('click', go)
  node.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    go()
  })
  return node
}

/** The kinds of line a repeated label became. */
function legend(layout: FlowLayout) {
  const sample = (style: number) => svg('svg', { class: 'tkb-line-key', width: 22, height: 8, 'aria-hidden': 'true' }, svg('path', { d: 'M0 4H22', 'stroke-dasharray': DASHES[style]! }))
  return el('div', { class: 'tkb-legend' }, ...layout.legend.map(({ text, style }) => el('span', {}, sample(style), text)))
}

/** Each box with where it leads, for a card too narrow for the drawing. */
function list(flow: Flow) {
  const rows = flow.rows.flat().map((name) => {
    const out = flow.links.filter((l) => l.from === name)
    const links = out.map((l) => el('li', {}, '→ ', el('span', {}, l.to), ...(l.label ? [el('small', {}, l.label)] : [])))
    const group = flow.groups.find((g) => g.members.includes(name))
    const row = el('li', { 'data-node': name }, el('b', {}, name), ...(group ? [el('small', {}, group.title)] : []), ...(links.length ? [el('ul', {}, ...links)] : []))
    row.dataset.tkPart = 'chat.block.node'
    return row
  })
  return el('ul', { class: 'tkb-flow-list', 'aria-label': 'flow diagram' }, ...rows)
}

/** The diagram with what the style lines change about its layout: diamonds and icons. */
function dressed(flow: Flow, rules?: StyleRule[]): Flow {
  if (!rules?.length) return flow
  const shapes = new Map(flow.shapes)
  const icons = new Set<string>()
  for (const name of flow.rows.flat()) {
    const look = looksFor(rules, 'box', name)
    if (look.shape === 'diamond') shapes.set(name, 'decision')
    if (look.icon) icons.add(name)
  }
  return { ...flow, shapes, icons }
}

export function drawFlow(host: HTMLElement, written: Flow, tips?: HoverCard, state?: State, rules?: StyleRule[]) {
  const flow = dressed(written, rules)
  /** Where the style lines put boxes; what the user dragged wins. */
  const asked: Pins = Object.fromEntries(
    flow.rows.flat().flatMap((name) => {
      const at = looksFor(rules, 'box', name).position
      return at ? [[name, boxPosition(at)]] : []
    }),
  )
  const area = el('div', { class: 'tkb-plot' })
  const reset = iconButton('Reset layout', 'rewind', 'tkb-flow-reset')
  host.append(area, reset)

  let pins = readPins(flow, state?.get())
  let wide = 600
  let layout: FlowLayout
  /** The box being dragged, by name: the drawing is replaced under the pointer. */
  let dragging: { name: string; from: number; at: number; moved: boolean } | null = null

  function paint(width: number) {
    wide = width
    layout = layoutFlow(flow, width, { ...asked, ...pins })
    reset.hidden = !Object.keys(pins).length
    if (layout.list) return [list(flow)]
    return [...(layout.legend.length ? [legend(layout)] : []), draw(flow, layout, tips, drag, rules)]
  }
  const redraw = () => area.replaceChildren(...paint(wide))

  function drag(node: SVGGElement, box: PlacedBox) {
    node.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      const down = layout.direction === 'down'
      dragging = { name: box.name, from: down ? e.clientX : e.clientY, at: down ? box.x : box.y, moved: false }
      e.preventDefault()
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', drop)
    })
  }
  function move(e: PointerEvent) {
    if (!dragging) return
    const down = layout.direction === 'down'
    const by = (down ? e.clientX : e.clientY) - dragging.from
    if (!dragging.moved && Math.abs(by) < 4) return
    dragging.moved = true
    tips?.hide()
    pins = { ...pins, [dragging.name]: Math.min(1, Math.max(0, (dragging.at + by) / (down ? layout.width : layout.height))) }
    redraw()
  }
  function drop() {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', drop)
    if (dragging?.moved) state?.set({ pins })
    dragging = null
  }
  reset.addEventListener('click', () => {
    pins = {}
    state?.set(null)
    redraw()
  })

  const stop = atWidth(area, (width) => {
    tips?.hide()
    return paint(width)
  })
  return () => {
    drop()
    stop()
  }
}
