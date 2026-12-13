// Conformance: does what a skin drew still work as the control? (docs/design/skins-3.1.0.md §3)
//
// Structural checks run after every mount and update of a skin that isn't Tinkr's own, in the
// page and in `bun test`. They never report what's on screen, only which check failed and the
// bundle's key (the "no screen text in reports" rule of ui/inspect.ts):
//
//   missing / duplicate  every required bundle is placed exactly once
//   needs-button …       on the element it needs
//   attrs / text         with every attribute (and a protected action's word) as the bundle set it
//   name                 something to press has a name
//   labels               an item the user asked to see named shows its name
//   order                list items are in VM order in the DOM (reading and tab order)
//   port                 every required port is placed
//
// Geometric checks (protected targets only, in the page): big enough, visible, not covered,
// readable. They need layout, so they take a `Geometry` that tests can fake.

import { bundlesOf, type Contract, type FoundBundle } from './contract'

export type CheckName =
  | 'missing' | 'duplicate' | 'needs-button' | 'needs-focusable' | 'attrs' | 'text' | 'name' | 'labels' | 'order' | 'port'
  | 'small' | 'hidden' | 'covered' | 'offscreen' | 'contrast' | 'font'
  | 'threw' | 'slow' | 'escape-hatch' | 'region'
  /** Scrolled out of its scroller: not a failure, the action waits unarmed until it is shown. */
  | 'scrolled'

/** Checks that mean "not now" rather than "wrong": the action stays unarmed, nothing falls back. */
export const WAITING: ReadonlySet<CheckName> = new Set(['scrolled'])

export interface SkinProblem {
  readonly check: CheckName
  /** The bundle's key, or the port's name. */
  readonly key: string | null
  readonly message: string
}

const quoteAttr = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

/** Text nodes inside `el` (not their words: whether one equals `want`, or any isn't blank). */
function hasText(el: Element, want?: string): boolean {
  const walker = el.ownerDocument.createTreeWalker(el, 4 /* SHOW_TEXT */)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const data = (n as Text).data.replace(/\s+/g, ' ').trim()
    if (want === undefined ? data !== '' : data === want) return true
  }
  return false
}

export interface StructuralOptions {
  /** A view's ports, which must be inside `root`. */
  ports?: Readonly<Record<string, HTMLElement>>
  /** Attributes the host owns on some keys for now (a protected action while it is checked). */
  owned?: (key: string, attr: string) => boolean
}

/** The structural checks on what a skin drew for `vm` under `root`. Empty when it conforms. */
export function checkStructure(contract: Contract, vm: unknown, root: Element, options: StructuralOptions = {}): SkinProblem[] {
  const problems: SkinProblem[] = []
  const found = bundlesOf(contract, vm)
  const placed = new Map<FoundBundle, Element>()
  // One pass over the skin's keyed elements, not a query per bundle.
  const byKey = new Map<string, Element[]>()
  const keyed = root.hasAttribute('data-tk-key') ? [root, ...root.querySelectorAll('[data-tk-key]')] : root.querySelectorAll('[data-tk-key]')
  for (const el of keyed) {
    const k = el.getAttribute('data-tk-key')!
    const list = byKey.get(k)
    if (list) list.push(el)
    else byKey.set(k, [el])
  }
  for (const f of found) {
    const { bundle, shape } = f
    const key = bundle.key
    const els = byKey.get(key) ?? []
    const required = shape.required !== false
    if (els.length === 0) {
      if (required) problems.push({ check: 'missing', key, message: `${f.canonical} "${key}" isn't drawn` })
      continue
    }
    if (els.length > 1) {
      problems.push({ check: 'duplicate', key, message: `${f.canonical} "${key}" is drawn ${els.length} times` })
      continue
    }
    const el = els[0]!
    placed.set(f, el)
    const tag = el.tagName.toLowerCase()
    if (shape.needs === 'button' && tag !== 'button') problems.push({ check: 'needs-button', key, message: `${f.canonical} "${key}" is a <${tag}>, needs a <button>` })
    if (shape.needs === 'focusable' && tag !== 'button' && !el.hasAttribute('tabindex')) problems.push({ check: 'needs-focusable', key, message: `${f.canonical} "${key}" is a <${tag}> nobody can focus` })
    for (const [name, value] of Object.entries(bundle.attrs)) {
      if (options.owned?.(key, name)) continue
      const actual = el.getAttribute(name)
      const ok =
        name === 'data-tk-part' && value !== null && actual !== null
          ? value.split(/\s+/).every((p) => actual.split(/\s+/).includes(p)) // the kit adds component parts to a root
          : actual === value
      if (!ok) problems.push({ check: 'attrs', key, message: `${f.canonical} "${key}": ${name} was changed` })
    }
    // Spacing aside (a detail keeps its line breaks), on both sides.
    if (bundle.text !== undefined && (el.textContent ?? '').replace(/\s+/g, ' ').trim() !== bundle.text.replace(/\s+/g, ' ').trim()) {
      problems.push({ check: 'text', key, message: `${f.canonical} "${key}": its word isn't the one Tinkr wrote` })
    }
    const interactive = shape.needs === 'button' || shape.needs === 'focusable'
    if (interactive && !el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby') && !hasText(el)) {
      problems.push({ check: 'name', key, message: `${f.canonical} "${key}" has no name` })
    }
    const owner = f.owner
    if (owner.showLabel === true && typeof owner.label === 'string' && owner.label && !hasText(el, owner.label.replace(/\s+/g, ' ').trim())) {
      problems.push({ check: 'labels', key, message: `${f.canonical} "${key}" doesn't show its name, which the user asked to see` })
    }
  }
  // Items in VM order.
  const lists = new Map<string, Element[]>()
  for (const [f, el] of placed) {
    if (f.list === null) continue
    const k = f.canonical
    if (!lists.has(k)) lists.set(k, [])
    lists.get(k)![f.index] = el
  }
  for (const [canonical, els] of lists) {
    const inOrder = els.filter(Boolean)
    for (let i = 1; i < inOrder.length; i++) {
      if (!(inOrder[i - 1]!.compareDocumentPosition(inOrder[i]!) & 4 /* FOLLOWING */)) {
        problems.push({ check: 'order', key: null, message: `${canonical} is drawn out of order: reading and Tab follow the view-model` })
        break
      }
    }
  }
  for (const name of contract.ports ?? []) {
    const port = options.ports?.[name]
    if (!port || (port !== root && !root.contains(port))) problems.push({ check: 'port', key: name, message: `the port "${name}" isn't placed` })
  }
  return problems
}

// ---- geometry (protected targets) ------------------------------------------------------

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** What geometric checks read from the page; tests give a fake. */
export interface Geometry {
  rect(el: Element): Box
  style(el: Element): Pick<CSSStyleDeclaration, 'display' | 'visibility' | 'opacity' | 'transform' | 'color' | 'backgroundColor' | 'fontSize'> & { overflowX?: string; overflowY?: string }
  hit(x: number, y: number): Element | null
  viewport(): { width: number; height: number }
  /**
   * Is a finite animation or transition still running on `el`, around it or inside it? Then
   * what it looks like now is on its way somewhere else (a theme's rows rising in), and a
   * failure waits. In a window in the background those don't move at all, so a card that
   * arrives there would otherwise read as see-through. Only running ones ending within `MOVING_MAX_MS` count.
   */
  moving?(el: Element): boolean
}

/** The longest animation that counts as a card still coming in (`Geometry.moving`). */
export const MOVING_MAX_MS = 5000

export const pageGeometry: Geometry = {
  rect: (el) => el.getBoundingClientRect(),
  style: (el) => getComputedStyle(el),
  hit: (x, y) => document.elementFromPoint(x, y),
  viewport: () => ({ width: window.innerWidth, height: window.innerHeight }),
  moving: (el) => {
    if (typeof document.getAnimations !== 'function') return false
    return document.getAnimations().some((a) => {
      // Running, and short: an entrance. A paused one, or one that lasts, would only keep the
      // card waiting where the plain look should step in.
      if (a.playState !== 'running') return false
      const end = Number(a.effect?.getComputedTiming().endTime)
      if (!Number.isFinite(end) || end > MOVING_MAX_MS) return false
      const target = (a.effect as KeyframeEffect | null)?.target
      return target instanceof Element && (target.contains(el) || el.contains(target))
    })
  },
}

/** WCAG 2.2 target size (minimum). */
export const MIN_TARGET = 24
export const MIN_FONT = 11
const MAX_WALK = 15

/** The scale a CSS transform applies (1 when none). */
function scaleOf(transform: string): number {
  const m = /^matrix\(([^)]+)\)$/.exec(transform) ?? /^matrix3d\(([^)]+)\)$/.exec(transform)
  if (!m) return 1
  const v = m[1]!.split(',').map(Number)
  const [a, b] = [v[0]!, v[1]!]
  const [c, d] = transform.startsWith('matrix3d') ? [v[4]!, v[5]!] : [v[2]!, v[3]!]
  return Math.min(Math.hypot(a, b), Math.hypot(c, d))
}

function rgba(color: string): [number, number, number, number] | null {
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(color.trim())
  if (!m) return null
  const alpha = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4])
  return [Number(m[1]), Number(m[2]), Number(m[3]), alpha]
}

const luminance = ([r, g, b]: number[]) => {
  const ch = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * ch(r!) + 0.7152 * ch(g!) + 0.0722 * ch(b!)
}

/** The contrast of `el`'s text with the nearest opaque background, or null when it can't be told. */
export function contrastOf(el: Element, geo: Geometry): number | null {
  const fg = rgba(geo.style(el).color)
  if (!fg) return null
  let node: Element | null = el
  for (let i = 0; node && i < MAX_WALK * 2; i++, node = node.parentElement) {
    const bg = rgba(geo.style(node).backgroundColor)
    if (bg && bg[3] >= 0.99) {
      const [l1, l2] = [luminance(fg), luminance(bg)].sort((a, b) => b - a)
      return (l1! + 0.05) / (l2! + 0.05)
    }
    if (bg && bg[3] > 0) return null // see-through over something else: unknown, which doesn't fail
  }
  return null
}

/** What of `r` its scrolling ancestors leave in view (the viewport aside): `r` itself when none clip it. */
function scrolledBox(el: Element, r: Box, geo: Geometry): { shown: Box; room: { width: number; height: number } } {
  let [left, top, right, bottom] = [r.left, r.top, r.left + r.width, r.top + r.height]
  // How much the scrolling areas could show at most, wherever they're scrolled to.
  let [roomW, roomH] = [Infinity, Infinity]
  let node = el.parentElement
  for (let i = 0; node && i < MAX_WALK * 4; i++, node = node.parentElement) {
    const s = geo.style(node)
    const scrolls = (v: string | undefined) => v === 'auto' || v === 'scroll'
    if (!scrolls(s.overflowX) && !scrolls(s.overflowY)) continue
    const c = geo.rect(node)
    if (scrolls(s.overflowX)) {
      ;[left, right] = [Math.max(left, c.left), Math.min(right, c.left + c.width)]
      roomW = Math.min(roomW, c.width)
    }
    if (scrolls(s.overflowY)) {
      ;[top, bottom] = [Math.max(top, c.top), Math.min(bottom, c.top + c.height)]
      roomH = Math.min(roomH, c.height)
    }
  }
  return { shown: { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }, room: { width: roomW, height: roomH } }
}

/**
 * The geometric checks on protected elements (`keys`: the action bundles, plus `texts`: verb and
 * detail). Empty when every one is big enough, visible, uncovered and readable. Text is hit-tested
 * too: a cover over the command with Allow left clear is the case that matters most.
 */
export function checkGeometry(root: Element, keys: readonly string[], geo: Geometry = pageGeometry, texts: readonly string[] = []): SkinProblem[] {
  const problems: SkinProblem[] = []
  const find = (key: string) => (root.matches(`[data-tk-key="${quoteAttr(key)}"]`) ? root : root.querySelector(`[data-tk-key="${quoteAttr(key)}"]`))
  const visible = (el: Element, key: string) => {
    let node: Element | null = el
    for (let i = 0; node && i < MAX_WALK; i++, node = node.parentElement) {
      const s = geo.style(node)
      if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse') return void problems.push({ check: 'hidden', key, message: `"${key}" is hidden` })
      if (parseFloat(s.opacity || '1') < 0.9) return void problems.push({ check: 'hidden', key, message: `"${key}" is see-through` })
      if (s.transform && s.transform !== 'none' && scaleOf(s.transform) < 0.9) return void problems.push({ check: 'hidden', key, message: `"${key}" is shrunk` })
    }
  }
  // The centre and four points inset from the corners, where they can be seen.
  const covered = (el: Element, r: Box, shown: Box, key: string) => {
    const vp = geo.viewport()
    const points = [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]] as const
    for (const [fx, fy] of points) {
      const x = r.left + r.width * fx
      const y = r.top + r.height * fy
      if (x < 0 || y < 0 || x >= vp.width || y >= vp.height) continue
      if (x < shown.left || y < shown.top || x >= shown.left + shown.width || y >= shown.top + shown.height) continue
      const at = geo.hit(x, y)
      if (!at || (at !== el && !el.contains(at))) return void problems.push({ check: 'covered', key, message: `"${key}" is covered by something else` })
    }
  }
  for (const key of keys) {
    const el = find(key)
    if (!el) {
      problems.push({ check: 'missing', key, message: `"${key}" isn't drawn` })
      continue
    }
    const r = geo.rect(el)
    if (r.width < MIN_TARGET || r.height < MIN_TARGET) problems.push({ check: 'small', key, message: `"${key}" is ${Math.round(r.width)}×${Math.round(r.height)} px, under ${MIN_TARGET}×${MIN_TARGET}` })
    visible(el, key)
    const vp = geo.viewport()
    // A card further down the chat than you've scrolled is waiting, not hidden by a skin.
    const { shown, room } = scrolledBox(el, r, geo)
    if (shown.width * shown.height < (r.width * r.height) / 2) {
      // Scrolling can only help if the scrolling area is big enough to show half of it.
      if (Math.min(room.width, r.width) * Math.min(room.height, r.height) < (r.width * r.height) / 2) problems.push({ check: 'offscreen', key, message: `"${key}" can't be scrolled into view: the area it's in is too small` })
      else problems.push({ check: 'scrolled', key, message: `"${key}" is scrolled out of view` })
      continue
    }
    if (r.left + r.width <= 0 || r.top + r.height <= 0 || r.left >= vp.width || r.top >= vp.height) {
      problems.push({ check: 'offscreen', key, message: `"${key}" is outside the window` })
      continue
    }
    covered(el, r, shown, key)
    const contrast = contrastOf(el, geo)
    if (contrast !== null && contrast < 3) problems.push({ check: 'contrast', key, message: `"${key}" is hard to read (${contrast.toFixed(1)}:1, needs 3:1)` })
  }
  for (const key of texts) {
    const el = find(key)
    if (!el) continue
    const r = geo.rect(el)
    if (!r.width || !r.height) problems.push({ check: 'hidden', key, message: `"${key}" has no size` })
    visible(el, key)
    // Words someone could draw over (a different command) are checked like the buttons: what
    // can be seen of them must be them. Scrolled-away parts aren't measured.
    covered(el, r, scrolledBox(el, r, geo).shown, key)
    if (parseFloat(geo.style(el).fontSize) < MIN_FONT) problems.push({ check: 'font', key, message: `"${key}" is smaller than ${MIN_FONT} px` })
    const contrast = contrastOf(el, geo)
    if (contrast !== null && contrast < 4.5) problems.push({ check: 'contrast', key, message: `"${key}" is hard to read (${contrast.toFixed(1)}:1, needs 4.5:1)` })
  }
  return problems
}

/**
 * Checks that need layout, for any skin (checked in the page only): region bundles (the title
 * bar's drag area) have a box, and the contract's `minSize` bundles are at least 24×24 px.
 */
export function checkLayout(contract: Contract, vm: unknown, root: Element, geo: Geometry = pageGeometry): SkinProblem[] {
  const problems: SkinProblem[] = []
  const sized = new Set(contract.minSize ?? [])
  for (const f of bundlesOf(contract, vm)) {
    const region = f.shape.needs === 'region'
    if (!region && !sized.has(f.canonical)) continue
    const el = root.querySelector(`[data-tk-key="${quoteAttr(f.bundle.key)}"]`)
    if (!el) continue
    const r = geo.rect(el)
    if (region && (!r.width || !r.height)) problems.push({ check: 'region', key: f.bundle.key, message: `${f.canonical} "${f.bundle.key}" has no size` })
    if (sized.has(f.canonical) && (r.width < MIN_TARGET || r.height < MIN_TARGET)) problems.push({ check: 'small', key: f.bundle.key, message: `${f.canonical} "${f.bundle.key}" is ${Math.round(r.width)}×${Math.round(r.height)} px, under ${MIN_TARGET}×${MIN_TARGET}` })
  }
  return problems
}
