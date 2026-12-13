// tk-switch: an on/off toggle. It is its own `<button role="switch">`, never a checkbox:
// Tinkr styles checkboxes globally, and a plugin that restyled one for a toggle had to fight
// that with `!important`. A button also gives Space and Enter for free (they click it).
//
// Split in two like tk-segmented (docs/design/skins-3.1.0.md §1): src/kit/model/switch.ts keeps
// whether it is on and what a click does, and Tinkr's own skin, which builds the elements, is
// in src/kit/skin/targets/switch.ts. The label, when there is one, sits beside the button
// inside the root and names it through aria-labelledby. One click listener on the root toggles
// for the button and the label alike, as a <label> would.

import type { ComponentDefinition } from '../../plugins/api'
import { createBinder } from '../model/bundle'
import { modelContext } from '../model/context'
import { switchModel } from '../model/switch'
import { hostSkin, type SkinHost } from '../skin/host'
import { skinRegistry } from '../skin/registry'
import '../skin/targets'

export const switchControl: ComponentDefinition = {
  name: 'switch',
  version: '1.0.0',
  docs: 'An on/off toggle with an optional label beside it; clicking the label toggles it too.',
  props: {
    checked: { type: 'boolean', default: false, description: 'On (true) or off.' },
    label: { type: 'string', description: 'Text beside the switch, which is also its name for screen readers.' },
    hideLabel: { type: 'boolean', default: false, description: 'Keep the label for screen readers only.' },
    labelPosition: { type: 'enum', values: ['after', 'before'], default: 'after', description: 'Which side of the switch the label is on.' },
    disabled: { type: 'boolean', default: false },
    skin: { type: 'string', description: 'A skin to draw this one control with ("orrery.ring"), whatever the theme and the user picked. An unknown name is ignored.' },
  },
  events: ['change'],
  vmodel: { prop: 'checked', event: 'change' },
  parts: {
    root: 'The switch and its label (data-tk-state="on" or "off")',
    track: 'The switch itself, a button with role="switch"',
    thumb: 'The knob that moves',
    label: 'The text beside it',
  },
  tokens: {
    '--tk-switch-on': 'Track colour when on',
    '--tk-switch-off': 'Track colour when off',
    '--tk-switch-thumb': 'Knob colour when off',
    '--tk-switch-thumb-on': 'Knob colour when on',
    '--tk-switch-gap': 'Space between the switch and its label',
  },
  example: { checked: true, label: 'Show hidden files' },
  // Sizes follow `.tk-switch` in base.css, so it looks like Tinkr's own switches.
  css: `
.tk-switch-root { display: inline-flex; align-items: center; gap: var(--tk-switch-gap, 8px); max-width: 100%; min-width: 0; vertical-align: middle; color: var(--tk-text); font-size: calc(13px * var(--tk-text-scale)); cursor: pointer; user-select: none; -webkit-user-select: none; }
.tk-switch-root[data-disabled] { cursor: default; }
.tk-switch-root[data-disabled] .tk-switch-label { opacity: 0.5; }
.tk-switch-track { position: relative; flex: none; width: 34px; height: 20px; margin: 0; padding: 0; border: 1px solid var(--tk-border); border-radius: min(999px, var(--tk-radius-control)); background: var(--tk-switch-off, var(--tk-surface-2)); cursor: inherit; transition: background-color calc(0.12s * var(--tk-motion)), border-color calc(0.12s * var(--tk-motion)); }
.tk-switch-track[aria-checked='false']:hover:not(:disabled) { border-color: var(--tk-text-muted); }
.tk-switch-track[aria-checked='true'] { border-color: var(--tk-switch-on, var(--tk-accent)); background: var(--tk-switch-on, var(--tk-accent)); }
.tk-switch-track:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 2px; }
.tk-switch-track:disabled { opacity: 0.5; }
.tk-switch-thumb { position: absolute; top: 3px; left: 3px; width: 12px; height: 12px; border-radius: min(50%, var(--tk-radius-control)); background: var(--tk-switch-thumb, var(--tk-text-muted)); pointer-events: none; transition: translate calc(0.12s * var(--tk-motion)), background-color calc(0.12s * var(--tk-motion)); }
.tk-switch-track[aria-checked='true'] .tk-switch-thumb { translate: 14px 0; background: var(--tk-switch-thumb-on, var(--tk-on-accent)); }
.tk-switch-label { min-width: 0; overflow-wrap: break-word; }
.tk-switch-root[data-label-hidden] .tk-switch-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`,
  create(props, ctx) {
    const binder = createBinder()
    let host: SkinHost | null = null
    const model = switchModel(props, modelContext(ctx, binder, { changed: () => host?.patch(), root: () => host?.el ?? null }))
    // Tinkr's skin, unless a theme, the user or this instance's `skin` prop picks another (src/kit/skin/registry.ts).
    host = hostSkin({ registry: skinRegistry, target: 'tk-switch', vm: () => model.vm, binder, at: ctx.host, instance: typeof props.skin === 'string' ? props.skin : null, signal: ctx.signal, frame: ctx.frame })
    return {
      el: host.el,
      update(next, prev) {
        model.update(next, prev)
      },
    }
  },
}
