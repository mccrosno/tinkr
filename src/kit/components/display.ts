// The display components: pieces that show something and ask little of the user. Each is
// an ordinary `ComponentDefinition` in a file of its own; this list is what the built-in
// components plugin registers (see index.ts). Their shared CSS pieces and number
// formatting are in displayShared.ts.
//
//  tk-hover         a rich hover card for any element tree (attach)
//  tk-status-pill   a short state with a dot ("Running")
//  tk-kpi           one figure as a tile, with an optional tk-delta
//  tk-delta         a change badge ("▲ +3.2%")
//  tk-empty-state   what a panel shows when it has nothing yet
//  tk-icon-label    a field label with help in Tinkr's own tooltip
//  tk-inline-bar    a thin value bar for a table cell
//  tk-range-bar     a thin low–high bar with an optional point

import type { ComponentDefinition } from '../../plugins/api'
import { inlineBar, rangeBar } from './bars'
import { delta } from './delta'
import { emptyState } from './emptyState'
import { hover } from './hover'
import { iconLabel } from './iconLabel'
import { kpi } from './kpi'
import { statusPill } from './statusPill'

// tk-delta comes before tk-kpi, which uses it (either order works: a missing component fills in when it appears).
export const DISPLAY_COMPONENTS: ComponentDefinition[] = [hover, statusPill, delta, kpi, emptyState, iconLabel, inlineBar, rangeBar]
