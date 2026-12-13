// tk-combobox: a text field with a list of suggestions under it (the WAI-ARIA combobox
// pattern with a listbox popup). Not <datalist>, which the webviews draw unreliably.
//
// How it stays cheap:
//  - the list is made on first open, put in Tinkr's popup layer (`ctx.layer`), and then only
//    hidden and shown; its option elements are reused, and an option whose text didn't
//    change isn't touched;
//  - at most `maxResults` options are drawn (200 at the very most);
//  - while the list shows, and only then, one capturing `pointerdown` on the document
//    closes it from outside, and scroll and resize listeners move it. The field's box is
//    measured once per frame at most (`ctx.frame`), never while typing;
//  - two delegated listeners on the list (mousedown keeps focus in the field, click picks).
//
// `value` is the text in the field. Picking an option puts its `value` there and fires
// `select`, then `change`. Typed text is committed with Enter or by leaving the field
// (`strict` only commits a value from the list). The pure parts, filtering, highlighting
// and placement, are exported for tests.

import type { ComponentDefinition } from '../../plugins/api'

export interface Item {
  value: string
  label: string
  detail?: string
}

export type FilterMode = 'prefix' | 'contains' | 'fuzzy' | 'none'

/** One item that matched, where it was in the list, and the matched spans of its label. */
export interface Match {
  item: Item
  index: number
  ranges: [number, number][]
}

/** Options drawn at most, whatever `maxResults` says. */
export const MAX_RESULTS = 200

/** Strings, numbers or { value, label?, detail? } → items. Bad entries are dropped. */
export function normalizeItems(raw: unknown): Item[] {
  if (!Array.isArray(raw)) return []
  const out: Item[] = []
  for (const entry of raw) {
    if (typeof entry === 'string' || (typeof entry === 'number' && Number.isFinite(entry))) {
      out.push({ value: String(entry), label: String(entry) })
    } else if (entry && typeof entry === 'object' && 'value' in entry) {
      const o = entry as Record<string, unknown>
      if (o.value === null || o.value === undefined) continue
      const item: Item = { value: String(o.value), label: o.label === undefined || o.label === null ? String(o.value) : String(o.label) }
      if (typeof o.detail === 'string' && o.detail) item.detail = o.detail
      out.push(item)
    }
  }
  return out
}

export const sameItems = (a: Item[], b: Item[]) => a.length === b.length && a.every((x, i) => x.value === b[i]!.value && x.label === b[i]!.label && x.detail === b[i]!.detail)

// Lowercased labels, worked out once per item rather than on every keystroke.
const lowered = new WeakMap<Item, string>()
function lowerLabel(item: Item): string {
  let low = lowered.get(item)
  if (low === undefined) {
    low = item.label.toLowerCase()
    lowered.set(item, low)
  }
  return low
}

function isWordStart(text: string, at: number): boolean {
  return at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]!)
}

/** Where `query` starts a word in `label` (preferred), else where it first occurs. */
function findContains(label: string, query: string): { at: number; wordStart: boolean } | null {
  const first = label.indexOf(query)
  if (first < 0) return null
  for (let at = first; at >= 0; at = label.indexOf(query, at + 1)) {
    if (isWordStart(label, at)) return { at, wordStart: true }
  }
  return { at: first, wordStart: false }
}

/** The characters of `query` in order within `label`, as merged spans, or null. */
function subsequence(label: string, query: string): [number, number][] | null {
  const ranges: [number, number][] = []
  let from = 0
  for (const ch of query) {
    const at = label.indexOf(ch, from)
    if (at < 0) return null
    const last = ranges[ranges.length - 1]
    if (last && last[1] === at) last[1] = at + ch.length
    else ranges.push([at, at + ch.length])
    from = at + ch.length
  }
  return ranges
}

/**
 * The items that match `query`, best first, at most `max` (and never more than
 * MAX_RESULTS). Case is ignored. Ranking: the label starts with the query, then a word in
 * it does, then it contains it, then (fuzzy only) its letters appear in order, tightest
 * first; shorter labels first within each, and list order last, so it is stable. An empty
 * query, or mode `none`, keeps the list as it is.
 */
export function filterItems(items: Item[], query: string, mode: FilterMode, max: number): Match[] {
  const limit = Math.max(0, Math.min(MAX_RESULTS, Number.isFinite(max) ? Math.floor(max) : MAX_RESULTS))
  const q = query.trim().toLowerCase()
  if (mode === 'none' || q === '') {
    const out: Match[] = []
    for (let i = 0; i < items.length && out.length < limit; i++) out.push({ item: items[i]!, index: i, ranges: [] })
    return out
  }
  const letters = q.replace(/\s+/g, '')
  const found: { match: Match; tier: number; spread: number }[] = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!
    const label = lowerLabel(item)
    // Lowercasing can change a string's length (a few letters become two); then positions
    // in it aren't positions in the label, and nothing is highlighted.
    const sameLength = label.length === item.label.length
    const hit = findContains(label, q)
    if (hit && (mode !== 'prefix' || hit.at === 0)) {
      const tier = hit.at === 0 ? 0 : hit.wordStart ? 1 : 2
      found.push({ match: { item, index: i, ranges: sameLength ? [[hit.at, hit.at + q.length]] : [] }, tier, spread: 0 })
      continue
    }
    if (mode !== 'fuzzy' || !letters) continue
    const spans = subsequence(label, letters)
    if (!spans) continue
    const spread = spans[spans.length - 1]![1] - spans[0]![0]
    found.push({ match: { item, index: i, ranges: sameLength ? spans : [] }, tier: 3, spread })
  }
  found.sort((a, b) => a.tier - b.tier || a.spread - b.spread || a.match.item.label.length - b.match.item.label.length || a.match.index - b.match.index)
  return found.slice(0, limit).map((f) => f.match)
}

/** `text` cut into plain and matched pieces, for drawing with <mark>. Bad or overlapping ranges are tidied. */
export function highlightParts(text: string, ranges: [number, number][]): { text: string; mark: boolean }[] {
  const clean = ranges
    .map(([a, b]) => [Math.max(0, Math.min(text.length, a)), Math.max(0, Math.min(text.length, b))] as [number, number])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0])
  const merged: [number, number][] = []
  for (const r of clean) {
    const last = merged[merged.length - 1]
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else merged.push([r[0], r[1]])
  }
  const parts: { text: string; mark: boolean }[] = []
  let at = 0
  for (const [a, b] of merged) {
    if (a > at) parts.push({ text: text.slice(at, a), mark: false })
    parts.push({ text: text.slice(a, b), mark: true })
    at = b
  }
  if (at < text.length || !parts.length) parts.push({ text: text.slice(at), mark: false })
  return parts
}

/** A box on screen, as getBoundingClientRect gives it. */
export interface AnchorRect {
  left: number
  top: number
  bottom: number
  width: number
}

export interface Placement {
  side: 'below' | 'above'
  left: number
  width: number
  /** From the top of the window when below; null when above. */
  top: number | null
  /** From the bottom of the window when above (so the list grows upwards); null when below. */
  bottom: number | null
  maxHeight: number
  /** The field is out of the window: close rather than place. */
  offscreen: boolean
}

export const LIST_GAP = 4
export const LIST_MARGIN = 8
export const LIST_MIN_WIDTH = 160
/** The list is at most this share of the window's height. */
export const LIST_MAX_SHARE = 0.4

/**
 * Where the list goes: under the field, as wide as it (at least LIST_MIN_WIDTH), inside the
 * window; above it when it doesn't fit below and there is more room above.
 */
export function placeList(anchor: AnchorRect, list: { width: number; height: number }, win: { width: number; height: number }): Placement {
  const width = Math.max(0, Math.min(Math.max(anchor.width, LIST_MIN_WIDTH), win.width - 2 * LIST_MARGIN))
  const left = Math.max(LIST_MARGIN, Math.min(anchor.left, win.width - LIST_MARGIN - width))
  const cap = Math.floor(win.height * LIST_MAX_SHARE)
  const wanted = Math.min(list.height, cap)
  const below = win.height - LIST_MARGIN - (anchor.bottom + LIST_GAP)
  const above = anchor.top - LIST_GAP - LIST_MARGIN
  const side = wanted <= below || below >= above ? 'below' : 'above'
  const room = Math.max(0, side === 'below' ? below : above)
  return {
    side,
    left,
    width,
    top: side === 'below' ? anchor.bottom + LIST_GAP : null,
    bottom: side === 'above' ? win.height - anchor.top + LIST_GAP : null,
    maxHeight: Math.min(cap, room),
    offscreen: anchor.bottom < 0 || anchor.top > win.height,
  }
}

let seq = 0
const text = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v))

export const combobox: ComponentDefinition = {
  name: 'combobox',
  version: '1.0.0',
  docs: 'A text field with a list of suggestions that filters as you type, with full keyboard use. Picking a suggestion puts its value in the field.',
  props: {
    items: { type: 'array', default: [], description: 'Strings, or { value, label?, detail? }.' },
    value: { type: 'string', default: '', description: 'The text in the field.' },
    placeholder: { type: 'string' },
    filter: { type: 'enum', values: ['prefix', 'contains', 'fuzzy', 'none'], default: 'contains', description: 'How typing narrows the list; `none` if you filter yourself on `input` and update `items`.' },
    maxResults: { type: 'number', default: 50, min: 1, max: MAX_RESULTS, description: 'Options shown at most.' },
    minChars: { type: 'number', default: 0, min: 0, description: 'Letters typed before the list opens.' },
    strict: { type: 'boolean', default: false, description: 'Only a value from the list (or nothing) can be committed; other text is put back.' },
    openOnFocus: { type: 'boolean', default: true, description: 'Open the list when the field gets focus.' },
    clearable: { type: 'boolean', default: false, description: 'Show an × that empties the field.' },
    disabled: { type: 'boolean', default: false },
    label: { type: 'string', description: 'What the field is for, read by screen readers.' },
    emptyText: { type: 'string', default: 'No matches', description: 'Shown when typing matches nothing; empty to show nothing.' },
  },
  events: ['input', 'select', 'change'],
  vmodel: { prop: 'value', event: 'change' },
  parts: {
    root: 'The field and its clear button (data-tk-state="open" or "closed")',
    input: 'The text field (role="combobox")',
    clear: 'The × button',
    list: 'The suggestion list, in the popup layer (data-side="below" or "above")',
    option: 'One suggestion (aria-selected="true" on the highlighted one)',
    detail: 'The quieter text at the end of a suggestion',
    match: 'The matched letters in a suggestion (a <mark>)',
    empty: 'The "No matches" row',
  },
  tokens: {
    '--tk-combo-bg': 'Background of the field',
    '--tk-combo-active-bg': 'Background of the highlighted suggestion',
    '--tk-combo-match': 'Colour of the matched letters',
    '--tk-combo-max-height': 'Tallest the list gets (it also stays inside the window)',
  },
  example: {
    items: ['Apple', 'Apricot', 'Banana', 'Blackberry', { value: 'cherry', label: 'Cherry', detail: 'stone fruit' }, 'Grape', 'Mango', 'Peach'],
    placeholder: 'Pick a fruit',
    label: 'Fruit',
    clearable: true,
  },
  css: `
.tk-combo { position: relative; display: flex; align-items: center; min-width: 0; color: var(--tk-text); font-size: calc(13px * var(--tk-text-scale)); }
.tk-combo-input { flex: 1 1 auto; width: 100%; min-width: 0; min-height: var(--tk-control-height); margin: 0; padding: 3px 12px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: var(--tk-combo-bg, var(--tk-surface)); color: inherit; font: inherit; text-overflow: ellipsis; }
.tk-combo[data-clearable] .tk-combo-input { padding-right: calc(var(--tk-control-height) - 2px); }
.tk-combo-input::placeholder { color: var(--tk-text-muted); opacity: 1; }
.tk-combo-input:hover:not(:disabled) { border-color: var(--tk-text-muted); }
.tk-combo-input:focus { border-color: var(--tk-accent); }
.tk-combo-input:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px; }
.tk-combo-input:disabled { opacity: 0.5; cursor: default; }
.tk-combo-clear { position: absolute; top: 50%; right: 4px; translate: 0 -50%; display: inline-grid; place-items: center; width: calc(var(--tk-control-height) - 8px); height: calc(var(--tk-control-height) - 8px); margin: 0; padding: 0; border: 0; border-radius: var(--tk-radius-control); background: none; color: inherit; }
.tk-combo-clear[hidden] { display: none; }
.tk-combo-clear:hover { background: color-mix(in srgb, var(--tk-text) 8%, transparent); }
.tk-combo-clear > svg { width: 10px; height: 10px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; color: var(--tk-text-muted); }
.tk-combo-clear:hover > svg { color: var(--tk-text); }
.tk-combo-list { position: absolute; display: flex; flex-direction: column; box-sizing: border-box; min-width: 0; max-height: min(var(--tk-combo-max-height, 40vh), var(--tk-combo-room, 40vh)); margin: 0; padding: 4px; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-popup); background: var(--tk-popup); color: var(--tk-text); box-shadow: var(--tk-shadow); font-size: calc(13px * var(--tk-text-scale)); line-height: 1.4; }
.tk-combo-list[hidden] { display: none; }
.tk-combo-list[data-placing] { visibility: hidden; }
.tk-combo-opt { display: flex; flex: none; align-items: baseline; gap: 10px; min-width: 0; padding: var(--tk-row-padding) 10px; border-radius: var(--tk-radius-sm); cursor: pointer; }
.tk-combo-opt:hover { background: var(--tk-surface-2); }
.tk-combo-opt[aria-selected='true'] { background: var(--tk-combo-active-bg, color-mix(in srgb, var(--tk-accent) 18%, transparent)); }
.tk-combo-label { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tk-combo-detail { flex: 1 1 0; min-width: 0; overflow: hidden; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); text-align: end; text-overflow: ellipsis; white-space: nowrap; }
.tk-combo-mark { padding: 0; background: none; color: var(--tk-combo-match, var(--tk-accent)); font-weight: 600; }
.tk-combo-empty { padding: var(--tk-row-padding) 10px; color: var(--tk-text-muted); cursor: default; }
`,
  create(props, ctx) {
    const listId = `tk-combo-${++seq}`
    let items = normalizeItems(props.items)
    /** What the field holds now. */
    let typed = text(props.value)
    /** What was last committed (fired as `change`, or given as `value`). */
    let committed = typed
    /** The list is wanted (typing, focus, arrows); it shows only with something in it. */
    let open = false
    let shown = false
    let active = -1
    let matches: Match[] = []
    let list: HTMLElement | null = null
    let emptyRow: HTMLElement | null = null
    /** Option elements, reused; the first `rendered` are in the list, in order. */
    const options: HTMLElement[] = []
    const optionKeys: string[] = []
    let rendered = 0
    let activeEl: HTMLElement | null = null
    /** Aborts the listeners that live only while the list shows. */
    let watch: AbortController | null = null
    let observing = false
    let queued = false
    /** Inside our own `input` event: the consumer may update us, and we refresh once after. */
    let emitting = 0

    const input = ctx.h('input.tk-combo-input', { type: 'text', role: 'combobox', autocomplete: 'off', spellcheck: 'false', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'data-tk-part': 'component.tk-combobox.input' }) as HTMLInputElement
    input.value = typed
    const clearIcon = ctx.svg('svg', { viewBox: '0 0 10 10', 'aria-hidden': 'true' }, ctx.svg('path', { d: 'M2 2l6 6M8 2l-6 6' }))
    const clear = ctx.h('button.tk-combo-clear', { type: 'button', tabindex: '-1', 'aria-label': 'Clear', 'data-tk-part': 'component.tk-combobox.clear' }, clearIcon) as HTMLButtonElement
    const root = ctx.h('div.tk-combo', { 'data-tk-state': 'closed', 'data-tk-part': 'component.tk-combobox.root' }, input)

    const minChars = () => (typeof props.minChars === 'number' ? props.minChars : 0)
    const disabled = () => props.disabled === true

    function head() {
      const label = text(props.label)
      for (const el of [input, list]) {
        if (!el) continue
        if (label) el.setAttribute('aria-label', label)
        else el.removeAttribute('aria-label')
      }
      const placeholder = text(props.placeholder)
      if (input.placeholder !== placeholder) input.placeholder = placeholder
      input.disabled = disabled()
      root.toggleAttribute('data-disabled', disabled())
      root.toggleAttribute('data-clearable', props.clearable === true)
      if (props.clearable === true) {
        if (!clear.isConnected || clear.parentNode !== root) root.append(clear)
      } else clear.remove()
      paintClear()
    }

    function paintClear() {
      clear.hidden = !(props.clearable === true && typed !== '' && !disabled())
    }

    function setText(next: string) {
      typed = next
      if (input.value !== next) input.value = next
      paintClear()
    }

    // ---- the list ---------------------------------------------------------------------

    function ensureList(): HTMLElement {
      if (list) return list
      const el = ctx.h('div.tk-combo-list', { id: listId, role: 'listbox', hidden: true, 'data-tk-part': 'component.tk-combobox.list' })
      // Pressing an option must not take focus (and the caret) from the field.
      el.addEventListener('mousedown', (e) => e.preventDefault(), { signal: ctx.signal })
      el.addEventListener('click', (e) => {
        const opt = (e.target as Element).closest<HTMLElement>('.tk-combo-opt')
        if (!opt || !el.contains(opt)) return
        const m = matches[Number(opt.dataset.index)]
        if (m) choose(m.item)
      }, { signal: ctx.signal })
      list = el
      ctx.layer(el)
      input.setAttribute('aria-controls', listId)
      head()
      return el
    }

    function optionAt(i: number): HTMLElement {
      let opt = options[i]
      if (!opt) {
        opt = ctx.h('div.tk-combo-opt', { id: `${listId}-${i}`, role: 'option', 'aria-selected': 'false', 'data-index': String(i), 'data-tk-part': 'component.tk-combobox.option' }, ctx.h('span.tk-combo-label'))
        options[i] = opt
        optionKeys[i] = ''
      }
      return opt
    }

    /** Put a match in option `i`, unless it already shows exactly that. */
    function fill(i: number, m: Match) {
      const opt = optionAt(i)
      const detail = m.item.detail ?? ''
      const key = `${m.item.label}\u0000${detail}\u0000${m.ranges.join(';')}`
      if (optionKeys[i] === key) return
      optionKeys[i] = key
      const labelEl = opt.firstElementChild as HTMLElement
      if (!m.ranges.length) labelEl.textContent = m.item.label
      else labelEl.replaceChildren(...highlightParts(m.item.label, m.ranges).map((p) => (p.mark ? ctx.h('mark.tk-combo-mark', { text: p.text, 'data-tk-part': 'component.tk-combobox.match' }) : p.text)))
      let detailEl = labelEl.nextElementSibling as HTMLElement | null
      if (detail) {
        if (!detailEl) {
          detailEl = ctx.h('span.tk-combo-detail', { 'data-tk-part': 'component.tk-combobox.detail' })
          opt.append(detailEl)
        }
        if (detailEl.textContent !== detail) detailEl.textContent = detail
      } else detailEl?.remove()
    }

    function render() {
      const el = ensureList()
      const n = matches.length
      const wantEmpty = n === 0 && text(props.emptyText) !== '' && typed.trim() !== ''
      if (!wantEmpty) emptyRow?.remove()
      for (let i = 0; i < n; i++) {
        fill(i, matches[i]!)
        if (i >= rendered) el.append(options[i]!)
      }
      for (let i = n; i < rendered; i++) options[i]!.remove()
      rendered = n
      if (wantEmpty) {
        emptyRow ??= ctx.h('div.tk-combo-empty', { role: 'option', 'aria-disabled': 'true', 'aria-selected': 'false', 'data-tk-part': 'component.tk-combobox.empty' })
        const words = text(props.emptyText)
        if (emptyRow.textContent !== words) emptyRow.textContent = words
        if (emptyRow.parentNode !== el) el.append(emptyRow)
      }
    }

    function paintActive(scroll: boolean) {
      const next = active >= 0 && active < rendered ? options[active]! : null
      if (activeEl !== next) {
        activeEl?.setAttribute('aria-selected', 'false')
        next?.setAttribute('aria-selected', 'true')
        activeEl = next
      }
      if (next && shown) input.setAttribute('aria-activedescendant', next.id)
      else input.removeAttribute('aria-activedescendant')
      if (next && scroll && typeof next.scrollIntoView === 'function') next.scrollIntoView({ block: 'nearest' })
    }

    /** Filter for what is typed and draw it; nothing is highlighted after a change. */
    function refresh() {
      const mode = (props.filter as FilterMode | undefined) ?? 'contains'
      matches = filterItems(items, typed, mode, typeof props.maxResults === 'number' ? props.maxResults : 50)
      active = -1
      render()
      sync()
      paintActive(false)
    }

    /** Show or hide the list to match `open` and what's in it. */
    function sync() {
      const want = open && list !== null && (rendered > 0 || (emptyRow !== null && emptyRow.parentNode === list))
      if (want !== shown) {
        shown = want
        if (want) show()
        else hide()
      }
      input.setAttribute('aria-expanded', String(want))
      root.setAttribute('data-tk-state', want ? 'open' : 'closed')
    }

    function show() {
      const el = list!
      el.hidden = false
      // Last in the layer, so above popups opened since it was made.
      el.parentElement?.append(el)
      el.setAttribute('data-placing', '')
      watch = new AbortController()
      const signal = watch.signal
      document.addEventListener('pointerdown', onOutside, { capture: true, signal })
      window.addEventListener('scroll', onScroll, { capture: true, passive: true, signal })
      window.addEventListener('resize', schedule, { passive: true, signal })
      if (!observing) {
        // One watch on the field's size for the component's life; it does nothing while closed.
        observing = true
        ctx.observeSize(root, () => schedule())
      }
      schedule()
    }

    function hide() {
      watch?.abort()
      watch = null
      if (list) list.hidden = true
    }

    function schedule() {
      if (queued || !shown) return
      queued = true
      ctx.frame(place)
    }

    /** Measure the field (and the list's height) and put the list beside it. In a frame only. */
    function place() {
      queued = false
      if (!shown || !list) return
      if (!root.isConnected) return close()
      const box = root.getBoundingClientRect()
      const p = placeList(box, { width: box.width, height: list.scrollHeight }, { width: window.innerWidth, height: window.innerHeight })
      if (p.offscreen) return close()
      const s = list.style
      s.left = `${p.left}px`
      s.width = `${p.width}px`
      s.top = p.top === null ? 'auto' : `${p.top}px`
      s.bottom = p.bottom === null ? 'auto' : `${p.bottom}px`
      s.setProperty('--tk-combo-room', `${p.maxHeight}px`)
      list.setAttribute('data-side', p.side)
      list.removeAttribute('data-placing')
    }

    const onOutside = (e: Event) => {
      const t = e.target as Node | null
      if (t && (root.contains(t) || list?.contains(t))) return
      close()
    }
    const onScroll = (e: Event) => {
      const t = e.target as Node | null
      if (t && list?.contains(t)) return // the list scrolling itself moves nothing
      schedule()
    }

    function openList() {
      if (open || disabled()) return
      open = true
      refresh()
    }

    function close() {
      if (!open && !shown) return
      open = false
      active = -1
      sync()
      paintActive(false)
    }

    // ---- values ---------------------------------------------------------------------

    function findItem(t: string): Item | undefined {
      const exact = items.find((i) => i.value === t)
      if (exact) return exact
      const low = t.trim().toLowerCase()
      return items.find((i) => i.value.toLowerCase() === low || i.label.toLowerCase() === low)
    }

    /** The field's text becomes the value (in strict mode, only an item's value, or nothing). */
    function commit() {
      let next = typed
      if (props.strict === true && next !== '') {
        const hit = findItem(next)
        if (!hit) {
          setText(committed)
          return
        }
        next = hit.value
        setText(next)
      }
      if (next === committed) return
      committed = next
      ctx.emit('change', next)
    }

    function choose(item: Item) {
      const v = item.value
      setText(v)
      const changed = v !== committed
      committed = v
      close()
      ctx.emit('select', v)
      if (changed && !ctx.signal.aborted) ctx.emit('change', v)
    }

    /** After the text changed by typing: open, refilter, or close below `minChars`. */
    function afterTyping() {
      if (disabled() || ctx.signal.aborted) return
      if (typed.length < minChars()) close()
      else if (open) refresh()
      else openList()
    }

    // ---- events ---------------------------------------------------------------------

    root.addEventListener('input', (e) => {
      if (e.target !== input) return
      setText(input.value)
      emitting++
      ctx.emit('input', typed)
      emitting--
      // The consumer may have changed `value` or `items` just now: work from what is there.
      afterTyping()
    }, { signal: ctx.signal })

    root.addEventListener('keydown', (e) => {
      const k = e as KeyboardEvent
      // Keys that confirm an input method's composition (Enter for a CJK candidate) aren't ours.
      if (e.target !== input || disabled() || k.isComposing) return
      switch (k.key) {
        case 'ArrowDown':
        case 'ArrowUp': {
          e.preventDefault()
          const down = k.key === 'ArrowDown'
          if (!open) {
            openList()
            if (k.altKey) return
            active = rendered ? (down ? 0 : rendered - 1) : -1
          } else if (rendered) {
            if (active < 0) active = down ? 0 : rendered - 1
            else active = (active + (down ? 1 : -1) + rendered) % rendered
          }
          paintActive(true)
          return
        }
        case 'Home':
        case 'End':
          if (!shown || !rendered) return // otherwise they move the caret
          e.preventDefault()
          active = k.key === 'Home' ? 0 : rendered - 1
          paintActive(true)
          return
        case 'Enter': {
          const m = shown && active >= 0 ? matches[active] : undefined
          if (shown) e.preventDefault()
          if (m) return choose(m.item)
          close()
          commit()
          return
        }
        case 'Escape':
          // Only closes; Escape is ours only when there was a list to close.
          if (shown) {
            e.preventDefault()
            e.stopPropagation()
          }
          close()
          return
        case 'Tab':
          close()
          return
      }
    }, { signal: ctx.signal })

    root.addEventListener('focusin', (e) => {
      if (e.target === input && props.openOnFocus !== false && typed.length >= minChars()) openList()
    }, { signal: ctx.signal })

    root.addEventListener('focusout', (e) => {
      if (e.target !== input) return
      const to = (e as FocusEvent).relatedTarget as Node | null
      if (to && (root.contains(to) || list?.contains(to))) return
      close()
      commit()
    }, { signal: ctx.signal })

    // The clear button keeps focus in the field.
    root.addEventListener('mousedown', (e) => {
      if (clear.contains(e.target as Node)) e.preventDefault()
    }, { signal: ctx.signal })

    root.addEventListener('click', (e) => {
      if (disabled()) return
      const t = e.target as Node
      if (clear.contains(t)) {
        setText('')
        ctx.emit('input', '')
        if (ctx.signal.aborted) return
        commit()
        if (open) afterTyping()
        input.focus()
      } else if (t === input && !open && typed.length >= minChars()) openList()
    }, { signal: ctx.signal })

    ctx.onDispose(() => hide())

    head()

    return {
      el: root,
      update(next, prev) {
        props = next
        let again = false
        if (next.items !== prev.items) {
          const fresh = normalizeItems(next.items)
          if (!sameItems(fresh, items)) {
            items = fresh
            again = true
          }
        }
        if (next.value !== prev.value) {
          const v = text(next.value)
          committed = v
          if (v !== typed) {
            setText(v)
            again = true
          }
        }
        if (next.filter !== prev.filter || next.maxResults !== prev.maxResults || next.emptyText !== prev.emptyText) again = true
        head()
        if (disabled()) close()
        else if (open && again && !emitting) {
          if (typed.length < minChars()) close()
          else refresh()
        }
      },
    }
  },
}
