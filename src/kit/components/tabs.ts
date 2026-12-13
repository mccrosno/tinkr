// tk-tabs: a row of tabs that picks which view a panel shows. It draws only the tab bar;
// the consumer shows the matching content (and gives it the ids `controls` names).
//
// Notes on the pattern (see segmented.ts for the general one):
//  - one delegated listener per event type on the root (click, keydown, and a passive wheel
//    that turns a mouse wheel into sideways scrolling, as the dock's own tabs do);
//  - tabs are kept by id, so a new badge count changes one text node instead of rebuilding
//    the bar, and the focused tab keeps focus while the list changes around it;
//  - the roving tabindex stays on the selected tab, so Tab leaves the bar and comes back to it.
//
// Class names are `tk-tabstrip*`, not `tk-tabs`/`tk-tab`: those belong to the dock
// (src/styles/dock.css), whose rules and pointer code would otherwise act on these.

import type { ComponentDefinition } from '../../plugins/api'

export interface Tab {
  id: string
  label: string
  badge?: string
  title?: string
  disabled: boolean
}

/** Strings, or { id, label, badge?, title?, disabled? } objects → tabs. Bad entries and repeated ids are dropped. */
export function normalizeTabs(raw: unknown): Tab[] {
  if (!Array.isArray(raw)) return []
  const out: Tab[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    let tab: Tab | null = null
    if (typeof item === 'string' || typeof item === 'number') tab = { id: String(item), label: String(item), disabled: false }
    else if (item && typeof item === 'object' && 'id' in item) {
      const o = item as Record<string, unknown>
      if (o.id === undefined || o.id === null || o.id === '') continue
      const badge = typeof o.badge === 'number' || (typeof o.badge === 'string' && o.badge !== '') ? String(o.badge) : undefined
      tab = { id: String(o.id), label: String(o.label ?? o.id), badge, title: typeof o.title === 'string' ? o.title : undefined, disabled: o.disabled === true }
    }
    if (!tab || seen.has(tab.id)) continue
    seen.add(tab.id)
    out.push(tab)
  }
  return out
}

/**
 * Where a key moves focus, as an index into `tabs`, or null if the key isn't one the bar
 * handles. Disabled tabs are skipped; the ends wrap around. `from` is the focused tab's index.
 */
export function nextTabIndex(tabs: { disabled: boolean }[], from: number, key: string): number | null {
  const enabled: number[] = []
  tabs.forEach((t, i) => {
    if (!t.disabled) enabled.push(i)
  })
  if (!enabled.length) return null
  if (key === 'Home') return enabled[0]!
  if (key === 'End') return enabled[enabled.length - 1]!
  const step = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0
  if (!step) return null
  const at = enabled.indexOf(from)
  // From a disabled or unknown tab, Right goes to the first and Left to the last.
  if (at < 0) return step > 0 ? enabled[0]! : enabled[enabled.length - 1]!
  return enabled[(at + step + enabled.length) % enabled.length]!
}

/** One tab's elements, kept for the life of the tab. */
interface Row {
  tab: Tab
  button: HTMLButtonElement
  label: HTMLElement
  badge: HTMLElement | null
}

export const tabs: ComponentDefinition = {
  name: 'tabs',
  version: '1.0.0',
  docs: 'A tab bar that picks which view a panel shows. It draws the tabs only: show the matching content yourself, and pass `controls` to link each tab to it (tab "a" controls the element with id `<controls>-a`, and is labelled by `<controls>-tab-a`).',
  props: {
    tabs: { type: 'array', required: true, description: 'Strings, or { id, label, badge?, title?, disabled? } (badge is text or a number).' },
    value: { type: 'string', description: 'The selected tab\'s id.' },
    controls: { type: 'string', description: 'An id prefix: tab "a" gets the id `<controls>-tab-a` and aria-controls `<controls>-a`.' },
    size: { type: 'enum', values: ['s', 'm'], default: 'm', description: 'Tab height.' },
    overflow: { type: 'enum', values: ['scroll', 'wrap'], default: 'scroll', description: 'When the tabs don\'t fit: scroll sideways in one row, or wrap onto more rows.' },
    manual: { type: 'boolean', default: false, description: 'Arrow keys only move focus, and Enter or Space selects. Off: arrows select as they move.' },
    label: { type: 'string', description: 'What the tabs choose between, read by screen readers.' },
  },
  events: ['change'],
  parts: {
    root: 'The tab bar (data-overflow="scroll" or "wrap", data-size)',
    tab: 'One tab (data-tk-state="selected" on the chosen one)',
    label: 'A tab\'s name',
    badge: 'The count or note after a tab\'s name',
  },
  tokens: {
    '--tk-tabs-gap': 'Space between tabs',
    '--tk-tabs-max': 'The widest a tab gets before its name is cut short',
    '--tk-tabs-scrollbar': 'scrollbar-width of a scrolling bar: none (the default) hides it, auto shows the theme\'s',
    '--tk-tab-bg-active': 'Background of the selected tab (shared with the panel tabs)',
    '--tk-tab-radius': 'Tab corners (shared with the panel tabs)',
    '--tk-tab-line': 'A line under the selected tab (shared with the panel tabs)',
    '--tk-tabs-badge-bg': 'Background of a badge',
  },
  example: {
    tabs: [
      { id: 'files', label: 'Files', badge: 12 },
      { id: 'changes', label: 'Changes', badge: 3 },
      { id: 'history', label: 'History' },
      { id: 'archive', label: 'Archive', disabled: true },
    ],
    value: 'files',
    label: 'View',
  },
  // Colour and weight are set on the label and badge, not the button: Tinkr's base CSS gives
  // every button `color: inherit; font: inherit` in a layer above this one. The bar's 3px
  // padding leaves room for the global focus outline, which a scrolling bar would clip.
  css: `
.tk-tabstrip { display: flex; flex: 1 1 auto; align-items: center; gap: var(--tk-tabs-gap, 2px); min-width: 0; max-width: 100%; padding: 3px; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); line-height: 1.2; }
.tk-tabstrip[data-overflow='scroll'] { flex-wrap: nowrap; overflow-x: auto; overflow-y: hidden; scrollbar-width: var(--tk-tabs-scrollbar, none); }
.tk-tabstrip[data-overflow='wrap'] { flex-wrap: wrap; }
.tk-tabstrip-tab { display: inline-flex; flex: none; align-items: center; gap: 6px; min-width: 0; max-width: min(var(--tk-tabs-max, 220px), 100%); min-height: 26px; margin: 0; padding: 0 10px; border: 0; border-radius: var(--tk-tab-radius); background: transparent; white-space: nowrap; transition: background-color calc(0.1s * var(--tk-motion)); }
.tk-tabstrip[data-overflow='wrap'] .tk-tabstrip-tab { flex: 0 1 auto; }
.tk-tabstrip[data-size='s'] { font-size: calc(11.5px * var(--tk-text-scale)); }
.tk-tabstrip[data-size='s'] .tk-tabstrip-tab { min-height: 22px; padding: 0 8px; gap: 5px; }
.tk-tabstrip-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-weight: 600; transition: color calc(0.1s * var(--tk-motion)); }
.tk-tabstrip-badge { flex: none; min-width: 16px; padding: 0 5px; border-radius: min(999px, var(--tk-radius-control)); background: var(--tk-tabs-badge-bg, color-mix(in srgb, var(--tk-text) 12%, transparent)); font-size: calc(10.5px * var(--tk-text-scale)); font-weight: 600; font-variant-numeric: tabular-nums; line-height: 16px; text-align: center; }
.tk-tabstrip-tab:hover:not(:disabled) .tk-tabstrip-label { color: var(--tk-text); }
.tk-tabstrip-tab[aria-selected='true'] { background: var(--tk-tab-bg-active); box-shadow: inset 0 -2px var(--tk-tab-line); }
.tk-tabstrip-tab[aria-selected='true'] .tk-tabstrip-label { color: var(--tk-text); }
.tk-tabstrip-tab[aria-selected='true'] .tk-tabstrip-badge { background: color-mix(in srgb, var(--tk-accent) 24%, transparent); color: var(--tk-text); }
.tk-tabstrip-tab:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); }
`,
  create(props, ctx) {
    let list = normalizeTabs(props.tabs)
    let value = props.value as string | undefined
    const rows = new Map<string, Row>()
    const root = ctx.h('div.tk-tabstrip', { role: 'tablist', 'data-tk-part': 'component.tk-tabs.root' })

    function makeRow(tab: Tab): Row {
      const label = ctx.h('span.tk-tabstrip-label', { text: tab.label, 'data-tk-part': 'component.tk-tabs.label' })
      const button = ctx.h('button.tk-tabstrip-tab', { type: 'button', role: 'tab', 'data-id': tab.id, 'data-tk-part': 'component.tk-tabs.tab' }, label) as HTMLButtonElement
      const row: Row = { tab, button, label, badge: null }
      setBadge(row, tab.badge)
      button.title = tab.title ?? tab.label
      return row
    }

    function setBadge(row: Row, text: string | undefined) {
      if (text === undefined) {
        row.badge?.remove()
        row.badge = null
        return
      }
      if (!row.badge) {
        row.badge = ctx.h('span.tk-tabstrip-badge', { 'data-tk-part': 'component.tk-tabs.badge' })
        row.button.append(row.badge)
      }
      if (row.badge.textContent !== text) row.badge.textContent = text
    }

    /** Change one tab's text in place: no new elements unless its badge comes or goes. */
    function patchRow(row: Row, tab: Tab) {
      const was = row.tab
      row.tab = tab
      if (was.label !== tab.label) row.label.textContent = tab.label
      if (was.badge !== tab.badge) setBadge(row, tab.badge)
      if (was.title !== tab.title || was.label !== tab.label) row.button.title = tab.title ?? tab.label
    }

    /** Bring the buttons in line with `list`, reusing the ones whose ids stay. */
    function render() {
      const order: HTMLButtonElement[] = []
      const keep = new Set<string>()
      for (const tab of list) {
        keep.add(tab.id)
        const row = rows.get(tab.id)
        if (row) patchRow(row, tab)
        else rows.set(tab.id, makeRow(tab))
        order.push(rows.get(tab.id)!.button)
      }
      for (const [id, row] of rows) {
        if (keep.has(id)) continue
        row.button.remove()
        rows.delete(id)
      }
      // Moving an element takes focus off it, so the children are only re-placed when the order changed.
      const kids = root.children
      const same = kids.length === order.length && order.every((b, i) => kids[i] === b)
      if (!same) root.replaceChildren(...order)
    }

    /** Ids and the controlled panel's id, from `controls`. */
    function link() {
      const prefix = typeof props.controls === 'string' && props.controls ? props.controls : ''
      for (const row of rows.values()) {
        if (prefix) {
          row.button.id = `${prefix}-tab-${row.tab.id}`
          row.button.setAttribute('aria-controls', `${prefix}-${row.tab.id}`)
        } else {
          row.button.removeAttribute('id')
          row.button.removeAttribute('aria-controls')
        }
      }
    }

    function paint() {
      // One tab stop: the selected tab, or the first enabled one when nothing is selected.
      const stop = list.find((t) => t.id === value && !t.disabled) ?? list.find((t) => !t.disabled)
      for (const tab of list) {
        const b = rows.get(tab.id)!.button
        const on = tab.id === value
        b.setAttribute('aria-selected', String(on))
        b.setAttribute('data-tk-state', on ? 'selected' : 'idle')
        b.tabIndex = stop === tab ? 0 : -1
        b.disabled = tab.disabled
      }
    }

    function head() {
      root.setAttribute('data-size', String(props.size))
      root.setAttribute('data-overflow', String(props.overflow))
      if (props.label) root.setAttribute('aria-label', String(props.label))
      else root.removeAttribute('aria-label')
    }

    /** Scroll a one-row bar so `b` is in sight. A wrapping bar shows every tab already. */
    function show(b: HTMLElement | undefined) {
      if (b && props.overflow === 'scroll' && typeof b.scrollIntoView === 'function') b.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    }

    // Keep the selected tab in sight when the selection changes (not on every update), in a
    // frame, once the change is laid out. Queued once however many changes come in a frame.
    let revealQueued = false
    function reveal() {
      if (revealQueued || props.overflow !== 'scroll') return
      revealQueued = true
      ctx.frame(() => {
        revealQueued = false
        show(value === undefined ? undefined : rows.get(value)?.button)
      })
    }

    function choose(id: string) {
      if (id === value) return
      value = id
      paint()
      reveal()
      ctx.emit('change', id)
    }

    const indexOf = (el: Element | null) => {
      const id = el?.closest<HTMLElement>('.tk-tabstrip-tab')?.dataset.id
      return id === undefined ? -1 : list.findIndex((t) => t.id === id)
    }

    root.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLButtonElement>('.tk-tabstrip-tab')
      if (b && !b.disabled && root.contains(b) && b.dataset.id !== undefined) choose(b.dataset.id)
    }, { signal: ctx.signal })

    root.addEventListener('keydown', (e: Event) => {
      const event = e as KeyboardEvent
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const from = indexOf(event.target as Element)
      if (from < 0) return
      if (props.manual === true && (event.key === 'Enter' || event.key === ' ')) {
        // The button would also click on its own; choosing the same tab twice does nothing.
        event.preventDefault()
        if (!list[from]!.disabled) choose(list[from]!.id)
        return
      }
      const to = nextTabIndex(list, from, event.key)
      if (to === null) return
      event.preventDefault()
      const tab = list[to]!
      const b = rows.get(tab.id)!.button
      b.focus()
      // Manual: focus moves, the selection (and the tab stop) stays until Enter or Space.
      if (props.manual === true) show(b)
      else choose(tab.id)
    }, { signal: ctx.signal })

    // A mouse wheel scrolls a one-row bar sideways, as the dock's tabs do. Passive, and it
    // reads no layout: setting scrollLeft on a bar that fits does nothing.
    root.addEventListener('wheel', (e: Event) => {
      const event = e as WheelEvent
      if (props.overflow !== 'scroll' || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      root.scrollLeft += event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY
    }, { signal: ctx.signal, passive: true })

    render()
    link()
    head()
    paint()

    return {
      el: root,
      update(next, prev) {
        props = next
        if (next.tabs !== prev.tabs) {
          list = normalizeTabs(next.tabs)
          render()
          link()
        } else if (next.controls !== prev.controls) link()
        head()
        // The value prop moves the selection only when it changes: a consumer that updates a
        // badge without keeping `value` in step doesn't send the user back to the old tab.
        const moved = next.value !== prev.value
        if (moved) value = next.value as string | undefined
        paint()
        if (moved) reveal()
      },
    }
  },
}
