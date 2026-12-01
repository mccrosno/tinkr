// Layouts saved while Tinkr docked with dockview (up to 0.4): the user's own in
// layouts.json, and presets plugins registered. This turns one into Tinkr's format
// (saved.ts), which then checks it. Dockview's format was a grid of branches, alternating
// between side by side and stacked, with every size in pixels.

import type { KnownPanel, SavedLayout } from './saved'

type Json = Record<string, any>

const SIDES: Record<string, string> = { left: 'left', right: 'right', above: 'top', below: 'bottom' }

/** Does this panel keep its length (a sidebar or a bottom panel), rather than share the room? */
const keepsSize = (id: string, known: KnownPanel) => id !== 'editor' && ['left', 'right', 'bottom'].includes(known(id)?.location ?? '')

export function fromDockview(saved: Json, known: KnownPanel): SavedLayout {
  const panelsOf = (node: Json): string[] => (node.type === 'branch' ? node.data.flatMap(panelsOf) : node.data.views)

  // `direction` is the way a branch runs. `size` is along its parent, which is `room`
  // long; the branch itself is `length` long.
  const convert = (node: Json, direction: 'row' | 'column', room: number, length: number): Json => {
    const panels: string[] = panelsOf(node)
    const fixed = panels.every((id) => keepsSize(id, known))
    // Dockview could save a hidden card as longer than the whole window; restored like
    // that it would crush its neighbors, so it gets a third of the room instead.
    const px = node.visible === false && room > 0 && node.size > (room * 2) / 3 ? Math.round(room / 3) : node.size
    const size = !(node.size > 0) ? {} : fixed ? { px } : { weight: node.size }
    if (node.type !== 'branch') {
      return { tabs: panels, front: node.data.activeView, ...size, ...(node.visible === false ? { hidden: true } : {}) }
    }
    const inside = direction === 'row' ? 'column' : 'row'
    return { direction, children: node.data.map((c: Json) => convert(c, inside, length, node.size)), ...size }
  }

  const { root, orientation, width, height } = saved.grid
  const direction = orientation === 'VERTICAL' ? 'column' : 'row'
  const places = Object.entries<Json>(saved.tinkrPlaces ?? {}).map(([id, place]) => {
    const side = SIDES[place.side?.direction]
    const length = side === 'left' || side === 'right' ? place.width : place.height
    return [
      id,
      {
        mates: place.mates,
        ...(side ? { side, beside: place.side.panel ? [place.side.panel] : [] } : {}),
        ...(side && length > 0 && keepsSize(id, known) ? { size: { px: length } } : {}),
      },
    ]
  })
  // An empty dock is a branch with nothing in it.
  const empty = root.type === 'branch' && !root.data.length
  return {
    tinkrLayout: 1,
    root: empty ? null : convert(root, direction, 0, direction === 'row' ? width : height),
    places: Object.fromEntries(places),
  }
}
