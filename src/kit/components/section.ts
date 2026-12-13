// tk-section: a titled block of a panel, optionally collapsible. The consumer's content goes
// in the `body` slot and its buttons in `actions`, at the right of the title.
//
// Collapsing hides the body with the `hidden` attribute: nothing is measured or animated
// in height, and what the consumer put in the body stays in the page (its state, scroll
// positions and listeners survive). Opening may fade the body in, which costs nothing when
// `--tk-motion` is 0.
//
// Split in two like tk-segmented (docs/design/skins-3.1.0.md §1): src/kit/model/section.ts keeps
// whether it is open and what the heading shows, and Tinkr's own skin, which builds the
// elements, is in src/kit/skin/targets/section.ts. The two slots are ports: elements this
// file makes once, which whatever skin draws the section places.

import type { ComponentDefinition } from '../../plugins/api'
import { ICON_PROP } from './displayShared'
import { createBinder } from '../model/bundle'
import { modelContext } from '../model/context'
import { countText, sectionModel } from '../model/section'
import { hostSkin, type SkinHost } from '../skin/host'
import { skinRegistry } from '../skin/registry'
import '../skin/targets'

export { countText }

export const section: ComponentDefinition = {
  name: 'section',
  version: '1.0.0',
  docs: 'A titled block with an optional count, subtitle and buttons, that can collapse. Put your content in `slot("body")` and buttons in `slot("actions")`; collapsing hides the body without removing it.',
  props: {
    title: { type: 'string', description: 'The heading.' },
    subtitle: { type: 'string', description: 'A line under the heading.' },
    icon: ICON_PROP,
    count: { type: 'any', description: 'A number or short text in a badge beside the heading.' },
    collapsible: { type: 'boolean', default: false, description: 'The heading becomes a button that shows and hides the body.' },
    open: { type: 'boolean', default: true, description: 'Whether a collapsible section is open. Changing it doesn\'t fire toggle.' },
    density: { type: 'enum', values: ['normal', 'compact'], default: 'normal', description: 'Compact uses smaller text and spacing.' },
    level: { type: 'number', default: 3, min: 1, max: 6, description: 'The heading level screen readers announce (1 to 6).' },
    skin: { type: 'string', description: 'A skin to draw this one control with ("orrery.ring"), whatever the theme and the user picked. An unknown name is ignored.' },
  },
  events: ['toggle'],
  parts: {
    root: 'The section (data-open, data-collapsible, data-density)',
    head: 'The row with the heading and the actions',
    heading: 'The heading: title and count, inside the toggle when collapsible',
    toggle: 'The button that opens and closes a collapsible section (aria-expanded)',
    icon: 'The icon before the title',
    title: 'The title text',
    count: 'The count badge',
    subtitle: 'The line under the title',
    actions: 'Where the actions slot\'s buttons go',
    body: 'The content (hidden while closed)',
  },
  tokens: {
    '--tk-section-gap': 'Space between the head and the body',
    '--tk-section-title-size': 'Size of the title text',
    '--tk-section-count-bg': 'Background of the count badge',
    '--tk-icon-stroke': 'Line weight of every icon (1.6)',
  },
  example: { title: 'Recent runs', icon: 'files', subtitle: 'The last 24 hours', count: 4, collapsible: true, open: true },
  // The toggle button takes its font and colour from the heading: Tinkr's base CSS gives
  // buttons `font: inherit; color: inherit` in a layer above this one. Child combinators
  // keep a section's rules off sections nested in its body.
  css: `
.tk-section { display: flex; flex-direction: column; gap: var(--tk-section-gap, 4px); min-width: 0; }
.tk-section-head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-width: 0; padding-top: 6px; }
.tk-section[data-bare] > .tk-section-head:has(> .tk-section-actions:empty) { display: none; }
.tk-section-main { display: flex; flex: 1 1 10em; flex-direction: column; gap: 1px; min-width: 0; }
.tk-section-heading { display: flex; align-items: center; gap: 6px; min-width: 0; margin: 0; color: var(--tk-text); font-size: var(--tk-section-title-size, calc(13px * var(--tk-text-scale))); font-weight: 600; line-height: 1.35; }
.tk-section-heading[hidden] { display: none; }
.tk-section-toggle { display: flex; align-items: center; gap: 6px; min-width: 0; max-width: calc(100% + 4px); margin: 0 0 0 -4px; padding: 2px 6px 2px 4px; border: 0; border-radius: var(--tk-radius-sm); background: transparent; text-align: start; transition: background-color calc(0.1s * var(--tk-motion)); }
.tk-section-toggle:hover { background: color-mix(in srgb, var(--tk-text) 7%, transparent); }
.tk-section-toggle:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); }
.tk-section-chevron { flex: none; width: 10px; height: 10px; fill: none; stroke: var(--tk-text-muted); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; transition: transform calc(0.12s * var(--tk-motion)); }
.tk-section-toggle[aria-expanded='true'] > .tk-section-chevron { transform: rotate(90deg); }
.tk-section-icon { flex: none; width: 1.15em; height: 1.15em; color: var(--tk-text-muted); }
.tk-section-title { min-width: 0; overflow-wrap: anywhere; }
.tk-section-count { flex: none; padding: 0 6px; border-radius: min(999px, var(--tk-radius-control)); background: var(--tk-section-count-bg, color-mix(in srgb, var(--tk-text) 10%, transparent)); color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); font-weight: 600; font-variant-numeric: tabular-nums; line-height: 16px; }
.tk-section-count[hidden], .tk-section-subtitle[hidden] { display: none; }
.tk-section-subtitle { min-width: 0; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); line-height: 1.35; overflow-wrap: anywhere; }
.tk-section[data-collapsible='true'] > .tk-section-head > .tk-section-main > .tk-section-subtitle { padding-left: 16px; }
.tk-section-actions { display: flex; flex: 0 1 auto; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; margin-left: auto; }
.tk-section-actions:empty { display: none; }
.tk-section-body { min-width: 0; padding-bottom: 8px; }
.tk-section-body[hidden] { display: none; }
.tk-section[data-faded] > .tk-section-body:not([hidden]) { animation: tk-section-fade calc(0.14s * var(--tk-motion)) ease-out; }
@keyframes tk-section-fade { from { opacity: 0; } }
.tk-section[data-density='compact'] { gap: var(--tk-section-gap, 2px); }
.tk-section[data-density='compact'] > .tk-section-head { padding-top: 3px; gap: 2px 6px; }
.tk-section[data-density='compact'] > .tk-section-head > .tk-section-main > .tk-section-heading { font-size: var(--tk-section-title-size, calc(12px * var(--tk-text-scale))); }
.tk-section[data-density='compact'] > .tk-section-head > .tk-section-main > .tk-section-subtitle { font-size: calc(11px * var(--tk-text-scale)); }
.tk-section[data-density='compact'] > .tk-section-body { padding-bottom: 4px; }
`,
  create(props, ctx) {
    // The consumer's places, made once and kept for the life of the section, whatever skin draws it.
    const body = ctx.h('div')
    const actions = ctx.h('div')
    const binder = createBinder()
    let host: SkinHost | null = null
    const model = sectionModel(props, modelContext(ctx, binder, { changed: () => host?.patch(), root: () => host?.el ?? null }))
    // Tinkr's skin, unless a theme, the user or this instance's `skin` prop picks another (src/kit/skin/registry.ts).
    host = hostSkin({ registry: skinRegistry, target: 'tk-section', vm: () => model.vm, binder, at: ctx.host, ports: { body, actions }, instance: typeof props.skin === 'string' ? props.skin : null, signal: ctx.signal, frame: ctx.frame })
    return {
      el: host.el,
      slots: { body, actions },
      update(next, prev) {
        model.update(next, prev)
      },
    }
  },
}
