// tk-dock-tab: a panel's tab in a card header, with the button that closes the panel. The
// kit's version of Tinkr's own PanelTab.vue, so a skin can redraw the dock's tabs. It is a
// control, not the dock: choosing and dragging a tab are DockLayout.vue's, which listens on
// the tab element; this fires `close` from the button.
//
// Split in two like tk-segmented (docs/design/skins-3.1.0.md §1): src/kit/model/dockTab.ts keeps
// the attributes and the close press, and Tinkr's own skin, which builds the elements, is in
// src/kit/skin/targets/dockTab.ts. Its look is dock.css's `.tk-tab` rules plus the rules below
// for the title and the close button.

import type { ComponentDefinition } from '../../plugins/api'
import { ICON_PROP } from './displayShared'
import { createBinder } from '../model/bundle'
import { modelContext } from '../model/context'
import { dockTabModel } from '../model/dockTab'
import { hostSkin, type SkinHost } from '../skin/host'
import { skinRegistry } from '../skin/registry'
import '../skin/targets'

export const dockTab: ComponentDefinition = {
  name: 'dock-tab',
  version: '1.0.0',
  docs: 'A panel\'s tab in a card header: its title (with an optional icon before it) and a button that closes the panel. It does not choose or drag; the dock does that on the tab element.',
  props: {
    title: { type: 'string', description: 'The tab\'s title (the panel id when left out).' },
    panel: { type: 'string', required: true, description: 'The panel\'s id (data-tk-panel).' },
    active: { type: 'boolean', default: false, description: 'The front tab of its card.' },
    icon: ICON_PROP,
    closeLabel: { type: 'string', description: 'The close button\'s name for screen readers ("Close <title>" when left out).' },
    closeHint: { type: 'string', description: 'The close button\'s tooltip ("Close panel" when left out).' },
    skin: { type: 'string', description: 'A skin to draw this one control with ("orrery.ring"), whatever the theme and the user picked. An unknown name is ignored.' },
  },
  events: ['close'],
  parts: {
    root: 'The tab (data-tk-state="active" on the front one)',
    icon: 'The icon before the title',
    close: 'The close button',
  },
  tokens: {
    '--tk-tab-bg-active': 'Background of the front tab (shared with tk-tabs)',
    '--tk-tab-radius': 'Tab corners (shared with tk-tabs)',
    '--tk-tab-line': 'A line under the front tab (shared with tk-tabs)',
    '--tk-icon-stroke': 'Line weight of every icon (1.6)',
  },
  example: { title: 'Files', panel: 'files', active: true, icon: 'files' },
  css: `
.tk-tab-title { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tk-tab-icon { flex: none; width: 14px; height: 14px; }
.tk-tab .tk-tab-close { display: flex; flex: none; align-items: center; justify-content: center; width: 18px; height: 18px; padding: 0; border: 0; border-radius: min(5px, var(--tk-radius-control)); background: none; color: var(--tk-text-muted); cursor: pointer; }
.tk-tab .tk-tab-close:hover { background: var(--tk-border); color: var(--tk-text); }
.tk-tab .tk-tab-close svg { width: 10px; height: 10px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; }
`,
  create(props, ctx) {
    const binder = createBinder()
    let host: SkinHost | null = null
    const model = dockTabModel(props, modelContext(ctx, binder, { changed: () => host?.patch(), root: () => host?.el ?? null }))
    // Tinkr's skin, unless a theme, the user or this instance's `skin` prop picks another (src/kit/skin/registry.ts).
    host = hostSkin({ registry: skinRegistry, target: 'tk-dock-tab', vm: () => model.vm, binder, at: ctx.host, instance: typeof props.skin === 'string' ? props.skin : null, signal: ctx.signal, frame: ctx.frame })
    return {
      el: host.el,
      update(next, prev) {
        model.update(next, prev)
      },
    }
  },
}
