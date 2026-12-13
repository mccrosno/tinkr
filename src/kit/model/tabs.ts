// tk-tabs' headless part: which tab is selected, the tablist keyboard model (automatic or
// manual activation), ids for `controls`, and what every tab shows. It draws nothing;
// src/kit/skin/targets/tabs.ts is Tinkr's skin for it. Contract `tk-tabs@1`.

import { onIconsChange } from '../icons'
import { makeBundle, sameAttrs, type Bundle } from './bundle'
import type { ModelContext, ModelInstance } from './context'
import { itemView, readItems, sameView, type ControlLabels, type Item, type ItemVM, type ReadOptions } from './items'

/** The tones a tab can take (its icon and name are tinted until it is selected). */
export const TAB_TONES = ['accent', 'ok', 'warn', 'danger']

export const TABS_ITEMS: ReadOptions = { idKey: 'id', tones: TAB_TONES, unique: true, badge: true }

export interface TabVM extends ItemVM {
  /**
   * Needs a <button>: role=tab, aria-selected, the roving tabindex, title, aria-label (with the
   * badge) when icon-only, id and aria-controls with `controls`, data-tk-state, data-icon,
   * data-tone, data-id, disabled and the tab part; click.
   */
  readonly button: Bundle
}

export interface TabsVM {
  /** role=tablist, aria-label, data-size, data-icon-position, data-overflow and the root part; keydown. */
  readonly root: Bundle
  readonly size: 's' | 'm'
  readonly iconPosition: 'start' | 'end'
  readonly overflow: 'scroll' | 'wrap'
  /** Arrow keys only move focus; Enter or Space selects. */
  readonly manual: boolean
  readonly labels: ControlLabels
  readonly count: number
  /** -1 when nothing is selected. */
  readonly selectedIndex: number
  /** The selected id, whether or not a tab has it. */
  readonly value: string | null
  readonly tabs: readonly TabVM[]
}

/** The bundle key of a tab's button. */
export const tabKey = (id: string) => `tab:${id}`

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
  let step = 0
  if (key === 'ArrowRight') step = 1
  else if (key === 'ArrowLeft') step = -1
  if (!step) return null
  const at = enabled.indexOf(from)
  // From a disabled or unknown tab, Right goes to the first and Left to the last.
  if (at < 0) return step > 0 ? enabled[0]! : enabled[enabled.length - 1]!
  return enabled[(at + step + enabled.length) % enabled.length]!
}

const sameTab = (a: TabVM, b: TabVM) => sameView(a, b) && sameAttrs(a.button, b.button)

export function tabsModel(initial: Record<string, unknown>, ctx: ModelContext): ModelInstance<TabsVM> {
  let props = initial
  let items: Item[] = readItems(props.tabs, TABS_ITEMS)
  let value = props.value as string | undefined
  let vm: TabsVM

  const manual = () => props.manual === true

  function choose(id: string) {
    if (id === value) return
    value = id
    refresh()
    ctx.emit('change', id)
  }

  function onKey(e: Event) {
    const event = e as KeyboardEvent
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const at = ctx.keyOf(event.target)
    const from = items.findIndex((t) => tabKey(t.id) === at)
    if (from < 0) return
    if (manual() && (event.key === 'Enter' || event.key === ' ')) {
      // The button would also click on its own; choosing the same tab twice does nothing.
      event.preventDefault()
      if (!items[from]!.disabled) choose(items[from]!.id)
      return
    }
    const to = nextTabIndex(items, from, event.key)
    if (to === null) return
    event.preventDefault()
    const tab = items[to]!
    ctx.focus(tabKey(tab.id))
    // Manual: focus moves, the selection (and the tab stop) stays until Enter or Space.
    if (!manual()) choose(tab.id)
  }

  function build(prev: TabsVM | undefined): TabsVM {
    const labels = ctx.labels()
    const prefix = typeof props.controls === 'string' && props.controls ? props.controls : ''
    // One tab stop: the selected tab, or the first enabled one when nothing is selected.
    const stop = items.find((t) => t.id === value && !t.disabled) ?? items.find((t) => !t.disabled)
    const old = new Map(prev?.tabs.map((t) => [t.key, t]))
    const tabs = items.map((item): TabVM => {
      const view = itemView(item, { selected: item.id === value, labels })
      const id = item.id
      let name: string | null = null
      // A tab with no visible words (icon-only) is named for screen readers, with its badge.
      if (view.iconOnly) name = view.badge === null ? view.name : `${view.name}, ${view.badge}`
      const button = makeBundle(tabKey(id), {
        role: 'tab',
        'data-id': id,
        'data-tk-part': 'component.tk-tabs.tab',
        title: view.name,
        'aria-label': name,
        'data-icon': view.baseIcon ? (view.iconOnly ? 'only' : 'with') : null,
        'data-tone': view.tone,
        id: prefix ? `${prefix}-tab-${id}` : null,
        'aria-controls': prefix ? `${prefix}-${id}` : null,
        'aria-selected': String(view.selected),
        'data-tk-state': view.selected ? 'selected' : 'idle',
        tabindex: stop === item ? '0' : '-1',
        disabled: item.disabled ? '' : null,
      }, { click: () => !items.find((t) => t.id === id)?.disabled && choose(id) }, { needs: 'button' })
      const next: TabVM = Object.freeze({ ...view, button })
      const was = old.get(id)
      return was && sameTab(was, next) ? was : next
    })
    const root = makeBundle('root', {
      role: 'tablist',
      'data-tk-part': 'component.tk-tabs.root',
      'data-size': String(props.size),
      'data-icon-position': String(props.iconPosition),
      'data-overflow': String(props.overflow),
      'aria-label': props.label ? String(props.label) : null,
    }, { keydown: onKey }, { needs: 'any' })
    return Object.freeze({
      root: prev && sameAttrs(prev.root, root) ? prev.root : root,
      size: props.size === 's' ? 's' : 'm',
      iconPosition: props.iconPosition === 'end' ? 'end' : 'start',
      overflow: props.overflow === 'wrap' ? 'wrap' : 'scroll',
      manual: manual(),
      labels,
      count: tabs.length,
      selectedIndex: items.findIndex((t) => t.id === value),
      value: value ?? null,
      tabs: prev && prev.tabs.length === tabs.length && tabs.every((t, i) => t === prev.tabs[i]) ? prev.tabs : Object.freeze(tabs),
    } satisfies TabsVM)
  }

  function refresh() {
    vm = build(vm)
    ctx.changed()
  }

  vm = build(undefined)

  // A plugin or theme that adds or removes icons by name changes what the names stand for:
  // read the tabs again (an unknown name becomes a known one).
  const stopIcons = onIconsChange(() => {
    items = readItems(props.tabs, TABS_ITEMS)
    refresh()
  })
  ctx.signal.addEventListener('abort', stopIcons, { once: true })

  return {
    get vm() {
      return vm
    },
    update(next, prev) {
      props = next
      if (next.tabs !== prev.tabs) items = readItems(next.tabs, TABS_ITEMS)
      // The value prop moves the selection only when it changes: a consumer that updates a
      // badge without keeping `value` in step doesn't send the user back to the old tab.
      if (next.value !== prev.value) value = next.value as string | undefined
      refresh()
    },
  }
}
