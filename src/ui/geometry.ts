// Rectangle arithmetic for overlays (`api.ui`). No DOM here, so it can be tested.

import type { Rect } from '../plugins/api'

export const rectOf = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height })

/** The area both cover, or null if that's nothing. */
export function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const width = Math.min(a.x + a.width, b.x + b.width) - x
  const height = Math.min(a.y + a.height, b.y + b.height) - y
  return width > 0 && height > 0 ? { x, y, width, height } : null
}

/** The smallest rectangle holding both. */
export function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }
}

/** `r` seen from `origin`'s top-left corner. */
export const relativeTo = (r: Rect, origin: { x: number; y: number }): Rect => ({ x: r.x - origin.x, y: r.y - origin.y, width: r.width, height: r.height })

export const sameRect = (a: Rect | null, b: Rect | null) =>
  a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height)

/** What's left of `pieces` after cutting `hole` out, as rectangles that don't overlap. */
export function subtract(pieces: Rect[], hole: Rect): Rect[] {
  return pieces.flatMap((r) => {
    const cut = intersect(r, hole)
    if (!cut) return [r]
    const bottom = r.y + r.height
    const right = r.x + r.width
    const left = [
      rectOf(r.x, r.y, r.width, cut.y - r.y), // above
      rectOf(r.x, cut.y + cut.height, r.width, bottom - (cut.y + cut.height)), // below
      rectOf(r.x, cut.y, cut.x - r.x, cut.height), // left of it
      rectOf(cut.x + cut.width, cut.y, right - (cut.x + cut.width), cut.height), // right of it
    ]
    return left.filter((p) => p.width > 0 && p.height > 0)
  })
}

/**
 * The CSS `clip-path` that keeps drawing (and clicks) on `frame` out of the holes, in
 * the frame's own coordinates. "none" if no hole touches it.
 */
export function clipAround(frame: Rect, holes: Rect[]) {
  if (!holes.some((h) => intersect(frame, h))) return 'none'
  const pieces = holes.reduce(subtract, [frame])
  // Nothing left: an empty shape (an empty path string would not be valid CSS).
  if (!pieces.length) return 'inset(50% 50% 50% 50%)'
  const box = (r: Rect) => {
    const p = relativeTo(r, frame)
    return `M${p.x} ${p.y}h${p.width}v${p.height}h${-p.width}Z`
  }
  return `path('${pieces.map(box).join(' ')}')`
}
