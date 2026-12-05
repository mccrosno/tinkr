// Drawing the marks on a canvas, the same way on screen and in what is exported: the
// context is set up so that one unit is one pixel of the picture. The colors here are the
// marks' own (they end up in the picture), not Tinkr's theme.

import { bounds, drawingOrder, fontSize, highlightWidth, numberOf, pinRadius, rectOf, type Doc, type Point, type Rect, type Shape, type Size } from './model'

export const COLORS = ['#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#0a84ff', '#bf5af2', '#ffffff', '#111111'] as const

const FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif"

/** Dark on light colors, white on the rest, so numbers stay readable. */
export function inkOn(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
  return 0.299 * r! + 0.587 * g! + 0.114 * b! > 150 ? '#111111' : '#ffffff'
}

function path(ctx: CanvasRenderingContext2D, points: Point[]) {
  ctx.beginPath()
  ctx.moveTo(points[0]!.x, points[0]!.y)
  if (points.length === 1) ctx.lineTo(points[0]!.x + 0.01, points[0]!.y)
  // Curves through the midpoints smooth out the corners between pointer samples.
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!
    const q = points[i + 1]!
    ctx.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2)
  }
  if (points.length > 1) ctx.lineTo(points.at(-1)!.x, points.at(-1)!.y)
}

/** The outline of an area, closed. */
function areaPath(ctx: CanvasRenderingContext2D, s: Extract<Shape, { kind: 'area' }>) {
  ctx.beginPath()
  if (s.form === 'box') {
    const r = rectOf(s.a, s.b)
    ctx.rect(r.x, r.y, r.width, r.height)
  } else {
    s.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
    ctx.closePath()
  }
}

function badge(ctx: CanvasRenderingContext2D, at: Point, radius: number, color: string, label: string) {
  ctx.beginPath()
  ctx.arc(at.x, at.y, radius, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
  ctx.lineWidth = Math.max(1, radius / 7)
  ctx.strokeStyle = inkOn(color)
  ctx.stroke()
  ctx.fillStyle = inkOn(color)
  ctx.font = `700 ${radius * 1.15}px ${FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, at.x, at.y + radius * 0.05)
}

function drawShape(ctx: CanvasRenderingContext2D, doc: Doc, s: Shape) {
  ctx.save()
  ctx.strokeStyle = ctx.fillStyle = s.color
  ctx.lineWidth = s.width
  ctx.lineCap = ctx.lineJoin = 'round'
  switch (s.kind) {
    case 'pen':
      path(ctx, s.points)
      ctx.stroke()
      break
    case 'highlight':
      ctx.globalAlpha = 0.38
      ctx.lineWidth = highlightWidth(s.width)
      path(ctx, s.points)
      ctx.stroke()
      break
    case 'line':
      path(ctx, [s.a, s.b])
      ctx.stroke()
      break
    case 'arrow': {
      const angle = Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x)
      const head = Math.min(s.width * 5, Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) * 0.6)
      const wing = (turn: number) => ({ x: s.b.x - head * Math.cos(angle + turn), y: s.b.y - head * Math.sin(angle + turn) })
      // The shaft stops inside the head, so its round end doesn't poke past the point.
      path(ctx, [s.a, { x: s.b.x - head * 0.7 * Math.cos(angle), y: s.b.y - head * 0.7 * Math.sin(angle) }])
      ctx.stroke()
      const [l, r] = [wing(0.45), wing(-0.45)]
      ctx.beginPath()
      ctx.moveTo(s.b.x, s.b.y)
      ctx.lineTo(l.x, l.y)
      ctx.lineTo(r.x, r.y)
      ctx.closePath()
      ctx.fill()
      break
    }
    case 'rect': {
      const r = rectOf(s.a, s.b)
      ctx.strokeRect(r.x, r.y, r.width, r.height)
      break
    }
    case 'ellipse': {
      const r = rectOf(s.a, s.b)
      ctx.beginPath()
      ctx.ellipse(r.x + r.width / 2, r.y + r.height / 2, r.width / 2, r.height / 2, 0, 0, Math.PI * 2)
      ctx.stroke()
      break
    }
    case 'area': {
      areaPath(ctx, s)
      ctx.globalAlpha = 0.2
      ctx.fill()
      ctx.globalAlpha = 1
      ctx.setLineDash([s.width * 3, s.width * 2])
      ctx.stroke()
      ctx.setLineDash([])
      const corner = s.form === 'box' ? rectOf(s.a, s.b) : s.points.reduce((top, p) => (p.y < top.y ? p : top), s.points[0]!)
      const radius = pinRadius(s.width)
      badge(ctx, { x: Math.max(radius, corner.x), y: Math.max(radius, corner.y) }, radius, s.color, String(numberOf(doc, s.id) || ''))
      break
    }
    case 'pin':
      badge(ctx, s.at, pinRadius(s.width), s.color, String(numberOf(doc, s.id) || ''))
      break
    case 'text': {
      const size = fontSize(s.width)
      ctx.font = `700 ${size}px ${FONT}`
      ctx.textBaseline = 'top'
      // An outline in the contrasting shade keeps text readable over anything.
      ctx.strokeStyle = inkOn(s.color)
      ctx.lineWidth = size / 6
      s.text.split('\n').forEach((line, i) => {
        const y = s.at.y + i * size * 1.25
        ctx.strokeText(line, s.at.x, y)
        ctx.fillText(line, s.at.x, y)
      })
      break
    }
  }
  ctx.restore()
}

export function drawMarks(ctx: CanvasRenderingContext2D, doc: Doc) {
  for (const s of drawingOrder(doc.shapes)) drawShape(ctx, doc, s)
}

/** The frame and corner dots around the selected shape. `px` is one screen pixel in picture units. */
export function drawSelection(ctx: CanvasRenderingContext2D, s: Shape, grips: Point[], px: number) {
  const r = bounds(s)
  ctx.save()
  ctx.lineWidth = px
  const frame = (color: string, offset: number) => {
    ctx.strokeStyle = color
    ctx.setLineDash([4 * px, 4 * px])
    ctx.lineDashOffset = offset * px
    ctx.strokeRect(r.x - 3 * px, r.y - 3 * px, r.width + 6 * px, r.height + 6 * px)
  }
  frame('#ffffff', 0)
  frame('#111111', 4)
  ctx.setLineDash([])
  for (const g of grips) {
    ctx.beginPath()
    ctx.arc(g.x, g.y, 5 * px, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.strokeStyle = '#111111'
    ctx.stroke()
  }
  ctx.restore()
}

function blankCanvas({ width, height }: Size) {
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error("This picture is too big to draw on here.")
  return { c, ctx }
}

const toPng = (c: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("The picture couldn't be made into a PNG."))), 'image/png'))

const whole = (picture: Size): Rect => ({ x: 0, y: 0, ...picture })

/** The picture with its marks, cropped, as a PNG at its own size. */
export async function renderMarked(image: CanvasImageSource, picture: Size, doc: Doc): Promise<Blob> {
  const area = doc.crop ?? whole(picture)
  const { c, ctx } = blankCanvas(area)
  ctx.translate(-area.x, -area.y)
  ctx.drawImage(image, 0, 0, picture.width, picture.height)
  drawMarks(ctx, doc)
  return toPng(c)
}

/**
 * The selected areas as a mask for image generation: white where an area is, black
 * elsewhere, the same size as the exported picture (so cropped the same way).
 */
export async function renderMask(picture: Size, doc: Doc): Promise<Blob> {
  const area = doc.crop ?? whole(picture)
  const { c, ctx } = blankCanvas(area)
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, area.width, area.height)
  ctx.translate(-area.x, -area.y)
  ctx.fillStyle = '#ffffff'
  for (const s of doc.shapes) {
    if (s.kind !== 'area') continue
    areaPath(ctx, s)
    ctx.fill()
  }
  return toPng(c)
}
