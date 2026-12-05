// The marks drawn on a picture: what they are, where they can be grabbed, how they move,
// and the numbered notes that go into the message with them. Everything is in the
// picture's own pixels, so zooming and exporting need no conversion. No DOM here
// (test/markup.test.ts); drawing is `draw.ts`.

export interface Point {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

export interface Rect extends Point, Size {}

interface Base {
  id: number
  color: string
  /** Line width in picture pixels; text and pins are sized from it. */
  width: number
}

export type Shape = Base &
  (
    | { kind: 'pen' | 'highlight'; points: Point[] }
    | { kind: 'line' | 'arrow' | 'rect' | 'ellipse'; a: Point; b: Point }
    /** A selected part of the picture: numbered, with a note, and white in the mask. */
    | { kind: 'area'; form: 'box'; a: Point; b: Point; note: string }
    | { kind: 'area'; form: 'lasso'; points: Point[]; note: string }
    | { kind: 'pin'; at: Point; note: string }
    | { kind: 'text'; at: Point; text: string }
  )

export type ShapeKind = Shape['kind']

/** The whole markup of one picture. Never changed in place: history keeps the old ones. */
export interface Doc {
  shapes: Shape[]
  crop: Rect | null
}

export const emptyDoc = (): Doc => ({ shapes: [], crop: null })

export const isEmpty = (doc: Doc) => !doc.shapes.length && !doc.crop

// Sizes

export const WIDTHS = { thin: 2.5, medium: 5, thick: 10 } as const
export type WidthName = keyof typeof WIDTHS

/** A line width that looks the same on a small picture and a huge one. */
export const lineWidth = (name: WidthName, picture: Size) => Math.max(1.5, (WIDTHS[name] * Math.max(picture.width, picture.height)) / 1200)

export const fontSize = (width: number) => width * 5
export const pinRadius = (width: number) => width * 3
export const highlightWidth = (width: number) => width * 4

/**
 * How wide a line of text is, roughly. Used only for grabbing and framing text, so the
 * model doesn't need a canvas to measure with.
 */
const textWidth = (line: string, size: number) => line.length * size * 0.58

// Geometry

export function rectOf(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }
}

function boundsOfPoints(points: Point[]): Rect {
  let x1 = Infinity
  let y1 = Infinity
  let x2 = -Infinity
  let y2 = -Infinity
  for (const p of points) {
    x1 = Math.min(x1, p.x)
    y1 = Math.min(y1, p.y)
    x2 = Math.max(x2, p.x)
    y2 = Math.max(y2, p.y)
  }
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 }
}

/** The rectangle around a shape. */
export function bounds(s: Shape): Rect {
  if (s.kind === 'pin') {
    const r = pinRadius(s.width)
    return { x: s.at.x - r, y: s.at.y - r, width: r * 2, height: r * 2 }
  }
  if (s.kind === 'text') {
    const size = fontSize(s.width)
    const lines = s.text.split('\n')
    return { x: s.at.x, y: s.at.y, width: Math.max(...lines.map((l) => textWidth(l, size))), height: lines.length * size * 1.25 }
  }
  if ('points' in s) return boundsOfPoints(s.points)
  return rectOf(s.a, s.b)
}

/** The distance from `p` to the segment from `a` to `b`. */
function toSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const length = dx * dx + dy * dy
  const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

const nearPath = (p: Point, points: Point[], reach: number) =>
  points.length === 1 ? Math.hypot(p.x - points[0]!.x, p.y - points[0]!.y) <= reach : points.some((q, i) => i > 0 && toSegment(p, points[i - 1]!, q) <= reach)

function inPolygon(p: Point, points: Point[]) {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]!
    const b = points[j]!
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

const inRect = (p: Point, r: Rect, reach = 0) => p.x >= r.x - reach && p.x <= r.x + r.width + reach && p.y >= r.y - reach && p.y <= r.y + r.height + reach

/**
 * Is `p` on this shape, give or take `tolerance` pixels? Boxes and ellipses are grabbed by
 * their outline, so what's inside them can still be reached; areas are grabbed anywhere.
 */
export function hits(s: Shape, p: Point, tolerance: number): boolean {
  switch (s.kind) {
    case 'pen':
      return nearPath(p, s.points, s.width / 2 + tolerance)
    case 'highlight':
      return nearPath(p, s.points, highlightWidth(s.width) / 2 + tolerance)
    case 'line':
    case 'arrow':
      return toSegment(p, s.a, s.b) <= s.width / 2 + tolerance
    case 'rect': {
      const r = rectOf(s.a, s.b)
      const corners = [
        { x: r.x, y: r.y },
        { x: r.x + r.width, y: r.y },
        { x: r.x + r.width, y: r.y + r.height },
        { x: r.x, y: r.y + r.height },
        { x: r.x, y: r.y },
      ]
      return nearPath(p, corners, s.width / 2 + tolerance)
    }
    case 'ellipse': {
      const r = rectOf(s.a, s.b)
      const rx = Math.max(r.width / 2, 1)
      const ry = Math.max(r.height / 2, 1)
      const d = Math.hypot((p.x - r.x - rx) / rx, (p.y - r.y - ry) / ry)
      return Math.abs(d - 1) * Math.min(rx, ry) <= s.width / 2 + tolerance
    }
    case 'area':
      return s.form === 'box' ? inRect(p, rectOf(s.a, s.b), tolerance) : inPolygon(p, s.points) || nearPath(p, s.points, tolerance)
    case 'pin':
      return Math.hypot(p.x - s.at.x, p.y - s.at.y) <= pinRadius(s.width) + tolerance
    case 'text':
      return inRect(p, bounds(s), tolerance)
  }
}

/** The topmost shape at `p`. Areas lie under everything else, as they're drawn. */
export function shapeAt(shapes: Shape[], p: Point, tolerance: number): Shape | null {
  const ordered = drawingOrder(shapes)
  for (let i = ordered.length - 1; i >= 0; i--) if (hits(ordered[i]!, p, tolerance)) return ordered[i]!
  return null
}

/** Areas first, so their tint doesn't cover other marks; pins last, so they're never hidden. */
export function drawingOrder(shapes: Shape[]): Shape[] {
  const layer = (s: Shape) => (s.kind === 'area' ? 0 : s.kind === 'highlight' ? 1 : s.kind === 'pin' ? 3 : 2)
  return [...shapes].sort((a, b) => layer(a) - layer(b))
}

export function move(s: Shape, dx: number, dy: number): Shape {
  const shift = (p: Point) => ({ x: p.x + dx, y: p.y + dy })
  if (s.kind === 'pin' || s.kind === 'text') return { ...s, at: shift(s.at) }
  if ('points' in s) return { ...s, points: s.points.map(shift) }
  return { ...s, a: shift(s.a), b: shift(s.b) }
}

/** Where a selected shape can be pulled to resize it: line ends, or a box's corners. */
export function handles(s: Shape): Point[] {
  if (s.kind === 'line' || s.kind === 'arrow') return [s.a, s.b]
  if (s.kind === 'rect' || s.kind === 'ellipse' || (s.kind === 'area' && s.form === 'box')) {
    const r = rectOf(s.a, s.b)
    return [
      { x: r.x, y: r.y },
      { x: r.x + r.width, y: r.y },
      { x: r.x + r.width, y: r.y + r.height },
      { x: r.x, y: r.y + r.height },
    ]
  }
  return []
}

/** `s` with handle number `index` pulled to `to`. */
export function resize(s: Shape, index: number, to: Point): Shape {
  if (s.kind === 'line' || s.kind === 'arrow') return index === 0 ? { ...s, a: to } : { ...s, b: to }
  if (s.kind === 'rect' || s.kind === 'ellipse' || (s.kind === 'area' && s.form === 'box')) {
    // The opposite corner stays where it is.
    const fixed = handles(s)[(index + 2) % 4]!
    return { ...s, a: fixed, b: to }
  }
  return s
}

/** How far a path strays from the straight line between its start and the point farthest from it. */
function thickness(points: Point[]) {
  const start = points[0]!
  const reach = (p: Point) => Math.hypot(p.x - start.x, p.y - start.y)
  const far = points.reduce((best, p) => (reach(p) > reach(best) ? p : best), start)
  return Math.max(...points.map((p) => toSegment(p, start, far)))
}

/** Was a drag too small to mean anything (a stray click with a drawing tool)? */
export function tooSmall(s: Shape, least: number): boolean {
  if (s.kind === 'pin' || s.kind === 'text' || s.kind === 'pen' || s.kind === 'highlight') return false
  // A lasso that never leaves a straight line encloses nothing, so it'd be missing from the mask.
  if (s.kind === 'area' && s.form === 'lasso' && thickness(s.points) < least) return true
  const r = bounds(s)
  return r.width < least && r.height < least
}

/** Keep a point on the picture. */
export const clampPoint = (p: Point, picture: Size): Point => ({
  x: Math.max(0, Math.min(picture.width, p.x)),
  y: Math.max(0, Math.min(picture.height, p.y)),
})

/** A crop in whole pixels inside the picture, or null if it would leave nothing worth keeping. */
export function cropRect(a: Point, b: Point, picture: Size): Rect | null {
  const r = rectOf(clampPoint(a, picture), clampPoint(b, picture))
  const x = Math.round(r.x)
  const y = Math.round(r.y)
  const width = Math.round(r.x + r.width) - x
  const height = Math.round(r.y + r.height) - y
  return width >= 8 && height >= 8 ? { x, y, width, height } : null
}

// Numbers and notes

export type Numbered = Extract<Shape, { kind: 'area' | 'pin' }>

export const isNumbered = (s: Shape): s is Numbered => s.kind === 'area' || s.kind === 'pin'

/** Areas and pins are numbered together, in the order they were made. */
export const numbered = (doc: Doc): Numbered[] => doc.shapes.filter(isNumbered).sort((a, b) => a.id - b.id)

export const numberOf = (doc: Doc, id: number) => numbered(doc).findIndex((s) => s.id === id) + 1

export const hasAreas = (doc: Doc) => doc.shapes.some((s) => s.kind === 'area')

/** The notes as text for the message, or '' if none was written. */
export function notesText(doc: Doc, name: string): string {
  const lines = numbered(doc).flatMap((s, i) => {
    const note = s.note.trim().replace(/\s*\n\s*/g, ' ')
    return note ? [`${i + 1}. ${note}`] : []
  })
  return lines.length ? `Marks on ${name}:\n${lines.join('\n')}` : ''
}

/**
 * The draft with `block` added, replacing the block added for this picture before. With an
 * empty `block` (every note was removed) the old one is only taken out.
 */
export function withNotes(draft: string, block: string, before: string): string {
  if (before && draft.includes(before)) {
    const replaced = draft.replace(before, () => block)
    // Taking a block out of the middle would leave a gap of two blank lines.
    return (block ? replaced : replaced.replace(/\n{3,}/g, '\n\n')).trim()
  }
  if (!block || draft.includes(block)) return draft
  return draft.trim() ? `${draft.trimEnd()}\n\n${block}` : block
}

// History

export interface History {
  past: Doc[]
  doc: Doc
  future: Doc[]
}

const MOST_STEPS = 200

export const startHistory = (doc: Doc = emptyDoc()): History => ({ past: [], doc, future: [] })

/** A change the user can undo. */
export function commit(h: History, doc: Doc): History {
  if (doc === h.doc) return h
  return { past: [...h.past, h.doc].slice(-MOST_STEPS), doc, future: [] }
}

/** A change folded into the last step, so typing a note is one thing to undo, not one per letter. */
export const amend = (h: History, doc: Doc): History => ({ past: h.past, doc, future: [] })

export function undo(h: History): History {
  const doc = h.past.at(-1)
  return doc ? { past: h.past.slice(0, -1), doc, future: [h.doc, ...h.future] } : h
}

export function redo(h: History): History {
  const [doc, ...future] = h.future
  return doc ? { past: [...h.past, h.doc], doc, future } : h
}

export const replaceShape = (doc: Doc, shape: Shape): Doc => ({ ...doc, shapes: doc.shapes.map((s) => (s.id === shape.id ? shape : s)) })
export const removeShape = (doc: Doc, id: number): Doc => ({ ...doc, shapes: doc.shapes.filter((s) => s.id !== id) })
export const nextId = (doc: Doc) => doc.shapes.reduce((n, s) => Math.max(n, s.id), 0) + 1
