// The layout group of Tinkr's own components: the pieces a panel is built from rather than
// the controls inside it. Each lives in its own file; this list is what the built-in
// "components" plugin registers (see index.ts).
//
//  - tk-tabs         a tab bar (tabs.ts)
//  - tk-section      a titled, optionally collapsible block (section.ts)
//  - tk-card         a surface with a title row and footer (card.ts)
//  - tk-panel-shell  top bar, one scrolling body, footer (shell.ts)

import type { ComponentDefinition } from '../../plugins/api'
import { card } from './card'
import { section } from './section'
import { panelShell } from './shell'
import { tabs } from './tabs'

export const LAYOUT_COMPONENTS: ComponentDefinition[] = [tabs, section, card, panelShell]
