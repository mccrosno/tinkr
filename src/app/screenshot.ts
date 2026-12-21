// Claude's `screenshot` tool, app side: ask Rust for a picture of Tinkr's window, cut out
// one panel or a rectangle if that's what was asked, and hand the PNG back as base64. The sidecar has
// already asked the user; this only does the capturing.

import { host } from '../host'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { stageElement } from './panelStage'
import type { ReportImage } from '@shared/protocol'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** A part of the window in CSS pixels, the same units `inspect_ui` and `move_pointer` use. */
export interface Region {
  x: number
  y: number
  width: number
  height: number
}

interface Rect {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Where a requested region is on the page. `x` and `y` count from the window's top-left
 * corner, or from `within`'s (the panel's) when a panel is given, and the result is cut
 * to `within`. Returns null if nothing of the region is left.
 */
export function regionRect(region: Region, within?: Rect): Rect | null {
  let left = (within?.left ?? 0) + region.x
  let top = (within?.top ?? 0) + region.y
  let right = left + region.width
  let bottom = top + region.height
  if (within) {
    left = Math.max(left, within.left)
    top = Math.max(top, within.top)
    right = Math.min(right, within.left + within.width)
    bottom = Math.min(bottom, within.top + within.height)
  }
  return right > left && bottom > top ? { left, top, width: right - left, height: bottom - top } : null
}

/**
 * Where a part of the page is in the captured picture. The picture is in device pixels.
 * On Windows it is exactly the page (Rust cuts out the window's inside), and on Linux
 * WebKitGTK draws exactly the page, so the offset is zero; on macOS it is the whole window and may be a few pixels bigger than the page (a
 * thin border, equally left, right and below the page); `css*` is the page's size and `rect`
 * the part's place on it, both in CSS pixels. The result is cut to the picture's edges.
 * Returns null if nothing of the part is inside the picture.
 */
export function cropBox(image: { width: number; height: number }, page: { cssWidth: number; cssHeight: number; scale: number }, rect: { left: number; top: number; width: number; height: number }): Box | null {
  const extraX = Math.max(0, Math.round((image.width - page.cssWidth * page.scale) / 2))
  const extraY = Math.max(0, image.height - Math.round(page.cssHeight * page.scale) - extraX)
  const x0 = Math.max(0, Math.round(rect.left * page.scale) + extraX)
  const y0 = Math.max(0, Math.round(rect.top * page.scale) + extraY)
  const x1 = Math.min(image.width, Math.round((rect.left + rect.width) * page.scale) + extraX)
  const y1 = Math.min(image.height, Math.round((rect.top + rect.height) * page.scale) + extraY)
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null
}

/** Bytes as base64, in pieces so a large picture doesn't overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** Let the page paint what is waiting to be painted (two frames), so the picture isn't of the moment before. */
const painted = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))

export interface Shot {
  image: ReportImage
  width: number
  height: number
}

const panelElement = (panel: string) => document.querySelector<HTMLElement>(`.panel-host[data-panel="${CSS.escape(panel)}"]`)
const sized = (el: Element | null) => {
  const rect = el?.getBoundingClientRect()
  return !!rect && rect.width >= 2 && rect.height >= 2
}

/**
 * Panels whose content isn't ordinary page content, so it can't be drawn outside the window: the Browser panel's view.
 * They are shown on screen for the picture (`bringForward`) instead of being drawn off screen (`stagedShot`).
 */
const NEEDS_SCREEN = new Set(['browser'])

/** True when the panel is drawn on screen now (not closed, hidden or a tab behind another). */
const onScreen = (panel: string) => useLayout().state(panel) === 'open' && sized(panelElement(panel))

/**
 * Brings a panel that is closed or hidden onto the screen for the picture, and gives back what puts the layout as it
 * was: a closed panel is closed again, a hidden card hidden again, and the tab that was in front is put back in front.
 * A panel already drawn is left alone.
 */
async function bringForward(panel: string): Promise<() => void> {
  const layout = useLayout()
  const before = layout.state(panel)
  // "Open" also counts a tab behind another on a visible card, which isn't drawn: that one is brought to the front.
  if (before === 'open' && sized(panelElement(panel))) return () => {}
  if (!layout.view()) throw new Error("Tinkr's panels aren't laid out yet.")
  const card = layout.view()?.cards.find((c) => c.tabs.includes(panel))
  const floating = !!layout.floatOf(panel)
  const front = card?.front
  const cardHidden = !!card?.hidden
  layout.show(panel)
  return () => {
    if (before === 'closed') layout.close(panel)
    else if (floating) layout.hide(panel)
    else if (cardHidden) layout.hide(panel)
    else if (front && front !== panel) layout.show(front)
  }
}

/** Waits (a few seconds at most) for an element that was just shown to be drawn, since a plugin's panel mounts after it. */
async function drawn(find: () => Element | null) {
  const until = performance.now() + 3000
  while (!sized(find()) && performance.now() < until) await new Promise<void>((done) => requestAnimationFrame(() => done()))
}

/** A panel that isn't on screen gets a moment after it is drawn to fit itself to its size (a terminal refits, an editor lays out). */
const SETTLE_MS = 150

/**
 * A picture of a panel that isn't on screen, taken without showing it to the user: its content is borrowed into a stage
 * outside the window (`panelStage.ts`), drawn there at a fixed size, photographed, and handed back. The layout isn't touched.
 */
async function stagedShot(panel: string, region?: Region): Promise<Shot> {
  const plugins = usePlugins()
  const entry = plugins.panels.get(panel)!
  const wasVisible = entry.visible
  const staged = stageElement(entry.el)
  try {
    // Panels are told when they are shown, as they are when a card is opened; the old state comes back afterwards.
    if (!wasVisible) plugins.setPanelVisible(panel, true)
    await drawn(() => entry.el)
    if (!sized(entry.el)) throw new Error(`The panel "${panel}" has no size even off screen. It may have nothing to draw yet.`)
    await painted()
    await new Promise<void>((done) => setTimeout(done, SETTLE_MS))
    await painted()
    const rect = entry.el.getBoundingClientRect()
    const box = region ? regionRect(region, rect) : rect
    if (!box) throw new Error(`The region is outside the "${panel}" panel. x and y count from the panel's top-left corner, in CSS pixels.`)
    try {
      const bytes = new Uint8Array(
        await host.window.captureRect({ x: box.left, y: box.top, width: box.width, height: box.height, scale: window.devicePixelRatio }),
      )
      return { image: { mediaType: 'image/png', data: toBase64(bytes) }, ...sizeOf(bytes) }
    } catch (e) {
      throw new Error(typeof e === 'string' ? e : e instanceof Error ? e.message : String(e))
    }
  } finally {
    staged.release()
    if (!wasVisible) plugins.setPanelVisible(panel, false)
  }
}

/**
 * A picture of the window, of the panel with this id, or of a `region` of either. A panel that is closed, hidden or
 * behind another tab is drawn outside the window for the picture, so the user sees nothing change (only the Browser
 * panel is shown and put back). Throws with a message Claude can act on.
 */
export async function takeScreenshot(panel?: string, region?: Region): Promise<Shot> {
  // Check the region first: nothing is opened or captured for one that can't be right.
  if (region && !(Number.isFinite(region.x) && Number.isFinite(region.y) && region.width > 0 && region.height > 0 && Number.isFinite(region.width) && Number.isFinite(region.height))) {
    throw new Error('The region needs numbers for x and y, and a width and height above 0 (CSS pixels, from the top-left corner).')
  }
  if (panel && !usePlugins().panels.has(panel)) throw new Error(`There's no panel "${panel}". list_panels shows the ones there are.`)
  // A panel nobody is looking at is drawn outside the window; one already on screen is just cut out of the window's picture.
  if (panel && !NEEDS_SCREEN.has(panel) && !onScreen(panel)) return stagedShot(panel, region)
  const putBack = panel ? await bringForward(panel) : () => {}
  try {
    if (panel) {
      await drawn(() => panelElement(panel))
      if (!sized(panelElement(panel))) throw new Error(`The panel "${panel}" has no size on screen, even shown. It may be collapsed or have nothing to draw yet.`)
    }
    const element = panel ? panelElement(panel) : null
    await painted()
    const target = region ? regionRect(region, element?.getBoundingClientRect()) : null
    if (region && !target) {
      const of = panel ? `the "${panel}" panel` : 'the window'
      throw new Error(`The region is outside ${of}. x and y count from ${of === 'the window' ? "the window's" : "the panel's"} top-left corner, in CSS pixels.`)
    }
    let bytes: Uint8Array
    try {
      bytes = new Uint8Array(await host.window.capturePng())
    } catch (e) {
      throw new Error(typeof e === 'string' ? e : e instanceof Error ? e.message : String(e))
    }
    if (!panel && !region) return { image: { mediaType: 'image/png', data: toBase64(bytes) }, ...sizeOf(bytes) }

    const cut = await cropped(bytes, target ?? element!.getBoundingClientRect(), region ? 'The region is outside the window.' : `The panel "${panel}" is outside the window.`)
    return { image: { mediaType: 'image/png', data: toBase64(new Uint8Array(await cut.blob.arrayBuffer())) }, width: cut.width, height: cut.height }
  } finally {
    putBack()
  }
}

/** The part of a picture of the window inside `rect` (CSS pixels). */
async function cropped(bytes: Uint8Array, rect: Rect, outside: string) {
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/png' }))
  try {
    const box = cropBox(bitmap, { cssWidth: window.innerWidth, cssHeight: window.innerHeight, scale: window.devicePixelRatio }, rect)
    if (!box) throw new Error(outside)
    const canvas = document.createElement('canvas')
    canvas.width = box.w
    canvas.height = box.h
    canvas.getContext('2d')!.drawImage(bitmap, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h)
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
    if (!blob) throw new Error("Couldn't encode the cropped picture.")
    return { blob, width: box.w, height: box.h }
  } finally {
    bitmap.close()
  }
}

/**
 * A PNG of one element as it is on screen, scrolled into view first. What is off screen
 * (an element taller than its place) isn't in it.
 */
export async function pictureOf(element: Element): Promise<Blob> {
  element.scrollIntoView({ block: 'nearest' })
  await painted()
  const bytes = new Uint8Array(await host.window.capturePng())
  return (await cropped(bytes, element.getBoundingClientRect(), "It isn't on screen.")).blob
}

/** A PNG's size, read from its header (width and height are the two numbers after "IHDR"). */
function sizeOf(png: Uint8Array) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  return png.length > 24 ? { width: view.getUint32(16), height: view.getUint32(20) } : { width: 0, height: 0 }
}
