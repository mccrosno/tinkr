// A layout as JSON: what's kept in layouts.json, what plugins register as presets, and
// what "Layout: copy as JSON" gives. It's the tree (tree.ts) without the ids, so it can
// be written by hand:
//
//   { "tinkrLayout": 1, "root": { "direction": "row", "children": [
//       { "tabs": ["chats", "files"], "px": 240 },
//       { "tabs": ["chat"] } ] } }
//
// Whatever comes in is checked: it may be hand-edited, from a plugin, or from before
// Tinkr had its own dock (legacy.ts).

import { fromDockview } from './legacy'
import { card, isRow, normalize, row, type Node, type PanelId, type Side, type Sized, type Size } from './tree'

/** Where a closed panel was, so showing it again can put it back there. */
export interface Place {
  /** The panels it shared its card with. */
  mates: PanelId[]
  /** Which side it was on, of the panels in `beside` (none = along the dock's edge). */
  side?: Side
  beside?: PanelId[]
  size?: Size
  /** What the one neighbor took, in a row that went away when this panel closed. */
  besideSize?: Sized
}

export interface Layout {
  root: Node | null
  places: Map<PanelId, Place>
}

export interface SavedLayout {
  tinkrLayout: 1
  root: unknown
  places?: Record<PanelId, Place>
}

/** Is the panel registered, and where does it like to be? */
export type KnownPanel = (id: PanelId) => { location: string } | undefined

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [])
const SIDES: Side[] = ['left', 'right', 'top', 'bottom']

const readSize = (json: Json): Sized => (positive(json.px) ? { px: json.px } : positive(json.weight) ? { weight: json.weight } : {})

/** Panels nothing has registered (a plugin that's gone or off) and repeats are left out. */
function readNode(json: unknown, known: KnownPanel, used: Set<PanelId>, depth = 0): Node | null {
  if (!isObject(json) || depth > 40) throw new Error('not a layout')
  if (Array.isArray(json.tabs)) {
    const tabs = strings(json.tabs).filter((id) => !used.has(id) && known(id) && !!used.add(id))
    if (!tabs.length) return null
    const front = typeof json.front === 'string' && tabs.includes(json.front) ? json.front : tabs[0]
    return card(tabs, { front, ...readSize(json), ...(json.hidden === true ? { hidden: true } : {}) })
  }
  const direction = json.direction
  if ((direction !== 'row' && direction !== 'column') || !Array.isArray(json.children)) throw new Error('not a layout')
  const children = json.children.map((c) => readNode(c, known, used, depth + 1)).filter((c) => c !== null)
  const made = row(direction, children, readSize(json))
  // A group keeps its name; one that isn't an object with a name is a plain row.
  if (isObject(json.group)) made.group = { name: typeof json.group.name === 'string' && json.group.name.trim() ? json.group.name.slice(0, 60) : 'Group' }
  return made
}

function readPlace(json: unknown): Place | null {
  if (!isObject(json)) return null
  const size = isObject(json.size) ? json.size : {}
  const besideSize = isObject(json.besideSize) ? readSize(json.besideSize) : {}
  return {
    ...(Object.keys(besideSize).length ? { besideSize } : {}),
    mates: strings(json.mates),
    ...(SIDES.includes(json.side as Side) ? { side: json.side as Side, beside: strings(json.beside) } : {}),
    ...(positive(size.px) ? { size: { px: size.px } } : positive(size.share) ? { size: { share: size.share } } : {}),
  }
}

/** The layout `saved` describes, or null if it isn't one. */
export function readLayout(saved: unknown, known: KnownPanel): Layout | null {
  if (!isObject(saved)) return null
  try {
    // A copy through JSON: the layout store hands over Vue's reactive objects.
    let json = JSON.parse(JSON.stringify(saved)) as Json
    if ('grid' in json) json = fromDockview(json, known) as unknown as Json
    if (json.tinkrLayout !== 1) return null
    const root = json.root === null ? null : normalize(readNode(json.root, known, new Set()))
    const places = new Map<PanelId, Place>()
    for (const [id, value] of Object.entries(isObject(json.places) ? json.places : {})) {
      const place = readPlace(value)
      if (place) places.set(id, place)
    }
    return { root, places }
  } catch {
    return null
  }
}

function writeNode(node: Node): unknown {
  if (!isRow(node)) {
    const { id: _id, tabs, away: _away, ...rest } = node
    return { tabs: [...tabs], ...rest }
  }
  const { id: _id, children, ...rest } = node
  return { ...rest, children: children.map(writeNode) }
}

export function writeLayout({ root, places }: Layout): SavedLayout {
  return { tinkrLayout: 1, root: root && writeNode(root), places: structuredClone(Object.fromEntries(places)) }
}
