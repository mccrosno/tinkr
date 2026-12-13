// tk-tabs: a row of tabs that picks which view a panel shows. It draws only the tab bar;
// the consumer shows the matching content (and gives it the ids `controls` names).
//
// Split in two like tk-segmented (docs/design/skins-3.1.0.md §1): src/kit/model/tabs.ts keeps
// the selection, the keys and the ids, and hands over a view-model with a bundle on every tab.
// Tinkr's own skin, which builds the elements, is in src/kit/skin/targets/tabs.ts; a theme can
// draw the bar another way (a skin, src/kit/skin/). Notes on the pattern (see segmented.ts for
// the general one):
//  - bundles run through one delegated listener per event type on the root (click, keydown);
//  - the roving tabindex stays on the selected tab, so Tab leaves the bar and comes back to it;
//  - the arrow keys' focus move is the model's, whatever skin draws the tabs.
//
// Class names are `tk-tabstrip*`, not `tk-tabs`/`tk-tab`: those belong to the dock
// (src/styles/dock.css), whose rules and pointer code would otherwise act on these.

import type { ComponentDefinition } from '../../plugins/api'
import { toneRules } from './displayShared'
import { createBinder } from '../model/bundle'
import { modelContext } from '../model/context'
import { isIconOnly as itemIsIconOnly, readItems, type Item } from '../model/items'
import { TAB_TONES, TABS_ITEMS, tabsModel } from '../model/tabs'
import { hostSkin, type SkinHost } from '../skin/host'
import { skinRegistry } from '../skin/registry'
import '../skin/targets'
import { revealTab } from '../skin/targets/tabs'

export { TAB_TONES }
export { nextTabIndex } from '../model/tabs'

export interface Tab {
  id: string
  label: string
  /** The icon's path data: what `icon` (a name or path data) stood for when the tabs were read. */
  icon?: string
  /** What the icon becomes while the tab is selected (a filled one, say). */
  iconActive?: string
  tone?: string
  badge?: string
  title?: string
  disabled: boolean
}

/** An icon with no label: only the icon is drawn, and the tab's name comes from `title` (or the id). */
export const isIconOnly = (tab: Pick<Tab, 'icon' | 'label'>) => itemIsIconOnly(tab)

/** What a tab is called in its tooltip and to screen readers: `title`, else the label, else (icon-only) the id. */
export const tabName = (tab: Tab) => tab.title ?? (isIconOnly(tab) ? tab.id : tab.label)

function toTab(item: Item): Tab {
  if (item.plain) return { id: item.id, label: item.label, disabled: false }
  const tab: Tab = { id: item.id, label: item.label, badge: item.badge, title: item.title, disabled: item.disabled }
  if (item.icon !== undefined) tab.icon = item.icon
  if (item.iconActive !== undefined) tab.iconActive = item.iconActive
  if (item.tone !== undefined) tab.tone = item.tone
  return tab
}

/** Strings, or { id, label?, icon?, iconActive?, tone?, badge?, title?, disabled? } objects → tabs. Bad entries and repeated ids are dropped. */
export function normalizeTabs(raw: unknown): Tab[] {
  return readItems(raw, TABS_ITEMS).map(toTab)
}

export const tabs: ComponentDefinition = {
  name: 'tabs',
  version: '1.0.0',
  docs: 'A tab bar that picks which view a panel shows. It draws the tabs only: show the matching content yourself, and pass `controls` to link each tab to it (tab "a" controls the element with id `<controls>-a`, and is labelled by `<controls>-tab-a`).',
  props: {
    tabs: { type: 'array', required: true, description: 'Strings, or { id, label?, icon?, iconActive?, tone?, badge?, title?, disabled? } (badge is text or a number). `icon` is an icon\'s name ("files"; Tinkr and plugins offer a set, and a plugin or theme can redraw a name) or SVG path data on a 24x24 grid ("M4 6h16M4 12h16"), drawn before the label (after it with `iconPosition`). `iconActive` is what the icon becomes while the tab is selected, and `tone` (accent, ok, warn or danger) tints an unselected tab. With an icon and no label the tab shows only the icon, and `title` is its tooltip and its name for screen readers (the id when there is no title), so give one. Anything that isn\'t a known name or path data is ignored. The user\'s "controls show" setting (icons, icons and labels, or text) decides whether an icon-only tab also shows its name.' },
    value: { type: 'string', description: 'The selected tab\'s id.' },
    controls: { type: 'string', description: 'An id prefix: tab "a" gets the id `<controls>-tab-a` and aria-controls `<controls>-a`.' },
    size: { type: 'enum', values: ['s', 'm'], default: 'm', description: 'Tab height.' },
    iconPosition: { type: 'enum', values: ['start', 'end'], default: 'start', description: 'Whether tab icons come before or after the name.' },
    overflow: { type: 'enum', values: ['scroll', 'wrap'], default: 'scroll', description: 'When the tabs don\'t fit: scroll sideways in one row, or wrap onto more rows.' },
    manual: { type: 'boolean', default: false, description: 'Arrow keys only move focus, and Enter or Space selects. Off: arrows select as they move.' },
    label: { type: 'string', description: 'What the tabs choose between, read by screen readers.' },
    skin: { type: 'string', description: 'A skin to draw this one control with ("orrery.ring"), whatever the theme and the user picked. An unknown name is ignored.' },
  },
  events: ['change'],
  vmodel: { prop: 'value', event: 'change' },
  parts: {
    root: 'The tab bar (data-overflow="scroll" or "wrap", data-size)',
    tab: 'One tab (data-tk-state="selected" on the chosen one; data-icon="only" or "with" when it has an icon; data-tone)',
    label: 'A tab\'s name (hidden on an icon-only tab, unless the "controls show" setting asks for names)',
    icon: 'A tab\'s icon',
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
    '--tk-tabs-icon-size': 'Size of a tab\'s icon (16px, 14px in size s)',
    '--tk-icon-stroke': 'Weight of the line icons drawn by every component and card (1.6 unless set)',
  },
  example: {
    tabs: [
      // Icon (by name) and label, icon only (its `title` is the tooltip and the name; one is path data), then text only.
      { id: 'files', label: 'Files', badge: 12, icon: 'folder' },
      { id: 'changes', title: 'Changes', badge: 3, icon: 'pencil', tone: 'warn' },
      { id: 'history', title: 'History', icon: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7v5l3 2' },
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
.tk-tabstrip-icon { flex: none; width: var(--tk-tabs-icon-size, 16px); height: var(--tk-tabs-icon-size, 16px); transition: color calc(0.1s * var(--tk-motion)); }
.tk-tabstrip[data-size='s'] .tk-tabstrip-icon { width: var(--tk-tabs-icon-size, 14px); height: var(--tk-tabs-icon-size, 14px); }
.tk-tabstrip[data-icon-position='end'] .tk-tabstrip-icon { order: 1; }
.tk-tabstrip[data-icon-position='end'] .tk-tabstrip-badge { order: 2; }
.tk-tabstrip-tab[data-icon='only'] { justify-content: center; padding: 0 8px; }
.tk-tabstrip[data-size='s'] .tk-tabstrip-tab[data-icon='only'] { padding: 0 6px; }
.tk-tabstrip-tab[data-icon='only'] .tk-tabstrip-label { display: none; }
/* "Controls show": the user's (or a theme's, or a panel's) choice on any ancestor. Icons only is the default. */
[data-tk-controls='both'] .tk-tabstrip-tab[data-icon='only'], [data-tk-controls='text'] .tk-tabstrip-tab[data-icon='only'] { padding: 0 10px; }
[data-tk-controls='both'] .tk-tabstrip[data-size='s'] .tk-tabstrip-tab[data-icon='only'], [data-tk-controls='text'] .tk-tabstrip[data-size='s'] .tk-tabstrip-tab[data-icon='only'] { padding: 0 8px; }
[data-tk-controls='both'] .tk-tabstrip-tab[data-icon='only'] .tk-tabstrip-label, [data-tk-controls='text'] .tk-tabstrip-tab[data-icon='only'] .tk-tabstrip-label { display: inline; }
[data-tk-controls='text'] .tk-tabstrip-icon { display: none; }
${toneRules('tk-tabstrip-tab', TAB_TONES)}
.tk-tabstrip-tab[data-tone]:not([aria-selected='true']) .tk-tabstrip-label, .tk-tabstrip-tab[data-tone]:not([aria-selected='true']) .tk-tabstrip-icon { color: var(--tkc-tone); }
.tk-tabstrip-tab:hover:not(:disabled) .tk-tabstrip-label, .tk-tabstrip-tab:hover:not(:disabled) .tk-tabstrip-icon { color: var(--tk-text); }
.tk-tabstrip-tab[aria-selected='true'] { background: var(--tk-tab-bg-active); box-shadow: inset 0 -2px var(--tk-tab-line); }
.tk-tabstrip-tab[aria-selected='true'] .tk-tabstrip-label, .tk-tabstrip-tab[aria-selected='true'] .tk-tabstrip-icon { color: var(--tk-text); }
.tk-tabstrip-tab[aria-selected='true'] .tk-tabstrip-badge { background: color-mix(in srgb, var(--tk-accent) 24%, transparent); color: var(--tk-text); }
.tk-tabstrip-tab:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); }
`,
  create(props, ctx) {
    const binder = createBinder()
    let host: SkinHost | null = null
    const model = tabsModel(props, modelContext(ctx, binder, {
      changed: () => host?.patch(),
      // Arrow keys focus a tab; with manual activation nothing else scrolls it into sight.
      focus(key) {
        const el = binder.el(key)
        el?.focus()
        if (model.vm.manual) revealTab(el, model.vm.overflow)
      },
      root: () => host?.el ?? null,
    }))
    // Tinkr's skin, unless a theme, the user or this instance's `skin` prop picks another (src/kit/skin/registry.ts).
    host = hostSkin({ registry: skinRegistry, target: 'tk-tabs', vm: () => model.vm, binder, at: ctx.host, instance: typeof props.skin === 'string' ? props.skin : null, signal: ctx.signal, frame: ctx.frame })
    return {
      el: host.el,
      update(next, prev) {
        model.update(next, prev)
      },
    }
  },
}
