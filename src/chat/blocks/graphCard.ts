// The `graph` block: a network, with no top or bottom. The format and where everything goes
// are in graphLayout.ts. Pointing at a node (or tabbing to it) picks out its links and
// neighbours, and a node can be dragged, which is kept.

import { cardIcon } from './cardIcons'
import { atWidth, el, svg } from './dom'
import { DASHES } from './flowLayout'
import { LABEL_HEIGHT, labelWidth, layoutGraph, NAME_CHAR, parseGraph, within, type Graph, type GraphEdge, type GraphLayout, type GraphLink, type GraphNode } from './graphLayout'
import type { HoverCard } from './hover'
import type { BuiltInContext } from './nextCard'
import { looksFor, type StyleRule } from './styling'

type Pins = Record<string, [number, number]>

/** The moved nodes kept for this card, checked, since it was stored. */
function readPins(graph: Graph, kept: unknown): Pins {
  const stored = (kept as { pins?: unknown } | null)?.pins
  const names = new Set(graph.nodes)
  const fine = (at: unknown) => Array.isArray(at) && at.length === 2 && at.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)
  return Object.fromEntries(Object.entries(stored && typeof stored === 'object' ? stored : {}).filter(([name, at]) => names.has(name) && fine(at))) as Pins
}

const sign = ({ arrows }: GraphLink) => (arrows === 'to' ? '→' : arrows === 'both' ? '↔' : '—')
const saidAs = (link: GraphLink) => `${link.from} ${sign(link)} ${link.to}`

/** A link as seen from one of its ends. */
function from(link: GraphLink, name: string) {
  const out = link.from === name
  const other = out ? link.to : link.from
  const mark = link.arrows === 'to' ? (out ? '→' : '←') : sign(link)
  const words = link.arrows === 'to' ? (out ? 'to' : 'from') : link.arrows === 'both' ? 'both ways with' : 'with'
  return { other, mark, words: `${words} ${other}${link.label ? ` (${link.label})` : ''}` }
}

/** For a screen reader, which can't follow the lines. */
function described(graph: Graph, name: string) {
  const links = graph.links.filter((l) => l.from === name || l.to === name).map((l) => from(l, name).words)
  return links.length ? `${name}. Linked ${links.join(', ')}` : `${name}. No links`
}

/** Pick out a node (or one line's two) with its links and neighbours, and dim the rest. */
function pickOut(root: Element, mine: ((link: { from: string; to: string }) => boolean) | null, near: Set<string>) {
  root.querySelectorAll<SVGElement>('[data-node]').forEach((n) => n.classList.toggle('tkb-dim', !!mine && !near.has(n.dataset.node!)))
  root.querySelectorAll<SVGElement>('[data-from]').forEach((n) => {
    const on = !!mine && mine({ from: n.dataset.from!, to: n.dataset.to! })
    n.classList.toggle('tkb-dim', !!mine && !on)
    n.classList.toggle('tkb-on', on)
  })
}

function pickNode(root: Element, graph: Graph, name: string | null) {
  if (name === null) return pickOut(root, null, new Set())
  const near = new Set([name, ...graph.links.flatMap((l) => (l.from === name ? [l.to] : l.to === name ? [l.from] : []))])
  pickOut(root, (l) => l.from === name || l.to === name, near)
}

function outline({ shape, x, y, width, height }: GraphNode) {
  const [left, right, top, bottom] = [x - width / 2, x + width / 2, y - height / 2, y + height / 2]
  const points = (...at: [number, number][]) => svg('polygon', { points: at.map((p) => p.join(',')).join(' ') })
  if (shape === 'ellipse') return svg('ellipse', { cx: x, cy: y, rx: width / 2, ry: height / 2 })
  if (shape === 'hexagon') return points([left + 10, top], [right - 10, top], [right, y], [right - 10, bottom], [left + 10, bottom], [left, y])
  if (shape === 'slant') return points([left + 10, top], [right, top], [right - 10, bottom], [left, bottom])
  if (shape === 'diamond') return points([x, top], [right, y], [x, bottom], [left, y])
  return svg('rect', { x: left, y: top, width, height })
}

/** The nearest node that way, for the arrow keys. */
function beside(nodes: GraphNode[], at: GraphNode, key: string) {
  const [dx, dy] = key === 'ArrowLeft' ? [-1, 0] : key === 'ArrowRight' ? [1, 0] : key === 'ArrowUp' ? [0, -1] : [0, 1]
  let best: GraphNode | undefined
  let least = Infinity
  for (const node of nodes) {
    const along = (node.x - at.x) * dx + (node.y - at.y) * dy
    if (along <= 0) continue
    const off = Math.abs((node.x - at.x) * dy) + Math.abs((node.y - at.y) * dx)
    if (along + off * 2 < least) (least = along + off * 2), (best = node)
  }
  return best
}

function draw(graph: Graph, layout: GraphLayout, tips?: HoverCard, drag?: (node: SVGGElement, box: GraphNode) => void, rules?: StyleRule[]) {
  const root = svg('svg', { class: 'tkb-graph', width: layout.width, height: layout.height, role: 'group', 'aria-label': `Network diagram of ${graph.nodes.length} nodes and ${graph.links.length} links` })
  const ends = (e: { from: string; to: string }) => ({ 'data-from': e.from, 'data-to': e.to })
  const dashes = (e: GraphEdge) => (e.style ? { 'stroke-dasharray': DASHES[e.style]! } : {})

  /** Pointing at a line picks it out, with the nodes at its ends, and says what it is. */
  const reach = (edge: GraphEdge) => {
    const path = svg('path', { class: 'tkb-edge-reach', d: edge.path })
    path.addEventListener('pointerenter', (e) => {
      pickOut(root, (l) => l.from === edge.from && l.to === edge.to, new Set([edge.from, edge.to]))
      tips?.show({ x: e.clientX, y: e.clientY }, { title: edge.label, rows: [{ label: saidAs(edge) }] })
    })
    path.addEventListener('pointerleave', () => {
      pickNode(root, graph, null)
      tips?.hide()
    })
    return path
  }
  for (const edge of layout.edges) root.append(svg('path', { class: 'tkb-edge tkb-graph-edge', d: edge.path, ...dashes(edge), ...ends(edge) }), reach(edge))
  // Where two lines cross, one is drawn over a small break in the other, so neither looks joined.
  for (const bridge of layout.bridges) {
    const edge = layout.edges.find((e) => e.from === bridge.from && e.to === bridge.to)!
    root.append(svg('path', { class: 'tkb-graph-gap', d: bridge.path }), svg('path', { class: 'tkb-edge tkb-graph-edge', d: bridge.path, ...ends(bridge), ...(edge.style ? { 'stroke-dasharray': DASHES[edge.style]! } : {}) }))
  }
  for (const edge of layout.edges) if (edge.head) root.append(svg('path', { class: 'tkb-edge tkb-head tkb-graph-edge', d: edge.head, ...ends(edge) }))
  for (const edge of layout.edges) {
    if (!edge.at) continue
    const wide = labelWidth(edge.label!)
    const { x, y } = edge.at
    root.append(
      svg(
        'g',
        { class: 'tkb-edge-label tkb-graph-label', ...ends(edge) },
        svg('rect', { x: x - wide / 2, y: y - LABEL_HEIGHT / 2, width: wide, height: LABEL_HEIGHT, rx: 4 }),
        svg('text', { x, y: y + 4, 'text-anchor': 'middle' }, edge.label!),
      ),
    )
  }

  const drawn = new Map<string, SVGGElement>()
  // In reading order, so Tab goes across the picture and down.
  for (const box of [...layout.nodes].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const { name, x, y, lines, cut, shape } = box
    const look = looksFor(rules, 'box', name)
    // An icon sits left of the name, which moves over to make room.
    const middle = look.icon ? x + 8 : x
    const words = svg('text', { 'text-anchor': 'middle' }, ...lines.map((line, i) => svg('tspan', { x: middle, y: y + 4 + (i - (lines.length - 1) / 2) * 13 }, line)))
    const longest = Math.max(...lines.map((line) => line.length)) * NAME_CHAR
    const node = svg(
      'g',
      { class: 'tkb-node tkb-graph-node', tabindex: 0, role: 'img', 'data-node': name, 'data-tk-kind': shape, 'aria-label': described(graph, name) },
      outline(box),
      words,
      ...(look.icon ? [cardIcon(look.icon, 13, middle - longest / 2 - 11, y)] : []),
    )
    node.dataset.tkPart = 'chat.block.node'
    // The hover card is for what the drawing couldn't fit: a cut name, or labels with no place.
    const hidden = layout.edges.filter((e) => e.label && !e.at && !e.style && (e.from === name || e.to === name))
    const on = (point?: { x: number; y: number }) => {
      pickNode(root, graph, name)
      if (!cut && !hidden.length) return
      const rows = hidden.map((e) => ({ label: `${from(e, name).mark} ${from(e, name).other}`, value: e.label }))
      tips?.show(point ?? { x: node.getBoundingClientRect().right, y: node.getBoundingClientRect().top }, { title: name, rows })
    }
    const off = () => {
      pickNode(root, graph, null)
      tips?.hide()
    }
    node.addEventListener('pointerenter', (e) => on({ x: e.clientX, y: e.clientY }))
    node.addEventListener('focus', () => on())
    node.addEventListener('pointerleave', off)
    node.addEventListener('blur', off)
    node.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') return node.blur()
      if (!e.key.startsWith('Arrow') || e.altKey || e.ctrlKey || e.metaKey) return
      const next = beside(layout.nodes, box, e.key)
      if (!next) return
      e.preventDefault()
      drawn.get(next.name)!.focus()
    })
    drag?.(node, box)
    drawn.set(name, node)
    root.append(node)
  }
  return root
}

/** The kinds of line a repeated label became. */
function legend(layout: GraphLayout) {
  const sample = (style: number) => svg('svg', { class: 'tkb-line-key', width: 22, height: 8, 'aria-hidden': 'true' }, svg('path', { d: 'M0 4H22', 'stroke-dasharray': DASHES[style]! }))
  return el('div', { class: 'tkb-legend' }, ...layout.legend.map(({ text, style }) => el('span', {}, sample(style), text)))
}

/** Each node with its links, for a card too narrow for the drawing. */
function list(graph: Graph) {
  const rows = graph.nodes.map((name) => {
    const links = graph.links
      .filter((l) => l.from === name || l.to === name)
      .map((l) => {
        const { other, mark } = from(l, name)
        return el('li', {}, `${mark} `, el('span', {}, other), ...(l.label ? [el('small', {}, l.label)] : []))
      })
    const row = el('li', { 'data-node': name }, el('b', {}, name), ...(links.length ? [el('ul', {}, ...links)] : []))
    row.dataset.tkPart = 'chat.block.node'
    return row
  })
  return el('ul', { class: 'tkb-graph-list', 'aria-label': 'Network' }, ...rows)
}

export function drawGraph(host: HTMLElement, block: BuiltInContext) {
  const graph = parseGraph(block.source)
  const { hoverCard: tips, state, looks: rules } = block
  const shapes = new Map<string, string>()
  const icons = new Set<string>()
  for (const name of graph.nodes) {
    const look = looksFor(rules, 'box', name)
    if (look.shape) shapes.set(name, look.shape)
    if (look.icon) icons.add(name)
  }

  const area = el('div', { class: 'tkb-plot tkb-graph-plot' })
  const reset = el('button', { type: 'button', class: 'tk-button tkb-graph-reset' }, 'Reset layout')
  host.append(area, reset)

  let pins = readPins(graph, state?.get())
  let wide = 600
  let layout: GraphLayout
  /** The node being dragged, by name: the drawing is replaced under the pointer. */
  let dragging: { name: string; px: number; py: number; x: number; y: number; moved: boolean } | null = null

  function paint(width: number) {
    wide = width
    layout = layoutGraph(graph, width, { pins, shapes, icons })
    reset.hidden = !Object.keys(pins).length
    // A moved node can leave no way round it: keep the drawing, so it can be moved back.
    if (layout.list && !Object.keys(pins).length) return [list(graph)]
    return [...(layout.legend.length ? [legend(layout)] : []), draw(graph, layout, tips, drag, rules)]
  }
  const redraw = () => area.replaceChildren(...paint(wide))

  function drag(node: SVGGElement, box: GraphNode) {
    node.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      dragging = { name: box.name, px: e.clientX, py: e.clientY, x: box.x, y: box.y, moved: false }
      e.preventDefault()
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', drop)
    })
  }
  function move(e: PointerEvent) {
    if (!dragging) return
    const [dx, dy] = [e.clientX - dragging.px, e.clientY - dragging.py]
    if (!dragging.moved && Math.hypot(dx, dy) < 4) return
    dragging.moved = true
    tips?.hide()
    const box = layout.nodes.find((n) => n.name === dragging!.name)!
    const to = within(box, dragging.x + dx, dragging.y + dy, layout.width)
    // It stays where it was rather than cover another.
    const covers = layout.nodes.some((o) => o !== box && Math.abs(o.x - to.x) < (o.width + box.width) / 2 + 8 && Math.abs(o.y - to.y) < (o.height + box.height) / 2 + 8)
    if (covers) return
    // The first move pins every node, so the others don't jump about.
    const held = Object.fromEntries(layout.nodes.map((n) => [n.name, [n.x / layout.width, n.y] as [number, number]]))
    pins = { ...held, [dragging.name]: [to.x / layout.width, to.y] }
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
