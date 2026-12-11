// Anything that is drawn live (a reply card) in the viewer, looked at the way a picture is
// (pictureView.ts): centered at its own size, never larger than the area unless zoomed, the
// wheel zooms at the pointer, dragging moves it, a double click switches between the whole
// thing and its own size, and + - 0 do the same from the keyboard. The numbers come from
// `pictureZoom.ts`.
//
// A card has things to press, so a drag only moves it when it starts somewhere nothing
// answers to the pointer (not a slider, a button, a field or a link), and the card is zoomed
// with a transform: it stays a live card, a chart's lines stay sharp, and hover still works.

import { canPan, clampView, fitView, isFit, panBy, toggleZoom, wheelFactor, zoomAt, type Size, type View } from './pictureZoom'

/** Where a press belongs to the card's own controls, not to moving it. */
const OWN_CONTROLS = 'input, select, textarea, button, a, summary, [role="slider"], [contenteditable], [draggable="true"]'

/**
 * Put `subject` in `el`, which fills the viewer's area. `subject` is laid out at its own
 * size (give it a width); a click on the space around it calls `close`. Returns the cleanup.
 */
export function mountZoomable(el: HTMLElement, subject: HTMLElement, close: () => void): () => void {
  el.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;touch-action:none'
  subject.style.cssText += ';position:absolute;left:0;top:0;transform-origin:0 0;visibility:hidden'

  const bar = document.createElement('div')
  bar.style.cssText =
    'position:absolute;left:50%;bottom:8px;translate:-50% 0;z-index:1;display:flex;align-items:center;gap:1px;padding:2px;' +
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
  const amount = button('100%', 'Whole card or its own size (0, or double-click empty space on the card)')
  const zoomIn = button('+', 'Zoom in (+)')
  amount.style.cssText += ';min-width:44px;font-size:calc(12px * var(--tk-text-scale))'
  bar.append(zoomOut, amount, zoomIn)
  el.append(subject, bar)

  let size: Size | null = null
  let view: View = { scale: 1, x: 0, y: 0 }
  let fitted = true
  let pressed: { id: number; x: number; y: number; start: View; onSubject: boolean } | null = null
  let dragging = false
  let spaceHeld = false
  const area = (): Size => ({ width: el.clientWidth, height: el.clientHeight })

  function show(next: View) {
    if (!size) return
    view = next
    fitted = isFit(view, size, area())
    subject.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`
    amount.textContent = `${Math.round(view.scale * 100)}%`
    el.style.cursor = dragging ? 'grabbing' : canPan(view, size, area()) ? 'grab' : ''
  }
  const zoomBy = (factor: number, px = el.clientWidth / 2, py = el.clientHeight / 2) => {
    if (size) show(zoomAt(view, view.scale * factor, px, py, size, area()))
  }
  const toggle = (px = el.clientWidth / 2, py = el.clientHeight / 2) => {
    if (size) show(toggleZoom(view, px, py, size, area()))
  }
  const at = (e: MouseEvent) => {
    const box = el.getBoundingClientRect()
    return [e.clientX - box.left, e.clientY - box.top] as const
  }
  const overSubject = (e: MouseEvent) => {
    const box = subject.getBoundingClientRect()
    return e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom
  }
  const ownControl = (e: Event) => e.target instanceof Element && !!e.target.closest(OWN_CONTROLS) && subject.contains(e.target)

  /** The card's size is known, or changed (it draws after it is mounted, and charts take a moment). */
  function measure() {
    const width = subject.offsetWidth
    const height = subject.offsetHeight
    if (!width || !height) return
    const first = !size
    size = { width, height }
    show(first || fitted ? fitView(size, area()) : clampView(view, size, area()))
    subject.style.visibility = bar.style.visibility = 'visible'
  }

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    zoomBy(wheelFactor(e.deltaY, e.deltaMode, el.clientHeight), ...at(e))
  }
  const onDown = (e: PointerEvent) => {
    // The middle button, or Space held, moves the card from anywhere, even over its controls.
    const anywhere = e.button === 1 || (e.button === 0 && spaceHeld)
    if ((e.button !== 0 && e.button !== 1) || bar.contains(e.target as Node) || (!anywhere && ownControl(e))) return
    e.preventDefault() // no text selection while it is being moved
    pressed = { id: e.pointerId, x: e.clientX, y: e.clientY, start: view, onSubject: overSubject(e) }
    dragging = false
    el.setPointerCapture(e.pointerId)
  }
  const onMove = (e: PointerEvent) => {
    if (!pressed || e.pointerId !== pressed.id || !size) return
    const dx = e.clientX - pressed.x
    const dy = e.clientY - pressed.y
    if (!dragging && Math.hypot(dx, dy) < 4) return
    dragging = true
    show(panBy(pressed.start, dx, dy, size, area()))
  }
  const onUp = (e: PointerEvent) => {
    if (!pressed || e.pointerId !== pressed.id) return
    const { onSubject } = pressed
    const clicked = !dragging
    pressed = null
    dragging = false
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
    if (size) show(view)
    if (clicked && !onSubject && e.type === 'pointerup') close()
  }
  const onDoubleClick = (e: MouseEvent) => {
    if (overSubject(e) && !ownControl(e)) toggle(...at(e))
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || !el.isConnected) return
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return
    const step = e.shiftKey ? 200 : 60
    const arrow: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }
    if (e.key === ' ') {
      spaceHeld = true
      if (size && canPan(view, size, area())) e.preventDefault()
      return
    }
    if (arrow[e.key]) {
      if (!size || !canPan(view, size, area())) return
      show(panBy(view, ...arrow[e.key]!, size, area()))
    } else if (e.key === '+' || e.key === '=') zoomBy(1.25)
    else if (e.key === '-' || e.key === '_') zoomBy(1 / 1.25)
    else if (e.key === '0') toggle()
    else return
    e.preventDefault()
  }

  zoomIn.onclick = () => zoomBy(1.25)
  zoomOut.onclick = () => zoomBy(1 / 1.25)
  amount.onclick = () => toggle()
  el.addEventListener('wheel', onWheel, { passive: false })
  el.addEventListener('pointerdown', onDown)
  el.addEventListener('pointermove', onMove)
  el.addEventListener('pointerup', onUp)
  el.addEventListener('pointercancel', onUp)
  el.addEventListener('dblclick', onDoubleClick)
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === ' ') spaceHeld = false
  }
  window.addEventListener('keydown', onKey)
  window.addEventListener('keyup', onKeyUp)
  // The area changes with the window; the card changes as it draws.
  const resized = new ResizeObserver(measure)
  resized.observe(el)
  resized.observe(subject)
  measure()

  return () => {
    resized.disconnect()
    window.removeEventListener('keydown', onKey)
    window.removeEventListener('keyup', onKeyUp)
    el.replaceChildren()
  }
}
