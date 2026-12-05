// Where a picture sits in the viewer while it's zoomed and moved (test/viewer.test.ts).
// Plain numbers, no page: `pictureView.ts` applies them to the picture.
//
// All in CSS pixels. The area is the space the picture is shown in; the view says how
// large the picture is drawn (`scale` times its own size) and where its top left corner
// is in the area.

export interface Size {
  width: number
  height: number
}

export interface View {
  scale: number
  x: number
  y: number
}

/** As close as anyone needs: 32 screen pixels for each of the picture's. */
export const MOST = 32

/** The scale that shows all of the picture, never larger than its own size. */
export function fitScale(picture: Size, area: Size): number {
  if (picture.width <= 0 || picture.height <= 0 || area.width <= 0 || area.height <= 0) return 1
  return Math.min(1, area.width / picture.width, area.height / picture.height)
}

/** The whole picture, centered. */
export function fitView(picture: Size, area: Size): View {
  return place(fitScale(picture, area), picture, area, 0, 0)
}

/** Is this the whole picture, as `fitView` shows it? */
export function isFit(view: View, picture: Size, area: Size): boolean {
  return Math.abs(view.scale - fitScale(picture, area)) < 1e-6
}

/**
 * `view` kept in bounds: not smaller than fitting and not past `MOST`; along each side
 * the picture is centered where it's smaller than the area, and otherwise covers it, so
 * it can't be pushed out of sight.
 */
export function clampView(view: View, picture: Size, area: Size): View {
  const scale = Math.min(Math.max(view.scale, fitScale(picture, area)), Math.max(MOST, fitScale(picture, area)))
  return place(scale, picture, area, view.x, view.y)
}

function place(scale: number, picture: Size, area: Size, x: number, y: number): View {
  const along = (position: number, length: number, room: number) =>
    length <= room ? (room - length) / 2 : Math.min(0, Math.max(room - length, position))
  return { scale, x: along(x, picture.width * scale, area.width), y: along(y, picture.height * scale, area.height) }
}

/** Zoom to `scale`, keeping the picture's point under (px, py) in the area where it is. */
export function zoomAt(view: View, scale: number, px: number, py: number, picture: Size, area: Size): View {
  const wanted = clampView({ ...view, scale }, picture, area).scale
  const by = wanted / view.scale
  return clampView({ scale: wanted, x: px - (px - view.x) * by, y: py - (py - view.y) * by }, picture, area)
}

/** Moved by (dx, dy) from `start`, in bounds. */
export function panBy(start: View, dx: number, dy: number, picture: Size, area: Size): View {
  return clampView({ ...start, x: start.x + dx, y: start.y + dy }, picture, area)
}

/** Does the picture reach past the area, so dragging moves it? */
export function canPan(view: View, picture: Size, area: Size): boolean {
  return picture.width * view.scale > area.width + 0.5 || picture.height * view.scale > area.height + 0.5
}

/**
 * Where a double click goes: back to the whole picture when zoomed in, otherwise in on
 * that point, to the picture's own size or, for one already shown at its size, twice it.
 */
export function toggleZoom(view: View, px: number, py: number, picture: Size, area: Size): View {
  const fit = fitScale(picture, area)
  if (view.scale > fit + 1e-6) return fitView(picture, area)
  return zoomAt(view, Math.max(1, fit * 2), px, py, picture, area)
}

/** How much a wheel turn zooms: a notch (100 pixels) is about 16%, and trackpads glide. */
export function wheelFactor(deltaY: number, deltaMode: number, areaHeight: number): number {
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * areaHeight : deltaY
  return Math.exp(-pixels * 0.0015)
}
