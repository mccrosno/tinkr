// Floating panels: panels drawn over the dock instead of on a card in it. A float belongs
// either to one chat (it sits over that chat's conversation) or to the whole window.
//
// A float keeps its distance to one corner of its area, so it stays in "the top right"
// as the area grows and shrinks. These are the sums; nothing here knows about the page.

import type { Box } from './geometry'
import type { PanelId } from './tree'

/** `chat`: over one chat, shown only while it is on screen. `window`: over everything. */
export type FloatScope = 'chat' | 'window'

export interface Float {
  panel: PanelId
  /** The sides it keeps its distance to: right rather than left, bottom rather than top. */
  right: boolean
  bottom: boolean
  /** That distance, sideways and up or down. */
  x: number
  y: number
  width: number
  height: number
  /** Higher is nearer the front. */
  z: number
  /** Off screen, keeping its place. */
  hidden?: boolean
  /** Rolled up to its title bar. */
  collapsed?: boolean
}

export interface Area {
  width: number
  height: number
}

export type FloatPlace = Pick<Float, 'right' | 'bottom' | 'x' | 'y' | 'width' | 'height'>

/** Which edges of a float are being dragged. */
export interface Edges {
  left?: boolean
  right?: boolean
  top?: boolean
  bottom?: boolean
}

export const MIN_FLOAT: Area = { width: 200, height: 120 }
/** The height of a float's title bar, which is all a collapsed one shows. */
export const FLOAT_HEADER = 34
/** The room left around a new float. */
const INSET = 12
/** How much further in each new one starts, so none hides another. */
const CASCADE = 28
/** Assumed while the page hasn't said how big the area is. */
export const DEFAULT_AREA: Area = { width: 900, height: 700 }

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const usable = (area: Area) => (area.width > 0 && area.height > 0 ? area : DEFAULT_AREA)

/** Where a float is drawn in its area. A small area shows it smaller without forgetting its size. */
export function floatBox(float: Float, area: Area): Box {
  const width = Math.min(Math.max(float.width, MIN_FLOAT.width), area.width)
  const height = Math.min(float.collapsed ? FLOAT_HEADER : Math.max(float.height, MIN_FLOAT.height), area.height)
  const x = float.right ? area.width - float.x - width : float.x
  const y = float.bottom ? area.height - float.y - height : float.y
  return { x: Math.round(clamp(x, 0, area.width - width)), y: Math.round(clamp(y, 0, area.height - height)), width: Math.round(width), height: Math.round(height) }
}

/** The place that puts a float at `box`, measured from the corner it is nearest. */
export function placeAt(box: Box, area: Area, size: Area = box): FloatPlace {
  const right = box.x + box.width / 2 > area.width / 2
  const bottom = box.y + box.height / 2 > area.height / 2
  return {
    right,
    bottom,
    x: Math.max(0, Math.round(right ? area.width - box.x - box.width : box.x)),
    y: Math.max(0, Math.round(bottom ? area.height - box.y - box.height : box.y)),
    width: Math.round(size.width),
    height: Math.round(size.height),
  }
}

/** `box` moved by (dx, dy), kept inside the area. */
export function movedBox(box: Box, dx: number, dy: number, area: Area): Box {
  return { ...box, x: clamp(box.x + dx, 0, Math.max(0, area.width - box.width)), y: clamp(box.y + dy, 0, Math.max(0, area.height - box.height)) }
}

/** `box` with the edges being dragged moved by (dx, dy), no smaller than a float may be and inside the area. */
export function resizedBox(box: Box, edges: Edges, dx: number, dy: number, area: Area): Box {
  const along = (start: number, length: number, delta: number, low: boolean | undefined, high: boolean | undefined, min: number, max: number) => {
    const end = start + length
    const least = Math.min(min, max)
    if (low) {
      const from = clamp(start + delta, 0, Math.max(0, end - least))
      return [from, end - from]
    }
    if (high) return [start, clamp(end + delta, start + least, max) - start]
    return [start, length]
  }
  const [x, width] = along(box.x, box.width, dx, edges.left, edges.right, MIN_FLOAT.width, area.width)
  const [y, height] = along(box.y, box.height, dy, edges.top, edges.bottom, MIN_FLOAT.height, area.height)
  return { x, y, width, height }
}

/** The size a panel starts floating at, for an area. */
export function defaultSize(area: Area): Area {
  const { width, height } = usable(area)
  return {
    width: Math.round(Math.min(clamp(width * 0.55, 300, 520), Math.max(MIN_FLOAT.width, width - INSET * 2))),
    height: Math.round(Math.min(clamp(height * 0.6, 240, 520), Math.max(MIN_FLOAT.height, height - INSET * 2))),
  }
}

/** A new float: in the top right, a step further in for each one already there. */
export function newFloat(panel: PanelId, area: Area, others: number, z: number, size?: Partial<Area>): Float {
  const usual = defaultSize(area)
  const step = (others % 5) * CASCADE
  return {
    panel,
    right: true,
    bottom: false,
    x: INSET + step,
    y: INSET + step,
    width: size?.width ?? usual.width,
    height: size?.height ?? usual.height,
    z,
  }
}

const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0
const distance = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

/** Saved floats, with anything unusable left out (layouts.json can be edited by hand). */
export function readFloats(json: unknown): Float[] {
  if (!Array.isArray(json)) return []
  const seen = new Set<PanelId>()
  const floats: Float[] = []
  for (const entry of json as unknown[]) {
    if (!entry || typeof entry !== 'object') continue
    const f = entry as Record<string, unknown>
    if (typeof f.panel !== 'string' || !f.panel || f.panel === 'chat' || seen.has(f.panel)) continue
    seen.add(f.panel)
    floats.push({
      panel: f.panel,
      right: f.right === true,
      bottom: f.bottom === true,
      x: distance(f.x),
      y: distance(f.y),
      width: positive(f.width) ? f.width : 420,
      height: positive(f.height) ? f.height : 360,
      z: distance(f.z),
      ...(f.hidden === true ? { hidden: true } : {}),
      ...(f.collapsed === true ? { collapsed: true } : {}),
    })
  }
  return floats
}
