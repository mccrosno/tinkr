// tk-hover: a rich hover card (title, text, rows with colour swatches, footer) for any
// element tree, added with `api.components.attach('tk-hover', root, { resolve })`.
//
// It is the same card as the reply cards' `block.hoverCard`, written against the public
// contract. What keeps it cheap with hundreds of targets (a chart's points, a table's cells):
//  - one delegated listener per event type on `root`, never one per target;
//  - while nothing is hovered, nothing runs: `pointermove`, scroll, Escape and window
//    blur are listened to only while a target is active, and removed when it's left;
//  - the card is made the first time it's needed, filled again only when its content (or
//    `key`) changes, and measured once per show;
//  - following the pointer only writes `transform` in a frame callback: no layout is read
//    on the move path, the sizes are those cached when the card was shown.

import type { ComponentContext, ComponentDefinition } from '../../plugins/api'
import { ELLIPSIS, NUMBERS, duration, fontSize } from './displayShared'

export interface HoverRow {
  label: string
  value?: string
  /** A CSS colour for a swatch, such as "var(--tk-chart-1)". */
  color?: string
}

/** What `resolve` may return: text, or a card. `key` names the content, so the same key isn't drawn again. */
export interface HoverCardContent {
  title?: string
  body?: string
  rows?: HoverRow[]
  footer?: string
  key?: string
}

/** The card's content, checked: strings only, rows capped. */
export interface HoverView {
  title: string
  body: string
  rows: HoverRow[]
  /** Entries of `rows` past the cap (not looked at, so a long list costs nothing). */
  more: number
  footer: string
}

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export interface Size {
  width: number
  height: number
}

const MAX_ROWS = 12
/** Beside the pointer, the card keeps this far from it so it never sits under it. */
const POINT_GAP = 12
/** Under a focused element. */
const BOX_GAP = 6
/** The least room left between the card and the window's edge. */
const EDGE = 6
/** Moving on to the next target this soon after a card hid shows the next one at once. */
const WARM_MS = 400

const text = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '')

/**
 * What `resolve` returned, as something the card can show, with a key that says when it
 * changed. Null when there's nothing to show (null, empty text, a card with nothing in it).
 * Rows are read only up to the cap, however long the list is.
 */
export function normalizeHover(raw: unknown): { view: HoverView; key: string } | null {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'string' || typeof raw === 'number') {
    const body = text(raw)
    if (!body.trim()) return null
    return { view: { title: '', body, rows: [], more: 0, footer: '' }, key: `s\u0000${body}` }
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  const list = Array.isArray(o.rows) ? o.rows : []
  const rows: HoverRow[] = []
  let at = 0
  for (; at < list.length && rows.length < MAX_ROWS; at++) {
    const item = list[at]
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const row: HoverRow = { label: text(r.label) }
    if (r.value !== undefined && r.value !== null) row.value = text(r.value)
    if (typeof r.color === 'string' && r.color.trim()) row.color = r.color.trim()
    rows.push(row)
  }
  const view: HoverView = { title: text(o.title), body: text(o.body), rows, more: list.length - at, footer: text(o.footer) }
  if (!view.title.trim() && !view.body.trim() && !rows.length && !view.footer.trim()) return null
  const named = text(o.key)
  return { view, key: named ? `k\u0000${named}` : `v\u0000${JSON.stringify(view)}` }
}

/**
 * Along one side: `after` (right or below) if the card fits there, `before` (left or above)
 * if it fits there instead, otherwise the side with more room, pushed in from the edge.
 */
function along(after: number, before: number, size: number, room: number): number {
  const last = room - EDGE - size
  let at = after
  if (after > last) {
    if (before >= EDGE) at = before
    else if (before + size - EDGE > room - EDGE - after) at = before
  }
  return Math.max(EDGE, Math.min(at, last))
}

/** The pointer (`{ x, y }`) or a focused element's box. */
export type Anchor = { x: number; y: number } | Box

/**
 * Where the card goes, in window pixels. Beside the pointer it goes right of and below it,
 * kept clear of it; under a box, lined up with the box's start. Each side flips (left,
 * above, lined up with the box's end) where there's no room, and the card never leaves the
 * window, even when it's bigger than it.
 */
export function placeHover(anchor: Anchor, card: Size, win: Size): { left: number; top: number } {
  let left: number
  let top: number
  if ('x' in anchor) {
    left = along(anchor.x + POINT_GAP, anchor.x - POINT_GAP - card.width, card.width, win.width)
    top = along(anchor.y + POINT_GAP, anchor.y - POINT_GAP - card.height, card.height, win.height)
  } else {
    left = along(anchor.left, anchor.left + anchor.width - card.width, card.width, win.width)
    top = along(anchor.top + anchor.height + BOX_GAP, anchor.top - BOX_GAP - card.height, card.height, win.height)
  }
  return { left: Math.round(left), top: Math.round(top) }
}

/** Only keyboard focus shows the card (a click focuses too, and the pointer already did). */
function focusVisible(el: Element): boolean {
  try {
    return el.matches(':focus-visible')
  } catch {
    return true
  }
}

const DEFAULT_SELECTOR = '[data-tk-hover]'
const part = (piece: string) => `component.tk-hover.${piece}`
let cards = 0

type Resolve = (target: HTMLElement) => unknown

export const hover: ComponentDefinition = {
  name: 'hover',
  version: '1.0.0',
  docs: 'A rich hover card (title, text, rows with colour swatches, footer) for any element tree: one delegated listener on the root, the card follows the pointer and shows for keyboard focus too.',
  props: {
    resolve: { type: 'function', required: true, description: '(target) => text, { title?, body?, rows?: [{ label, value?, color? }], footer?, key? }, or null for no card.' },
    selector: { type: 'string', default: DEFAULT_SELECTOR, description: 'Which elements inside the root have a card (the closest match to the pointer wins).' },
    delay: { type: 'number', default: 120, min: 0, max: 5000, description: 'Milliseconds before the first card shows; moving on to the next target shows it at once.' },
  },
  parts: {
    card: 'The card (in the popup layer)',
    title: 'Its title',
    body: 'Its text',
    row: 'One row',
    swatch: 'A row\'s colour swatch',
    label: 'A row\'s label',
    value: 'A row\'s value',
    footer: 'The line at the bottom',
  },
  tokens: {
    '--tk-hover-bg': 'Card background (the popup colour)',
    '--tk-hover-text': 'Card text colour',
    '--tk-hover-border': 'Card border colour',
    '--tk-hover-radius': 'Card corners',
    '--tk-hover-shadow': 'Card shadow',
    '--tk-hover-max-width': 'The widest the card gets (320px)',
  },
  example: { selector: DEFAULT_SELECTOR, delay: 120 },
  css: `
.tk-hover-box { position: fixed; left: 0; top: 0; box-sizing: border-box; max-width: min(var(--tk-hover-max-width, 320px), calc(100vw - 12px)); padding: 5px 9px; background: var(--tk-hover-bg, var(--tk-popup)); border: 1px solid var(--tk-hover-border, var(--tk-border)); border-radius: var(--tk-hover-radius, var(--tk-radius-sm)); box-shadow: var(--tk-hover-shadow, var(--tk-shadow)); color: var(--tk-hover-text, var(--tk-text)); font-size: ${fontSize(11)}; line-height: 1.5; will-change: transform; animation: tk-hover-in ${duration(0.1)} ease-out; }
.tk-hover-box[hidden] { display: none; }
.tk-hover-title { font-weight: 600; overflow-wrap: anywhere; }
.tk-hover-body { white-space: pre-line; overflow-wrap: anywhere; }
.tk-hover-row { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.tk-hover-swatch { flex: none; align-self: center; width: 8px; height: 8px; border-radius: min(2px, var(--tk-radius-sm)); }
.tk-hover-label { ${ELLIPSIS} color: var(--tk-text-muted); }
.tk-hover-value { margin-left: auto; padding-left: 8px; font-weight: 600; white-space: nowrap; ${NUMBERS} }
.tk-hover-more .tk-hover-label { font-style: italic; }
.tk-hover-footer { margin-top: 3px; padding-top: 3px; border-top: 1px solid var(--tk-hover-border, var(--tk-border)); color: var(--tk-text-muted); overflow-wrap: anywhere; }
@keyframes tk-hover-in { from { opacity: 0; } }
`,
  attach(root, props, ctx) {
    let resolve = props.resolve as Resolve
    let selector = checkSelector(String(props.selector), ctx)
    let delay = Number(props.delay)

    let card: HTMLElement | null = null
    const cardId = `tk-hover-card-${++cards}`
    /** The key of what the card holds now, so the same content isn't drawn again. */
    let filled: string | null = null
    let cardSize: Size = { width: 0, height: 0 }
    let win: Size = { width: 0, height: 0 }

    // The target being hovered or focused, and what it showed.
    let target: Element | null = null
    let via: 'pointer' | 'focus' = 'pointer'
    let pending: { view: HoverView; key: string } | null = null
    /** The focused element's box, read once on focus. */
    let box: Box | null = null
    let px = 0
    let py = 0
    let shown = false
    /** Escape, a scroll or the window losing focus hid it: it stays hidden until the target is left. */
    let dismissed = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let hiddenAt = -Infinity
    let queued = false
    let warned = false
    /** Listeners that live only while a target is active. */
    let session: AbortController | null = null

    function find(node: EventTarget | null): Element | null {
      if (!node || !(node instanceof Element)) return null
      const found = node.closest(selector)
      return found && root.contains(found) ? found : null
    }

    function read(el: Element) {
      try {
        return normalizeHover(resolve(el as HTMLElement))
      } catch (e) {
        if (!warned) ctx.log('error', `resolve threw: ${e instanceof Error ? e.message : String(e)}`)
        warned = true
        return null
      }
    }

    function ensureCard(): HTMLElement {
      if (card) return card
      card = ctx.h('div.tk-hover-box', { id: cardId, role: 'tooltip', hidden: true, 'data-tk-part': part('card'), 'data-tk-floating': '' })
      // Inline, because the popup layer gives its children pointer events in a layer above this CSS.
      card.style.pointerEvents = 'none'
      ctx.layer(card)
      return card
    }

    function fill(el: HTMLElement, view: HoverView) {
      const kids: HTMLElement[] = []
      if (view.title) kids.push(ctx.h('div.tk-hover-title', { text: view.title, 'data-tk-part': part('title') }))
      if (view.body) kids.push(ctx.h('div.tk-hover-body', { text: view.body, 'data-tk-part': part('body') }))
      for (const row of view.rows) {
        const line = ctx.h('div.tk-hover-row', { 'data-tk-part': part('row') })
        if (row.color) {
          const swatch = ctx.h('span.tk-hover-swatch', { 'aria-hidden': 'true', 'data-tk-part': part('swatch') })
          // backgroundColor, not background: a colour can't load anything (url() is refused).
          swatch.style.backgroundColor = row.color
          line.append(swatch)
        }
        line.append(ctx.h('span.tk-hover-label', { text: row.label, 'data-tk-part': part('label') }))
        if (row.value !== undefined) line.append(ctx.h('span.tk-hover-value', { text: row.value, 'data-tk-part': part('value') }))
        kids.push(line)
      }
      if (view.more > 0) kids.push(ctx.h('div.tk-hover-row.tk-hover-more', { 'data-tk-part': part('row') }, ctx.h('span.tk-hover-label', { text: `and ${view.more} more` })))
      if (view.footer) kids.push(ctx.h('div.tk-hover-footer', { text: view.footer, 'data-tk-part': part('footer') }))
      el.replaceChildren(...kids)
    }

    /** The card is the target's description while it shows; only our id is added and taken away. */
    function describe(el: Element, on: boolean) {
      const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id && id !== cardId)
      if (on) ids.push(cardId)
      if (ids.length) el.setAttribute('aria-describedby', ids.join(' '))
      else el.removeAttribute('aria-describedby')
    }

    /** Write the position: `transform` only, from sizes read when the card was shown. */
    function place() {
      queued = false
      if (!shown || !card) return
      const at = placeHover(via === 'focus' && box ? box : { x: px, y: py }, cardSize, win)
      card.style.transform = `translate(${at.left}px, ${at.top}px)`
    }

    function show() {
      timer = null
      if (!target || dismissed || !pending || !target.isConnected) return
      const el = ensureCard()
      if (pending.key !== filled) {
        fill(el, pending.view)
        filled = pending.key
      }
      el.hidden = false
      // Measured once per show; moving only translates it.
      cardSize = { width: el.offsetWidth, height: el.offsetHeight }
      shown = true
      describe(target, true)
      place()
    }

    function hide() {
      if (timer !== null) clearTimeout(timer)
      timer = null
      if (!shown) return
      shown = false
      hiddenAt = performance.now()
      if (card) card.hidden = true
      if (target) describe(target, false)
    }

    /** Nothing is active any more: hide, and stop the listeners that only a target needs. */
    function leave() {
      hide()
      target = null
      pending = null
      box = null
      dismissed = false
      session?.abort()
      session = null
    }

    function dismiss() {
      hide()
      dismissed = true
    }

    function onMove(e: Event) {
      if (!target) return
      // The target was taken out of the page under the pointer (a redraw): nothing to point at.
      if (!target.isConnected) return leave()
      const p = e as PointerEvent
      px = p.clientX
      py = p.clientY
      if (!shown || via !== 'pointer' || queued) return
      queued = true
      ctx.frame(place)
    }

    function onKey(e: Event) {
      if ((e as KeyboardEvent).key === 'Escape' && (shown || timer !== null)) dismiss()
    }

    function startSession() {
      session = new AbortController()
      const signal = session.signal
      root.addEventListener('pointermove', onMove, { signal, passive: true })
      // The card is fixed to the window: anything scrolling would leave it pointing at nothing.
      window.addEventListener('scroll', dismiss, { signal, capture: true, passive: true })
      window.addEventListener('keydown', onKey, { signal, capture: true })
      window.addEventListener('blur', dismiss, { signal })
    }

    function enter(next: Element, how: 'pointer' | 'focus') {
      // Hiding the card that was up marks the moment, so the next one shows at once (warm).
      leave()
      target = next
      via = how
      pending = read(next)
      // A target with nothing to show needs nothing more than the root's own listeners.
      if (!pending) return
      startSession()
      // Read once per target: the window's size, and for focus, the element's box.
      win = { width: window.innerWidth, height: window.innerHeight }
      if (how === 'focus') {
        const r = next.getBoundingClientRect()
        box = { left: r.left, top: r.top, width: r.width, height: r.height }
      }
      const warm = performance.now() - hiddenAt < WARM_MS
      if (warm || delay <= 0) show()
      else timer = setTimeout(show, delay)
    }

    root.addEventListener('pointerover', (e: Event) => {
      const p = e as PointerEvent
      // A touch has no hover: a tap would flash the card and leave it up.
      if (p.pointerType === 'touch') return
      const next = find(p.target)
      if (!next) return
      px = p.clientX
      py = p.clientY
      if (next !== target) enter(next, 'pointer')
    }, { signal: ctx.signal })

    root.addEventListener('pointerout', (e: Event) => {
      if (!target || via !== 'pointer') return
      const to = (e as PointerEvent).relatedTarget
      if (to instanceof Node && target.contains(to)) return
      leave()
    }, { signal: ctx.signal })

    root.addEventListener('focusin', (e: Event) => {
      const next = find(e.target)
      if (!next || next === target || !focusVisible(e.target as Element)) return
      enter(next, 'focus')
    }, { signal: ctx.signal })

    root.addEventListener('focusout', (e: Event) => {
      if (!target || via !== 'focus') return
      const to = (e as FocusEvent).relatedTarget
      if (to instanceof Node && target.contains(to)) return
      leave()
    }, { signal: ctx.signal })

    ctx.onDispose(leave)

    return {
      update(next, prev) {
        resolve = next.resolve as Resolve
        delay = Number(next.delay)
        if (next.selector !== prev.selector) selector = checkSelector(String(next.selector), ctx)
        // What is up may not be what the new resolve or selector would show.
        if (next.resolve !== prev.resolve || next.selector !== prev.selector) {
          filled = null
          leave()
        }
      },
    }
  },
}

/** A selector that can't be parsed would throw on every pointer move: fall back, and say so once. */
function checkSelector(selector: string, ctx: ComponentContext): string {
  try {
    document.createElement('div').matches(selector)
    return selector
  } catch {
    ctx.log('warn', `selector "${selector}" isn't valid CSS; using ${DEFAULT_SELECTOR}`)
    return DEFAULT_SELECTOR
  }
}
