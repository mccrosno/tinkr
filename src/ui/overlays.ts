// The window's side of `api.ui`: overlays, element watchers and modifications, and the
// one place that notices changes and brings them all up to date, at most once per frame.
// Nothing is observed while no plugin is using any of it.

import type { Disposable, Modification, Overlay, Rect, Target, TextBox } from '../plugins/api'
import { isHidden } from '../plugins/hidden'
import { watchPage } from './changes'
import { FrameLoop, newStats, type FrameStats } from './frame'
import { clipAround, intersect, relativeTo, sameRect } from './geometry'
import { Grabs, rememberWord, type GrabOwner } from './grab'
import { Modifications, PENDING_CARDS } from './modify'
import { PartIndex } from './partIndex'
import { findElements, parseTarget, type Query } from './targets'
import { readWords, toLines, toWords, type Word } from './textRects'
import { clips, toRect, viewport, visibleRect } from './visible'

/** Reports a plugin's callback going wrong; `what` names it. */
export type Report = (what: string, error: unknown) => void

/** Wraps a plugin's callbacks, and says where their problems go. */
export interface Callbacks {
  guard<A extends unknown[]>(what: string, fn: (...args: A) => unknown): (...args: A) => void
  error: Report
  /** The plugin they belong to. */
  plugin?: string
  warn(message: string): void
}

/** Above the dock and title bar; below notifications (900), the palette (1000) and menus (1001). */
const BASE_LAYER = 800
/** For an overlay on a notification, the palette or a menu: just above those. */
const POPUP_LAYER = 1002
const POPUPS = '[data-tk-part~="toast"], [data-tk-part~="alert"], [data-tk-part~="palette"], [data-tk-part~="menu"]'
/** What no overlay may cover: the window's buttons, and cards waiting for the user's answer. */
const KEEP_CLEAR = `[data-tk-part~="window.controls"], ${PENDING_CARDS}`

/** Where every part lookup goes, so an unchanged page isn't scanned again. */
const parts = new PartIndex()

/** The first match that can be seen, with the area of it that can. */
function firstVisible(query: Query) {
  for (const el of findElements(query, parts)) {
    const seen = visibleRect(el)
    if (seen) return { el, seen }
  }
  return null
}

const lookUp = (target: Target) => findElements(parseTarget(target), parts)

interface Pointer {
  x: number
  y: number
  down: boolean
}

/** Where the mouse is (window coordinates), followed once the first overlay exists. */
function followPointer() {
  let at: Pointer | null = null
  const move = (e: PointerEvent) => (at = { x: e.clientX, y: e.clientY, down: e.buttons !== 0 })
  for (const type of ['pointermove', 'pointerdown', 'pointerup'] as const) window.addEventListener(type, move, true)
  document.documentElement.addEventListener('pointerleave', () => (at = null))
  window.addEventListener('blur', () => (at = null))
  return () => at
}

export interface OverlayOptions {
  over?: Target
  clip?: boolean
}

/** An overlay as it is now, for the report Claude reads (see inspectPage.ts). */
export interface OverlayState {
  over: Target | undefined
  clip: boolean
  /** In window coordinates; null while its target is off screen. */
  area: Rect | null
  /** What the plugin's own content sits in. */
  el: HTMLElement
  changeListeners: number
  /** One per `onFrame` listener. */
  frames: FrameStats[]
  /** Words it has grabbed. */
  grabs: number
}

class PluginOverlay implements GrabOwner {
  readonly el = document.createElement('div')
  /** The outer box: where drawing may show. `el` sits inside it, over the whole target. */
  private box = document.createElement('div')
  private query: Query | null
  private clip: boolean
  /** The target's rectangle in the window, or null while it can't be seen. */
  private area: Rect | null = null
  private target: Element | null = null
  private surface: HTMLCanvasElement | null = null
  private changeListeners = new Set<() => void>()
  private frameStops = new Set<() => void>()
  /** Also kept for a listener the loop has stopped, until the plugin disposes it. */
  private frameStats = new Set<FrameStats>()
  private over: Target | undefined
  private sizes: ResizeObserver
  /** Elements the plugin has measured; a change of their size counts as a change. */
  private measured = new Set<Element>()
  private placed = ''
  removed = false

  constructor(
    private ui: UiHost,
    readonly plugin: string,
    options: OverlayOptions,
    readonly callbacks: Callbacks,
  ) {
    this.over = options.over
    this.query = options.over === undefined ? null : parseTarget(options.over)
    this.clip = options.clip !== false
    this.box.dataset.tkOverlay = plugin
    // Inline, so a stylesheet can't make an overlay catch clicks or cover the dialogs.
    this.box.style.cssText = 'position: fixed; display: none; margin: 0; padding: 0; border: 0; pointer-events: none;'
    this.el.dataset.tkOverlayBody = ''
    this.el.style.cssText = 'position: absolute; pointer-events: none;'
    this.box.append(this.el)
    this.sizes = new ResizeObserver(() => ui.dirty())
    ui.layer().append(this.box)
  }

  /** The target's rectangle now. Also remembers which element it is. */
  private measure(): { area: Rect; seen: Rect; popup: boolean } | null {
    if (!this.query) return { area: viewport(), seen: viewport(), popup: false }
    const found = firstVisible(this.query)
    if (found?.el !== this.target) {
      this.target = found?.el ?? null
      if (found) this.follow(found.el)
    }
    if (!found) return null
    return { area: toRect(found.el.getBoundingClientRect()), seen: found.seen, popup: !!found.el.closest(POPUPS) }
  }

  /**
   * Notice when `el` changes size. The page can be laid out again with nothing in it
   * changing (the message box growing as text is put in it, say), so the things a plugin
   * measures are watched too.
   */
  private follow(el: Element) {
    if (this.measured.has(el)) return
    this.measured.add(el)
    this.sizes.observe(el)
  }

  /** Stop watching elements that have left the page. */
  forgetGone() {
    for (const el of this.measured) {
      if (el.isConnected) continue
      this.measured.delete(el)
      this.sizes.unobserve(el)
    }
  }

  /** Move to where the target is now. `holes` are the areas to stay out of. */
  place(holes: Rect[]) {
    const now = isHidden(this.plugin) ? null : this.measure()
    this.area = now?.area ?? null
    if (!now) {
      this.box.style.display = 'none'
      this.placed = ''
      return
    }
    const { area } = now
    const frame = this.clip ? now.seen : viewport()
    const layer = now.popup ? POPUP_LAYER : BASE_LAYER
    const path = clipAround(frame, holes)
    const placed = JSON.stringify([frame, area, layer, path, devicePixelRatio])
    if (placed === this.placed) return
    this.placed = placed
    Object.assign(this.box.style, {
      display: 'block',
      left: `${frame.x}px`,
      top: `${frame.y}px`,
      width: `${frame.width}px`,
      height: `${frame.height}px`,
      overflow: this.clip ? 'hidden' : 'visible',
      zIndex: String(layer),
      clipPath: path,
    })
    Object.assign(this.el.style, {
      left: `${area.x - frame.x}px`,
      top: `${area.y - frame.y}px`,
      width: `${area.width}px`,
      height: `${area.height}px`,
    })
    this.sizeCanvas()
  }

  private sizeCanvas() {
    const canvas = this.surface
    if (!canvas || !this.area) return
    const { width, height } = this.area
    const w = Math.round(width * devicePixelRatio)
    const h = Math.round(height * devicePixelRatio)
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    // Setting the size clears the canvas, so only when it really changed.
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
      canvas.getContext('2d')?.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
    }
  }

  notify() {
    for (const listener of this.changeListeners) listener()
  }

  state(): OverlayState {
    // Frames don't run while the window is hidden, so it may not have followed yet.
    if (!this.removed) this.place(this.ui.holes())
    return {
      over: this.over,
      clip: this.clip,
      area: this.area,
      el: this.el,
      changeListeners: this.changeListeners.size,
      frames: [...this.frameStats],
      grabs: this.ui.grabs.countOf(this),
    }
  }

  shownAt() {
    return this.removed ? null : this.area
  }

  /**
   * Has the target moved without any change being noticed (a CSS animation, say)? Only
   * asked while it's visible; becoming visible is a change to the page.
   */
  private moved() {
    if (!this.area) return false
    const now = this.query ? (this.target?.isConnected ? toRect(this.target.getBoundingClientRect()) : null) : viewport()
    return !sameRect(now, this.area)
  }

  /** Window coordinates to the overlay's. */
  private local = <T extends Rect>(r: T): T => ({ ...r, ...relativeTo(r, this.area!) })

  /** The target's place now, so what's measured matches it even between frames. */
  private refresh() {
    if (this.removed || !this.area) return false
    if (this.moved()) {
      this.place(this.ui.holes())
      this.ui.grabs.refresh(this)
    }
    return !!this.area
  }

  api(): Overlay {
    const overlay = this
    return {
      el: this.el,
      get width() {
        return overlay.area?.width ?? 0
      },
      get height() {
        return overlay.area?.height ?? 0
      },
      get visible() {
        return !!overlay.area
      },
      rect: (target) => {
        const query = parseTarget(target)
        if (!overlay.refresh()) return null
        const found = firstVisible(query)
        if (found) overlay.follow(found.el)
        return found ? overlay.local(found.seen) : null
      },
      rects: (target) => {
        const elements = lookUp(target)
        if (!overlay.refresh()) return []
        return elements.flatMap((el) => {
          overlay.follow(el)
          const seen = visibleRect(el)
          return seen ? [overlay.local(seen)] : []
        })
      },
      textRects: (target, options = {}): TextBox[] => {
        const elements = lookUp(target)
        if (!overlay.refresh()) return []
        const words: Word[] = []
        for (const el of elements) {
          // A match inside another match has been read already.
          if (elements.some((other) => other !== el && other.contains(el))) continue
          let seen = visibleRect(el)
          overlay.follow(el)
          // The element's own scrolling cuts off its text, as an ancestor's would.
          if (seen && clips(getComputedStyle(el))) seen = intersect(seen, toRect(el.getBoundingClientRect()))
          if (seen) readWords(el, seen, words, overlay.ui.grabs.taken)
        }
        if (options.by !== 'word') return toLines(words).map(overlay.local)
        return toWords(words).map((word, i) => {
          const box = overlay.local(word)
          const { node, start } = words[i]
          rememberWord(box, { node: node!, start: start!, text: box.text })
          return box
        })
      },
      grab: (box) => (overlay.refresh() ? overlay.ui.grabs.take(overlay, box) : null),
      // Filled in by uiApi.ts, which knows the plugin's permissions.
      confinePointer: () => null,
      pointer: () => {
        const at = overlay.ui.pointer()
        if (!at || !overlay.refresh()) return null
        return { x: at.x - overlay.area!.x, y: at.y - overlay.area!.y, down: at.down }
      },
      canvas: () => {
        if (!overlay.surface) {
          overlay.surface = document.createElement('canvas')
          overlay.surface.style.cssText = 'position: absolute; left: 0; top: 0;'
          overlay.surface.width = 0
          overlay.el.prepend(overlay.surface)
          overlay.sizeCanvas()
        }
        return overlay.surface.getContext('2d')!
      },
      onDidChange: (listener) => {
        const wrapped = overlay.callbacks.guard('an overlay.onDidChange listener', () => listener())
        if (!overlay.removed) overlay.changeListeners.add(wrapped)
        // Once soon, so a plugin can do all its measuring here.
        overlay.ui.dirty()
        return { dispose: () => overlay.changeListeners.delete(wrapped) }
      },
      onFrame: (listener) => {
        if (overlay.removed) return { dispose: () => {} }
        const stats = newStats()
        overlay.frameStats.add(stats)
        const stop = overlay.ui.frames.add({
          stats,
          active: () => {
            if (overlay.moved()) overlay.ui.dirty()
            return overlay.refresh()
          },
          run: listener,
          failed: (e, stopped) => overlay.callbacks.error(stopped ? 'an overlay.onFrame listener failed again and again, so it was stopped' : 'an overlay.onFrame listener', e),
          slow: (ms) => overlay.callbacks.warn(`an overlay.onFrame listener takes ${Math.round(ms)} ms a frame, which makes Tinkr sluggish`),
        })
        overlay.frameStops.add(stop)
        return {
          dispose: () => {
            stop()
            overlay.frameStops.delete(stop)
            overlay.frameStats.delete(stats)
          },
        }
      },
      dispose: () => overlay.dispose(),
    }
  }

  dispose() {
    if (this.removed) return
    this.removed = true
    for (const stop of this.frameStops) stop()
    this.frameStops.clear()
    this.frameStats.clear()
    this.changeListeners.clear()
    this.sizes.disconnect()
    this.measured.clear()
    this.ui.grabs.releaseAll(this)
    this.box.remove()
    this.area = null
    this.ui.remove(this)
  }
}

interface Watcher {
  query: Query
  plugin?: string
  call: (el: HTMLElement) => void
  /** The elements it has been told about, with the way to undo what it did to each. */
  seen: Map<HTMLElement, () => void>
}

export class UiHost {
  readonly frames = new FrameLoop()
  readonly grabs = new Grabs(() => this.dirty())
  readonly modifications = new Modifications<HTMLElement>({
    find: (query) => findElements(query, parts),
    pendingCards: () => parts.querySelectorAll(PENDING_CARDS),
    probe: () => document.createElement('div').style,
  })
  private overlays = new Set<PluginOverlay>()
  private watchers = new Set<Watcher>()
  private stopWatching: (() => void) | null = null
  private pending = false
  private layerEl: HTMLElement | null = null
  private pointerAt: (() => Pointer | null) | null = null

  /** The element in <body> that holds every overlay. */
  layer() {
    if (!this.layerEl) {
      this.layerEl = document.createElement('div')
      this.layerEl.dataset.tkOverlay = 'layer'
      document.body.append(this.layerEl)
    }
    return this.layerEl
  }

  pointer() {
    return this.pointerAt?.() ?? null
  }

  holes(): Rect[] {
    return parts.querySelectorAll(KEEP_CLEAR).flatMap((el) => visibleRect(el) ?? [])
  }

  findAll(target: Target) {
    return lookUp(target)
  }

  /** The overlays one plugin has, in the order it made them. */
  overlaysOf(plugin: string): OverlayState[] {
    return [...this.overlays].filter((o) => o.plugin === plugin).map((o) => o.state())
  }

  /** The plugins with an overlay in the window. */
  overlayPlugins() {
    return [...new Set([...this.overlays].map((o) => o.plugin))]
  }

  overlay(plugin: string, options: OverlayOptions, callbacks: Callbacks): Overlay {
    const overlay = new PluginOverlay(this, plugin, options, callbacks)
    this.pointerAt ??= followPointer()
    this.overlays.add(overlay)
    this.listen()
    overlay.place(this.holes())
    return overlay.api()
  }

  watch(target: Target, fn: (el: HTMLElement) => void | (() => void), callbacks: Callbacks): Disposable {
    const watcher: Watcher = {
      query: parseTarget(target),
      plugin: callbacks.plugin,
      seen: new Map(),
      call: (el) => {
        let cleanup: unknown
        // Remembered first: `fn` may change the page, and mustn't be called for `el` again.
        watcher.seen.set(el, () => {
          if (typeof cleanup === 'function') callbacks.guard('a ui.watch cleanup', cleanup as () => void)()
        })
        callbacks.guard('a ui.watch callback', () => {
          cleanup = fn(el)
        })()
      },
    }
    this.watchers.add(watcher)
    this.listen()
    this.sync(watcher)
    return {
      dispose: () => {
        if (!this.watchers.delete(watcher)) return
        for (const undo of watcher.seen.values()) undo()
        watcher.seen.clear()
        this.idle()
      },
    }
  }

  private sync(watcher: Watcher) {
    const found = new Set(isHidden(watcher.plugin) ? [] : findElements(watcher.query, parts))
    for (const [el, undo] of watcher.seen) {
      if (found.has(el)) continue
      watcher.seen.delete(el)
      undo()
    }
    for (const el of found) if (this.watchers.has(watcher) && !watcher.seen.has(el)) watcher.call(el)
  }

  modify(plugin: string, target: Target, styles: unknown, callbacks: Callbacks): Modification {
    this.listen()
    try {
      return this.modifications.add(plugin, target, styles, callbacks.warn, () => this.idle())
    } catch (e) {
      this.idle()
      throw e
    }
  }

  /** Something may have moved: bring everything up to date before the next frame is drawn. */
  dirty() {
    if (this.pending || !this.stopWatching) return
    this.pending = true
    requestAnimationFrame(() => {
      this.pending = false
      this.update()
    })
  }

  private update() {
    for (const watcher of [...this.watchers]) this.sync(watcher)
    // Before overlays measure, so they see where elements have been moved to.
    this.modifications.sync()
    const holes = this.overlays.size ? this.holes() : []
    for (const overlay of this.overlays) {
      overlay.forgetGone()
      overlay.place(holes)
    }
    this.grabs.refresh()
    for (const overlay of [...this.overlays]) overlay.notify()
  }

  remove(overlay: PluginOverlay) {
    this.overlays.delete(overlay)
    this.idle()
  }

  private listen() {
    this.stopWatching ??= watchPage(() => this.dirty())
  }

  /** Stop observing the page once nothing needs it. */
  private idle() {
    if (this.overlays.size || this.watchers.size || this.modifications.size) return
    this.stopWatching?.()
    this.stopWatching = null
    parts.stop()
    this.layerEl?.remove()
    this.layerEl = null
  }
}

let host: UiHost | null = null
/** The window's `UiHost` (made on first use). */
export const uiHost = () => (host ??= new UiHost())
