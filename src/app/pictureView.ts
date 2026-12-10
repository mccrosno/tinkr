// A picture in the viewer that can be looked at closely: the wheel (or a trackpad pinch)
// zooms at the pointer, dragging moves a zoomed picture, a double click switches between
// the whole picture and its own size, and + - 0 do the same from the keyboard. The
// numbers are worked out in `pictureZoom.ts`.
//
// The picture can't be dragged out as a file: a native drag carried the whole picture (a
// data: address of megabytes) and made Tinkr lag while it lasted.

import { canPan, clampView, fitView, isFit, panBy, toggleZoom, wheelFactor, zoomAt, type Size, type View } from './pictureZoom'

/** Draw `src` into `el`, which fills the viewer's area. A click on the space around the picture calls `close`. Returns the cleanup. */
export function mountPicture(el: HTMLElement, src: string, alt: string, close: () => void): () => void {
  el.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;touch-action:none;user-select:none'

  const img = document.createElement('img')
  img.alt = alt
  img.draggable = false
  // Sized in layout rather than scaled, so a zoomed picture is drawn sharp, not stretched.
  img.style.cssText =
    'position:absolute;left:0;top:0;max-width:none;max-height:none;visibility:hidden;-webkit-user-drag:none;' +
    'border-radius:var(--tk-radius);box-shadow:var(--tk-shadow)'

  const bar = document.createElement('div')
  bar.style.cssText =
    'position:absolute;left:50%;bottom:8px;translate:-50% 0;display:flex;align-items:center;gap:1px;padding:2px;' +
    'border:1px solid var(--tk-border);border-radius:var(--tk-radius);background:color-mix(in srgb,var(--tk-surface) 88%,transparent);' +
    'box-shadow:var(--tk-shadow);font-size:calc(12px * var(--tk-text-scale));visibility:hidden'
  const button = (text: string, label: string) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'tk-icon-button'
    b.textContent = text
    b.setAttribute('aria-label', label)
    b.title = label
    b.style.cssText = 'height:22px;min-width:22px;font-size:calc(14px * var(--tk-text-scale));font-variant-numeric:tabular-nums'
    return b
  }
  const zoomOut = button('−', 'Zoom out (-)')
  const amount = button('100%', 'Whole picture or its own size (0, or double-click the picture)')
  const zoomIn = button('+', 'Zoom in (+)')
  amount.style.cssText += ';min-width:44px;font-size:calc(12px * var(--tk-text-scale))'
  bar.append(zoomOut, amount, zoomIn)
  el.append(img, bar)

  let picture: Size | null = null
  let view: View = { scale: 1, x: 0, y: 0 }
  /** Showing the whole picture: it stays that way when the area changes size. */
  let fitted = true
  /** The pointer is down (in the area, not the buttons), and whether it has moved enough to be a drag. */
  let pressed: { id: number; x: number; y: number; start: View; onPicture: boolean } | null = null
  let dragging = false
  const area = (): Size => ({ width: el.clientWidth, height: el.clientHeight })

  function show(next: View) {
    if (!picture) return
    view = next
    fitted = isFit(view, picture, area())
    img.style.width = `${picture.width * view.scale}px`
    img.style.height = `${picture.height * view.scale}px`
    img.style.transform = `translate(${view.x}px, ${view.y}px)`
    // Past 3x the picture's own pixels, show them as squares rather than blurred.
    img.style.imageRendering = view.scale >= 3 ? 'pixelated' : ''
    amount.textContent = `${Math.round(view.scale * 100)}%`
    el.style.cursor = dragging ? 'grabbing' : canPan(view, picture, area()) ? 'grab' : ''
    img.style.cursor = el.style.cursor || 'zoom-in'
  }

  const zoomBy = (factor: number, px = el.clientWidth / 2, py = el.clientHeight / 2) => {
    if (picture) show(zoomAt(view, view.scale * factor, px, py, picture, area()))
  }
  const toggle = (px = el.clientWidth / 2, py = el.clientHeight / 2) => {
    if (picture) show(toggleZoom(view, px, py, picture, area()))
  }
  /** Where an event is, in the area's pixels. */
  const at = (e: MouseEvent) => {
    const box = el.getBoundingClientRect()
    return [e.clientX - box.left, e.clientY - box.top] as const
  }

  img.onload = () => {
    picture = { width: img.naturalWidth || 1, height: img.naturalHeight || 1 }
    show(fitView(picture, area()))
    img.style.visibility = bar.style.visibility = 'visible'
  }
  // A picture that doesn't load still shows its broken image and alt text.
  img.onerror = () => (img.style.visibility = 'visible')
  img.src = src

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    zoomBy(wheelFactor(e.deltaY, e.deltaMode, el.clientHeight), ...at(e))
  }

  // Dragging moves the picture; a click (no movement) on the space around it closes.
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || bar.contains(e.target as Node)) return
    e.preventDefault() // no text selection or native drag
    pressed = { id: e.pointerId, x: e.clientX, y: e.clientY, start: view, onPicture: overPicture(e) }
    dragging = false
    el.setPointerCapture(e.pointerId)
  }
  const onMove = (e: PointerEvent) => {
    if (!pressed || e.pointerId !== pressed.id || !picture) return
    const dx = e.clientX - pressed.x
    const dy = e.clientY - pressed.y
    if (!dragging && Math.hypot(dx, dy) < 4) return
    dragging = true
    show(panBy(pressed.start, dx, dy, picture, area()))
  }
  const onUp = (e: PointerEvent) => {
    if (!pressed || e.pointerId !== pressed.id) return
    const { onPicture } = pressed
    const clicked = !dragging
    pressed = null
    dragging = false
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
    if (picture) show(view)
    if (clicked && !onPicture && e.type === 'pointerup') close()
  }
  // By position: while the area holds the pointer, its clicks are the area's, not the picture's.
  const overPicture = (e: MouseEvent) => {
    const box = img.getBoundingClientRect()
    return e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom
  }
  const onDoubleClick = (e: MouseEvent) => {
    if (overPicture(e)) toggle(...at(e))
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || !el.isConnected) return
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
    if (e.key === '+' || e.key === '=') zoomBy(1.25)
    else if (e.key === '-' || e.key === '_') zoomBy(1 / 1.25)
    else if (e.key === '0') toggle()
    else return
    e.preventDefault()
  }

  zoomIn.onclick = () => zoomBy(1.25)
  zoomOut.onclick = () => zoomBy(1 / 1.25)
  amount.onclick = () => toggle()
  // Picture and space around it alike: nothing in here starts a native drag.
  const noDrag = (e: Event) => e.preventDefault()
  el.addEventListener('dragstart', noDrag)
  el.addEventListener('wheel', onWheel, { passive: false })
  el.addEventListener('pointerdown', onDown)
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onUp)
  el.addEventListener('dblclick', onDoubleClick)
  window.addEventListener('keydown', onKey)
  // The area changes with the window and the panels: a whole picture stays whole.
  const resized = new ResizeObserver(() => {
    if (picture) show(fitted ? fitView(picture, area()) : clampView(view, picture, area()))
  })
  resized.observe(el)

  return () => {
    resized.disconnect()
    window.removeEventListener('keydown', onKey)
    el.replaceChildren()
  }
}
