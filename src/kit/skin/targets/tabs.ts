// tk-tabs as a skin target: its contract, and Tinkr's own skin (a code skin: the same
// elements and classes the control always had, so themes' CSS and the kit's tests see no change).
//
// Class names are `tk-tabstrip*`, not `tk-tabs`/`tk-tab`: those belong to the dock
// (src/styles/dock.css), whose rules and pointer code would otherwise act on these.
// What belongs to the bar's look is here: tabs are kept by id, so a new badge count changes
// one text node instead of rebuilding the bar, a wheel scrolls a one-row bar sideways, and
// the selected tab is brought into sight.

import { iconSlot, type IconSlot } from '../../components/displayShared'
import type { TabsVM, TabVM } from '../../model/tabs'
import type { SkinDef, SkinTarget } from '../types'
import { tabsContract } from './tabsContract'

/** Scroll a one-row bar so `el` is in sight. A wrapping bar shows every tab already. */
export function revealTab(el: HTMLElement | undefined, overflow: 'scroll' | 'wrap') {
  if (el && overflow === 'scroll' && typeof el.scrollIntoView === 'function') el.scrollIntoView({ inline: 'nearest', block: 'nearest' })
}

/** One tab's elements, kept for the life of the tab. */
interface Row {
  tab: TabVM
  button: HTMLButtonElement
  label: HTMLElement
  /** The tab's icon, drawn, changed or removed in place. */
  icon: IconSlot
  badge: HTMLElement | null
}

export const tabsDefaultSkin: SkinDef<TabsVM> = {
  id: 'default',
  target: 'tk-tabs',
  provider: 'tinkr',
  contract: '1',
  mount(host, first, ctx) {
    const rows = new Map<string, Row>()
    const root = ctx.h('div.tk-tabstrip')
    let drawn: TabsVM = first

    function setBadge(row: Row, text: string | null) {
      if (text === null) {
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

    function makeRow(tab: TabVM): Row {
      // The name element always holds the words; CSS hides it for an icon-only tab unless the user asked for names.
      const label = ctx.h('span.tk-tabstrip-label', { text: tab.label, 'data-tk-part': 'component.tk-tabs.label' })
      const button = ctx.h('button.tk-tabstrip-tab', { type: 'button' }, label) as HTMLButtonElement
      const row: Row = { tab, button, label, icon: iconSlot(ctx.svg, 'tk-tabstrip-icon', 'component.tk-tabs.icon'), badge: null }
      ctx.bind(button, tab.button)
      row.icon.set(button, tab.icon?.d)
      setBadge(row, tab.badge)
      return row
    }

    /** Change one tab in place: no new elements unless its icon or badge comes or goes. */
    function patchRow(row: Row, tab: TabVM) {
      const was = row.tab
      if (was === tab) return
      row.tab = tab
      ctx.bind(row.button, tab.button)
      if (was.label !== tab.label) row.label.textContent = tab.label
      if (was.icon?.d !== tab.icon?.d) row.icon.set(row.button, tab.icon?.d)
      if (was.badge !== tab.badge) setBadge(row, tab.badge)
    }

    /** Bring the buttons in line with the tabs, reusing the ones whose ids stay. */
    function render(vm: TabsVM) {
      const order: HTMLButtonElement[] = []
      const keep = new Set<string>()
      for (const tab of vm.tabs) {
        keep.add(tab.key)
        const row = rows.get(tab.key)
        if (row) patchRow(row, tab)
        else rows.set(tab.key, makeRow(tab))
        order.push(rows.get(tab.key)!.button)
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

    // Keep the selected tab in sight when the selection changes (not on every update), in a
    // frame, once the change is laid out. Queued once however many changes come in a frame.
    let revealQueued = false
    function reveal() {
      if (revealQueued || drawn.overflow !== 'scroll') return
      revealQueued = true
      ctx.frame(() => {
        revealQueued = false
        const value = drawn.value
        revealTab(value === null ? undefined : rows.get(value)?.button, drawn.overflow)
      })
    }

    function draw(vm: TabsVM, prev: TabsVM | null) {
      if (vm === prev) return
      ctx.bind(root, vm.root)
      if (!prev || vm.tabs !== prev.tabs) render(vm)
      drawn = vm
      if (prev && vm.value !== prev.value) reveal()
    }

    // A mouse wheel scrolls a one-row bar sideways, as the dock's tabs do. Passive, and it
    // reads no layout: setting scrollLeft on a bar that fits does nothing.
    root.addEventListener('wheel', (e: Event) => {
      const event = e as WheelEvent
      if (drawn.overflow !== 'scroll' || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      root.scrollLeft += event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY
    }, { signal: ctx.signal, passive: true })

    draw(first, null)
    host.append(root)
    return { el: root, update: (vm, prev) => draw(vm, prev) }
  },
}

export const tabsTarget: SkinTarget<TabsVM> = {
  contract: tabsContract,
  defaultSkin: tabsDefaultSkin,
  events: ['click', 'keydown'],
}
