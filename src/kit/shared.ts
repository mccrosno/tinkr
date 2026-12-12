// Things every component instance shares, so many small components stay cheap: one frame
// queue, one ResizeObserver, one popup layer. Nothing here runs while nothing uses it.

type Size = (width: number, height: number) => void

// ---- one rAF queue ---------------------------------------------------------------
const queued = new Set<() => void>()
let raf = 0

function flush() {
  raf = 0
  const run = [...queued]
  queued.clear()
  for (const fn of run) {
    try {
      fn()
    } catch (e) {
      console.error('a component frame callback failed:', e)
    }
  }
}

/** Run `fn` on the next frame. The same function queued twice runs once. Returns a cancel. */
export function frame(fn: () => void): () => void {
  queued.add(fn)
  if (!raf) raf = requestAnimationFrame(flush)
  return () => void queued.delete(fn)
}

// ---- one ResizeObserver ----------------------------------------------------------
const watchers = new Map<Element, Set<Size>>()
let observer: ResizeObserver | null = null

/** Call `fn` when `el`'s content box changes size (and once at the start). Returns how to stop. */
export function observeSize(el: Element, fn: Size): () => void {
  observer ??= new ResizeObserver((entries) => {
    for (const entry of entries) {
      const list = watchers.get(entry.target)
      if (!list) continue
      const box = entry.contentRect
      for (const cb of [...list]) {
        try {
          cb(box.width, box.height)
        } catch (e) {
          console.error('a component size callback failed:', e)
        }
      }
    }
  })
  let list = watchers.get(el)
  if (!list) {
    list = new Set()
    watchers.set(el, list)
    observer.observe(el)
  }
  list.add(fn)
  return () => {
    const now = watchers.get(el)
    if (!now) return
    now.delete(fn)
    if (!now.size) {
      watchers.delete(el)
      observer?.unobserve(el)
    }
    // Nothing is watched any more: nothing is running.
    if (!watchers.size) {
      observer?.disconnect()
      observer = null
    }
  }
}

// ---- the popup layer -------------------------------------------------------------
let layer: HTMLElement | null = null

/** The element popups (lists, cards) go in, above panels. Created when first needed, removed when empty. */
export function popupLayer(): HTMLElement {
  if (!layer) {
    layer = document.createElement('div')
    layer.setAttribute('data-tk-part', 'component.layer')
    layer.className = 'tk-layer'
    document.body.append(layer)
  }
  return layer
}

/** Put `el` in the popup layer; `remove` takes it out (and the layer with it when it's empty). */
export function addToLayer(el: HTMLElement): { remove(): void } {
  popupLayer().append(el)
  return {
    remove() {
      el.remove()
      if (layer && !layer.childElementCount) {
        layer.remove()
        layer = null
      }
    },
  }
}
