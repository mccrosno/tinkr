// The rail's pure helpers (docs/design/skins-3.1.0.md §6.3): the stores' values in, the
// view-model's input and the stacked form's height out. No Vue or stores, so they are tested
// without a page (test/skinRail.test.ts); PanelRail.vue wires them up.

import type { Icon } from '../../plugins/icons'
import type { RailPinInput } from '../../kit/skin/targets/rail'

/** A pinned panel as PanelRail.vue reads it from the stores. */
export interface PinnedPanel {
  id: string
  title: string
  icon: Icon | null
  enabled: boolean
  shown: boolean
  badge: boolean
}

/**
 * The pins a skin is given. `redraw` turns Tinkr's own icon paths into the ones a plugin or
 * theme redrew (kit/icons.ts `redrawn`). An icon that is an image file has no path, so a skin
 * gets none and draws the title's first letter, as Tinkr's own button does.
 */
export function pinInputs(pinned: readonly PinnedPanel[], redraw: (path: string) => string = (p) => p): RailPinInput[] {
  return pinned.map((p) => ({
    id: p.id,
    title: p.title,
    iconPath: p.icon && 'path' in p.icon ? redraw(p.icon.path) : null,
    enabled: p.enabled,
    shown: p.shown,
    badge: p.badge,
  }))
}

/** What's around the labelled form's rows besides the foot itself: padding and borders. */
export const AROUND = 13
/** One row of the labelled form. */
export const ROW = 34

/**
 * How tall the labelled form wants to be, from its rows so it's right before the first time
 * it's shown too: each pin and "All panels", plus the buttons at the foot. 0 = the icon strip.
 */
export function railHeight(nav: 'stacked' | 'rail', pins: number, foot: number): number {
  return nav === 'stacked' ? (pins + 1) * ROW + foot + AROUND : 0
}
