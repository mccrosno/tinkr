// Bundles: what an interactive element must carry to work as a control (its attributes, and
// the handlers Tinkr runs for it), written by a control's headless part and applied by
// whoever draws it. See docs/design/skins-3.1.0.md §1.3.
//
// Internal in 3.1.0 step 1: the built-in controls draw from bundles already, so the same
// behaviour can later be placed by any skin. The skin runtime (src/kit/skin/) builds on this.

/** The DOM events a bundle can handle. */
export type BundleEvent = 'click' | 'dblclick' | 'keydown' | 'pointerdown' | 'mousedown' | 'focusin' | 'focusout' | 'input' | 'contextmenu'

export type BundleHandler = (e: Event, el: HTMLElement) => void

/** What an element must carry to work as a control. Written by the headless part, applied by a binder. */
export interface Bundle {
  /** Unique within the control; becomes data-tk-key. Focus, patching and delegation find elements by it. */
  readonly key: string
  /** role, aria-*, tabindex, title, disabled, data-tk-part, data-tk-state… null leaves the attribute off. */
  readonly attrs: Readonly<Record<string, string | null>>
  /** Handlers by DOM event, run through one delegated listener per event type on the control's root. */
  readonly on: Readonly<Partial<Record<BundleEvent, BundleHandler>>>
  /** What element the bundle must land on. 'button' = a <button>; 'focusable' = button or [tabindex]. */
  readonly needs: 'button' | 'focusable' | 'region' | 'any'
  /** A skin that doesn't place it fails conformance. */
  readonly required: boolean
  /** Protected actions only: text written into the element. */
  readonly text?: string
}

/** A resolved icon: skins never look names up, so theme and plugin icons apply everywhere. */
export interface IconRef {
  /** SVG path data on a 24x24 grid. */
  readonly d: string
  /** The icon's name, when it was given by name. */
  readonly name?: string
}

/** A frozen bundle. */
export function makeBundle(key: string, attrs: Record<string, string | null>, on: Partial<Record<BundleEvent, BundleHandler>> = {}, options: { needs?: Bundle['needs']; required?: boolean; text?: string } = {}): Bundle {
  const bundle: Bundle = { key, attrs: Object.freeze({ ...attrs }), on: Object.freeze({ ...on }), needs: options.needs ?? 'any', required: options.required ?? true }
  if (options.text !== undefined) (bundle as { text?: string }).text = options.text
  return Object.freeze(bundle)
}

/** Two bundles that would write the same attributes and text. Handlers aren't compared: they're always looked up afresh. */
export function sameAttrs(a: Bundle | undefined, b: Bundle): boolean {
  if (!a || a.key !== b.key || a.text !== b.text) return false
  const ak = Object.keys(a.attrs)
  if (ak.length !== Object.keys(b.attrs).length) return false
  return ak.every((k) => a.attrs[k] === b.attrs[k])
}

/**
 * Holds one control's bound elements by bundle key, writes bundle attributes, and runs their
 * handlers through delegated listeners on the root.
 */
export interface Binder {
  /**
   * Apply `bundle` to `el`. Only attributes that changed since the bundle last bound to the same
   * element are written, so what others add (the runtime's parts on a component's root) stays.
   */
  bind(el: Element, bundle: Bundle): void
  /** Forget a key (its element left the control). */
  drop(key: string): void
  /** The element carrying a key. */
  el(key: string): HTMLElement | undefined
  /** The key of the nearest bound element at or above `target`, inside this control. */
  keyOf(target: EventTarget | null): string | null
  /**
   * One listener per event type on `root`, running the current bundles' handlers innermost first.
   * `gate`, when given, says whether a key's handlers may run now (a protected action stays
   * inert until its checks pass).
   */
  listen(root: Element, events: readonly BundleEvent[], signal: AbortSignal, gate?: (key: string) => boolean): void
}

export function createBinder(): Binder {
  const els = new Map<string, HTMLElement>()
  const bundles = new Map<string, Bundle>()
  const owned = new WeakMap<Element, string>()
  /** A bundle's own words, as a text node of their own, so the icons a skin puts beside them stay. */
  const words = new WeakMap<Element, Text>()

  function writeText(el: Element, text: string) {
    let node = words.get(el)
    if (!node || node.parentNode !== el) {
      node = el.ownerDocument.createTextNode(text)
      words.set(el, node)
      el.append(node)
    } else if (node.data !== text) node.data = text
  }

  function write(el: Element, name: string, value: string | null) {
    if (value === null) el.removeAttribute(name)
    else if (el.getAttribute(name) !== value) el.setAttribute(name, value)
  }

  function keyOf(target: EventTarget | null): string | null {
    let node = target instanceof Element ? target : null
    while (node) {
      const key = owned.get(node)
      if (key !== undefined && els.get(key) === node) return key
      node = node.parentElement
    }
    return null
  }

  return {
    bind(el, bundle) {
      const html = el as HTMLElement
      const prev = els.get(bundle.key) === html ? bundles.get(bundle.key) : undefined
      if (prev !== bundle) {
        if (!prev) write(el, 'data-tk-key', bundle.key)
        for (const [name, value] of Object.entries(bundle.attrs)) {
          if (!prev || prev.attrs[name] !== value) write(el, name, value)
        }
        if (prev) for (const name of Object.keys(prev.attrs)) if (!(name in bundle.attrs)) el.removeAttribute(name)
        if (bundle.text !== undefined) writeText(el, bundle.text)
      }
      // An element that moved to another key is no longer the old key's.
      const was = owned.get(el)
      if (was !== undefined && was !== bundle.key && els.get(was) === html) {
        els.delete(was)
        bundles.delete(was)
      }
      els.set(bundle.key, html)
      bundles.set(bundle.key, bundle)
      owned.set(el, bundle.key)
    },
    drop(key) {
      els.delete(key)
      bundles.delete(key)
    },
    el: (key) => els.get(key),
    keyOf,
    listen(root, events, signal, gate) {
      for (const type of events) {
        root.addEventListener(type, (e) => {
          let node = e.target instanceof Element ? e.target : null
          while (node) {
            const key = owned.get(node)
            if (key !== undefined && els.get(key) === node) {
              const handler = bundles.get(key)?.on[type]
              if (handler && (!gate || gate(key))) handler(e, node as HTMLElement)
            }
            if (node === root) break
            node = node.parentElement
          }
        }, { signal })
      }
    },
  }
}
