// The `flow` block: boxes with arrows between them. The format and the layout are in
// flowModel.ts.

import { atWidth, clipText, el, svg } from './dom'
import { layoutFlow, type Flow, type PlacedBox } from './flowModel'
import type { HoverCard } from './hover'

/** Pointing at a box picks out it, its arrows and the boxes they lead to or come from. */
function pickOut(root: Element, flow: Flow, name: string | null) {
  const near = new Set([name, ...flow.links.flatMap((l) => (l.from === name ? [l.to] : l.to === name ? [l.from] : []))])
  root.querySelectorAll<SVGElement>('[data-node]').forEach((box) => box.classList.toggle('tkb-dim', name !== null && !near.has(box.dataset.node!)))
  root.querySelectorAll<SVGElement>('[data-from]').forEach((edge) => {
    const mine = edge.dataset.from === name || edge.dataset.to === name
    edge.classList.toggle('tkb-dim', name !== null && !mine)
    edge.classList.toggle('tkb-on', mine)
  })
}

function outline({ shape, x, y, width, height }: PlacedBox) {
  if (shape === 'decision') {
    return svg('polygon', { points: `${x},${y - height / 2} ${x + width / 2},${y} ${x},${y + height / 2} ${x - width / 2},${y}` })
  }
  return svg('rect', { x: x - width / 2, y: y - height / 2, width, height })
}

/** The box and where it leads, for a screen reader, which can't follow the arrows. */
function described(flow: Flow, box: PlacedBox) {
  const next = flow.links.filter((l) => l.from === box.name).map((l) => (l.label ? `${l.to} (${l.label})` : l.to))
  const kind = box.shape === 'box' ? '' : `, ${box.shape}`
  return `${box.name}${kind}${next.length ? `. Leads to ${next.join(', ')}` : ''}`
}

function draw(flow: Flow, width: number, tips?: HoverCard) {
  const layout = layoutFlow(flow, width)
  const root = svg('svg', { width: layout.width, height: layout.height, role: 'group', 'aria-label': 'flow diagram' })
  for (const edge of layout.edges) root.append(svg('path', { class: 'tkb-edge', d: edge.path, 'data-from': edge.from, 'data-to': edge.to }))
  // Frames come after the lines, so none strikes through a group's title.
  for (const frame of layout.frames) {
    const group = svg(
      'g',
      { class: 'tkb-group' },
      svg('rect', { x: frame.x, y: frame.y, width: frame.width, height: frame.height }),
      svg('text', { x: frame.x + 8, y: frame.y + 13 }, clipText(frame.title, frame.width - 12)),
    )
    group.dataset.tkPart = 'chat.block.group'
    root.append(group)
  }
  // Labels go over every line, so none is struck through by a later one.
  for (const { from, to, label } of layout.edges) {
    if (!label) continue
    root.append(svg('text', { class: 'tkb-edge-label', x: label.x, y: label.y, 'text-anchor': label.anchor, 'data-from': from, 'data-to': to }, clipText(label.text, label.room)))
  }
  for (const box of layout.boxes) {
    const { name, shape, x, y } = box
    // A diamond has less room for words than a box as wide.
    const label = clipText(name, shape === 'decision' ? box.width * 0.7 : box.width - 10)
    const node = svg(
      'g',
      { class: `tkb-node tkb-${shape}`, tabindex: 0, 'data-node': name, 'data-tk-kind': shape, 'aria-label': described(flow, box) },
      outline(box),
      svg('text', { x, y: y + 4, 'text-anchor': 'middle' }, label),
    )
    node.dataset.tkPart = 'chat.block.node'
    // The hover card is only for a name that had to be cut short.
    const on = (point?: { x: number; y: number }) => {
      pickOut(root, flow, name)
      if (label !== name) tips?.show(point ?? { x: node.getBoundingClientRect().right, y: node.getBoundingClientRect().top }, { rows: [{ label: name }] })
    }
    const off = () => {
      pickOut(root, flow, null)
      tips?.hide()
    }
    node.addEventListener('pointerenter', (e) => on({ x: e.clientX, y: e.clientY }))
    node.addEventListener('focus', () => on())
    node.addEventListener('pointerleave', off)
    node.addEventListener('blur', off)
    root.append(node)
  }
  return root
}

export function drawFlow(host: HTMLElement, flow: Flow, tips?: HoverCard) {
  const area = el('div', { class: 'tkb-plot' })
  host.append(area)
  return atWidth(area, (width) => {
    tips?.hide()
    return [draw(flow, width, tips)]
  })
}
