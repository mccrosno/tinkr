// tk-chip: a small pill for a tag, a status word or a filter. Plain by default; a toggle
// button when `pressed` is true or false (aria-pressed); a plain button with `clickable`;
// and with `removable` an × button that fires `remove` (so does Delete or Backspace on it).
//
// The colours sit on the root, a <span>, and the buttons inside inherit them. Tinkr's base
// CSS gives every button `color: inherit` from a layer that comes after components', so a
// colour set on the button itself would lose; inheriting from the root never fights it.
// Class names start `tk-chip-` (plain `tk-chip` is Tinkr's global chip class).
//
// Split in two like tk-segmented (docs/design/skins-3.1.0.md §1): src/kit/model/chip.ts keeps the
// toggle state and what pressing, removing and Delete do, and Tinkr's own skin, which builds
// the elements, is in src/kit/skin/targets/chip.ts.

import type { ComponentDefinition } from '../../plugins/api'
import { ICON_PROP } from './displayShared'
import { createBinder } from '../model/bundle'
import { CHIP_TONES, chipModel } from '../model/chip'
import { modelContext } from '../model/context'
import { hostSkin, type SkinHost } from '../skin/host'
import { skinRegistry } from '../skin/registry'
import '../skin/targets'

export { CHIP_TONES }

export const chip: ComponentDefinition = {
  name: 'chip',
  version: '1.0.0',
  docs: 'A small pill for a tag, a status or a filter: plain, a toggle (pressed), clickable, or removable with an × button.',
  props: {
    label: { type: 'string', default: '', description: 'The text.' },
    icon: ICON_PROP,
    tone: { type: 'enum', values: CHIP_TONES, default: 'neutral', description: 'Its colour.' },
    pressed: { type: 'boolean', description: 'Leave out for a plain chip; true or false makes it a toggle button (aria-pressed) that flips when pressed.' },
    clickable: { type: 'boolean', default: false, description: 'A button that fires click without being a toggle.' },
    removable: { type: 'boolean', default: false, description: 'Show an × button that fires remove.' },
    disabled: { type: 'boolean', default: false },
    title: { type: 'string', description: 'A tooltip.' },
    skin: { type: 'string', description: 'A skin to draw this one control with ("orrery.ring"), whatever the theme and the user picked. An unknown name is ignored.' },
  },
  events: ['click', 'remove'],
  parts: {
    root: 'The pill (data-tone, data-tk-state="pressed" or "idle")',
    body: 'Its label area: a button when it is a toggle or clickable, otherwise a span',
    icon: 'The icon before the text',
    label: 'The text',
    remove: 'The × button',
  },
  tokens: {
    '--tk-chip-bg': 'Background of a neutral chip',
    '--tk-chip-text': 'Text colour of a neutral chip',
    '--tk-chip-radius': 'Corner radius',
    '--tk-icon-stroke': 'Line weight of every icon (1.6)',
  },
  example: { label: 'Release 2.7', tone: 'accent', icon: 'pencil', removable: true },
  css: `
.tk-chip-root { --tk-chip-tone: var(--tk-text-muted); display: inline-flex; align-items: center; max-width: 100%; min-width: 0; vertical-align: middle; border: 1px solid transparent; border-radius: var(--tk-chip-radius, var(--tk-radius-control)); background: var(--tk-chip-bg, var(--tk-surface-2)); color: var(--tk-chip-text, var(--tk-text-muted)); font-size: calc(12px * var(--tk-text-scale)); line-height: 1.5; white-space: nowrap; transition: background-color calc(0.1s * var(--tk-motion)), border-color calc(0.1s * var(--tk-motion)), color calc(0.1s * var(--tk-motion)); }
.tk-chip-root[data-tone='accent'] { --tk-chip-tone: var(--tk-accent); }
.tk-chip-root[data-tone='ok'] { --tk-chip-tone: var(--tk-ok); }
.tk-chip-root[data-tone='warn'] { --tk-chip-tone: var(--tk-warn); }
.tk-chip-root[data-tone='danger'] { --tk-chip-tone: var(--tk-danger); }
.tk-chip-root:not([data-tone='neutral']) { background: color-mix(in srgb, var(--tk-chip-tone) 15%, transparent); color: color-mix(in srgb, var(--tk-chip-tone) 75%, var(--tk-text)); }
.tk-chip-root[data-interactive]:not([data-disabled]):hover { color: var(--tk-text); }
.tk-chip-root[data-tk-state='pressed'] { border-color: color-mix(in srgb, var(--tk-chip-tone) 45%, var(--tk-border)); color: var(--tk-text); }
.tk-chip-root[data-tk-state='pressed']:not([data-tone='neutral']) { background: color-mix(in srgb, var(--tk-chip-tone) 26%, transparent); }
.tk-chip-body { display: inline-flex; align-items: center; min-width: 0; max-width: 100%; min-height: calc(var(--tk-control-height) - 10px); margin: 0; padding: 0 10px; border: 0; border-radius: inherit; background: none; color: inherit; font: inherit; line-height: inherit; text-align: start; }
.tk-chip-root[data-removable] .tk-chip-body { padding-right: 3px; }
span.tk-chip-body { cursor: inherit; }
.tk-chip-root[data-disabled] > span.tk-chip-body { opacity: 0.5; }
.tk-chip-icon { flex: none; width: 1.1em; height: 1.1em; margin-right: 5px; }
.tk-chip-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tk-chip-x { display: inline-flex; flex: none; align-self: stretch; align-items: center; justify-content: center; margin: 0; padding: 0 8px 0 4px; border: 0; border-radius: inherit; background: none; color: inherit; }
.tk-chip-x > svg { width: 0.75em; height: 0.75em; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; transition: color calc(0.1s * var(--tk-motion)); }
.tk-chip-x:hover:not(:disabled) > svg { color: var(--tk-danger); }
.tk-chip-body:focus-visible, .tk-chip-x:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px; }
`,
  create(props, ctx) {
    const binder = createBinder()
    let host: SkinHost | null = null
    const model = chipModel(props, modelContext(ctx, binder, { changed: () => host?.patch(), root: () => host?.el ?? null }))
    // Tinkr's skin, unless a theme, the user or this instance's `skin` prop picks another (src/kit/skin/registry.ts).
    host = hostSkin({ registry: skinRegistry, target: 'tk-chip', vm: () => model.vm, binder, at: ctx.host, instance: typeof props.skin === 'string' ? props.skin : null, signal: ctx.signal, frame: ctx.frame })
    return {
      el: host.el,
      update(next, prev) {
        model.update(next, prev)
      },
    }
  },
}
