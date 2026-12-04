// The `flow` block: boxes in rows with arrows between them.

import type { Flow } from './parse'
import { atWidth, clipText, el, svg } from './dom'

const BOX_HEIGHT = 34
const ROW = 66
const GAP = 12
/** Room at the right for arrows that skip rows or go back up. */
const SIDE = 22

function draw(flow: Flow, width: number) {
  const across = Math.max(...flow.rows.map((r) => r.length))
  const place = new Map<string, { x: number; y: number; row: number }>()
  const rowOf = new Map(flow.rows.flatMap((names, row) => names.map((n) => [n, row] as const)))
  const far = flow.links.some((l) => rowOf.get(l.to)! !== rowOf.get(l.from)! + 1)
  const side = far ? SIDE * 2 : 0
  const total = Math.max(width, across * (80 + GAP) + side)
  const inner = total - side
  const box = Math.min(190, inner / across - GAP)
  flow.rows.forEach((names, row) => names.forEach((name, i) => place.set(name, { x: (inner * (i + 0.5)) / names.length, y: row * ROW + 1, row })))

  const height = (flow.rows.length - 1) * ROW + BOX_HEIGHT + 2
  const root = svg('svg', { width: total, height, role: 'img', 'aria-label': 'flow diagram' })
  for (const { from, to } of flow.links) {
    const a = place.get(from)!
    const b = place.get(to)!
    let path: string
    if (b.row === a.row + 1) {
      const mid = b.y - (ROW - BOX_HEIGHT) / 2
      path = `M${a.x} ${a.y + BOX_HEIGHT}V${mid}H${b.x}V${b.y}M${b.x - 4} ${b.y - 6}L${b.x} ${b.y}L${b.x + 4} ${b.y - 6}`
    } else {
      // Out of the right side of one box, along the margin, into the right side of the other.
      const edge = inner + SIDE
      const [ay, by] = [a.y + BOX_HEIGHT / 2, b.y + BOX_HEIGHT / 2 + (a.row === b.row ? 6 : 0)]
      const end = b.x + box / 2
      path = `M${a.x + box / 2} ${ay}H${edge}V${by}H${end}M${end + 6} ${by - 4}L${end} ${by}L${end + 6} ${by + 4}`
    }
    root.append(svg('path', { class: 'tkb-edge', d: path }, svg('title', {}, `${from} → ${to}`)))
  }
  for (const [name, { x, y }] of place) {
    root.append(
      svg(
        'g',
        { class: 'tkb-node' },
        svg('title', {}, name),
        svg('rect', { x: x - box / 2, y, width: box, height: BOX_HEIGHT }),
        svg('text', { x, y: y + 21, 'text-anchor': 'middle' }, clipText(name, box - 10)),
      ),
    )
  }
  return root
}

export function drawFlow(host: HTMLElement, flow: Flow) {
  const area = el('div', { class: 'tkb-plot' })
  host.append(area)
  return atWidth(area, (width) => [draw(flow, width)])
}
