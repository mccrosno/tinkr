// Items: the options of a segmented control, the tabs of a tab bar, and later chips, card
// actions and icon buttons. One reader for what callers pass, and one pure function for what
// an item shows (its words, its name, its icon after "Controls show"), tested without a DOM.
// See docs/design/skins-3.1.0.md §1.3.

import { iconPath } from '../icons'
import type { IconRef } from './bundle'

/** The user's "Controls show" choice: icons only, icons and labels, or text only. */
export type ControlLabels = 'icons' | 'both' | 'text'

export const CONTROL_LABELS: readonly ControlLabels[] = ['icons', 'both', 'text']

/** An item as given, read: what the caller asked for, before selection or "Controls show". */
export interface Item {
  id: string
  /** The words. Empty with an icon: an icon-only item. */
  label: string
  /** The icon's path data: what `icon` (a name or path data) stood for when the items were read. */
  icon?: string
  /** The name `icon` was given by, when it was one. */
  iconName?: string
  /** What the icon becomes while the item is selected. */
  iconActive?: string
  iconActiveName?: string
  tone?: string
  title?: string
  badge?: string
  disabled: boolean
  /** Given as a bare string or number rather than an object. */
  plain: boolean
}

export interface ReadOptions {
  /** The field that names an item: 'value' for options, 'id' for tabs. */
  idKey: string
  /** The tones an item may take; others are dropped. */
  tones: readonly string[]
  /** Drop items with an empty id, and any id seen before. */
  unique?: boolean
  /** Read a `badge` (text or a number; an empty string is none). */
  badge?: boolean
}

/** A name or path data → an IconRef, following api.icons and the theme's icons. */
export function iconRef(value: unknown): IconRef | null {
  const d = iconPath(value)
  if (d === undefined) return null
  return typeof value === 'string' && value !== d ? { d, name: value } : { d }
}

/** Strings, numbers or objects → items. Bad entries are dropped. */
export function readItems(raw: unknown, options: ReadOptions): Item[] {
  if (!Array.isArray(raw)) return []
  const out: Item[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    let item: Item | null = null
    if (typeof entry === 'string' || typeof entry === 'number') item = { id: String(entry), label: String(entry), disabled: false, plain: true }
    else if (entry && typeof entry === 'object' && options.idKey in entry) {
      const o = entry as Record<string, unknown>
      const rawId = o[options.idKey]
      if (options.unique && (rawId === undefined || rawId === null || rawId === '')) continue
      // A usable icon (a name Tinkr or a plugin has, or path data) with no label makes an icon-only item.
      // Without a usable icon the id is still the label.
      const icon = iconRef(o.icon)
      const label = o.label === undefined || o.label === null ? (icon ? '' : String(rawId)) : String(o.label)
      item = { id: String(rawId), label, title: typeof o.title === 'string' ? o.title : undefined, disabled: o.disabled === true, plain: false }
      if (options.badge) item.badge = typeof o.badge === 'number' || (typeof o.badge === 'string' && o.badge !== '') ? String(o.badge) : undefined
      if (icon) {
        item.icon = icon.d
        if (icon.name !== undefined) item.iconName = icon.name
        const active = iconRef(o.iconActive)
        if (active) {
          item.iconActive = active.d
          if (active.name !== undefined) item.iconActiveName = active.name
        }
      }
      if (typeof o.tone === 'string' && options.tones.includes(o.tone)) item.tone = o.tone
    }
    if (!item) continue
    if (options.unique) {
      if (seen.has(item.id)) continue
      seen.add(item.id)
    }
    out.push(item)
  }
  return out
}

/** Same id, words, icons, tone, title, badge and state. */
export function sameItem(a: Item, b: Item): boolean {
  return a.id === b.id && a.label === b.label && a.icon === b.icon && a.iconActive === b.iconActive && a.tone === b.tone && a.title === b.title && a.badge === b.badge && a.disabled === b.disabled
}

export const sameItems = (a: readonly Item[], b: readonly Item[]) => a.length === b.length && a.every((item, i) => sameItem(item, b[i]!))

/** An icon with no label: only the icon is drawn, and the item's name comes from `title` (or the id). */
export const isIconOnly = (item: { icon?: unknown; label: string }) => item.icon !== undefined && item.label === ''

/** What an item is called to screen readers: `title`, else the label, else (icon-only) the id. */
export const itemName = (item: Pick<Item, 'id' | 'label' | 'icon' | 'title'>) => item.title ?? (isIconOnly(item) ? item.id : item.label)

/** What one item shows, worked out once for every skin. */
export interface ItemVM {
  /** The item's id (an option's value, a tab's id). */
  readonly key: string
  /** The words to show. For an icon-only item, its name, shown only when the user asks for names. */
  readonly label: string
  /** Its accessible name. */
  readonly name: string
  /** The tooltip the caller gave, if any. */
  readonly title: string | null
  /** The icon to draw now: the active one while selected. */
  readonly icon: IconRef | null
  /** The icon while not selected, whatever the selection (a skin can tell a new icon from a selection change). */
  readonly baseIcon: IconRef | null
  readonly iconOnly: boolean
  /** Draw the icon, after "Controls show". */
  readonly showIcon: boolean
  /** Draw the words, after "Controls show". */
  readonly showLabel: boolean
  readonly tone: string | null
  readonly badge: string | null
  readonly selected: boolean
  readonly disabled: boolean
}

/** The view of one item: pure, from the item, whether it is selected and the "Controls show" choice. */
export function itemView(item: Item, state: { selected: boolean; labels: ControlLabels; disabled?: boolean }): ItemVM {
  const iconOnly = isIconOnly(item)
  const name = itemName(item)
  const baseIcon: IconRef | null = item.icon === undefined ? null : item.iconName === undefined ? { d: item.icon } : { d: item.icon, name: item.iconName }
  let icon = baseIcon
  if (state.selected && item.iconActive !== undefined) icon = item.iconActiveName === undefined ? { d: item.iconActive } : { d: item.iconActive, name: item.iconActiveName }
  return Object.freeze({
    key: item.id,
    label: iconOnly ? name : item.label,
    name,
    title: item.title ?? null,
    icon,
    baseIcon,
    iconOnly,
    showIcon: baseIcon !== null && state.labels !== 'text',
    showLabel: !iconOnly || state.labels !== 'icons',
    tone: item.tone ?? null,
    badge: item.badge ?? null,
    selected: state.selected,
    disabled: item.disabled || state.disabled === true,
  })
}

/** Two views that show the same thing (a skin can keep the old one). */
export function sameView(a: ItemVM, b: ItemVM): boolean {
  return a.key === b.key && a.label === b.label && a.name === b.name && a.title === b.title && a.icon?.d === b.icon?.d && a.baseIcon?.d === b.baseIcon?.d && a.iconOnly === b.iconOnly && a.showIcon === b.showIcon && a.showLabel === b.showLabel && a.tone === b.tone && a.badge === b.badge && a.selected === b.selected && a.disabled === b.disabled
}

/** Read `raw` and view every item: what a skin draws for a list of options or tabs. */
export function normalizeItems(raw: unknown, options: ReadOptions & { selected?: string | null; labels?: ControlLabels; disabled?: boolean }): ItemVM[] {
  const labels = options.labels ?? 'icons'
  return readItems(raw, options).map((item) => itemView(item, { selected: options.selected !== undefined && options.selected !== null && item.id === options.selected, labels, disabled: options.disabled }))
}

/** The "Controls show" choice that applies at `el`: the nearest [data-tk-controls], else icons only. */
export function controlLabelsAt(el: Element | null): ControlLabels {
  const at = el?.closest('[data-tk-controls]') ?? (typeof document === 'undefined' ? null : document.documentElement)
  const value = at?.getAttribute('data-tk-controls')
  return CONTROL_LABELS.includes(value as ControlLabels) ? (value as ControlLabels) : 'icons'
}
