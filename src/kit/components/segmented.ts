// tk-segmented: one choice from a few, as a row of buttons. The reference component: it
// uses only the public contract (`ComponentDefinition`), so a plugin could have written it.
//
// It is split in two (docs/design/skins-3.1.0.md §1): the headless part in
// src/kit/model/segmented.ts keeps the choice, the keys and what each option shows, and
// hands over a view-model with a bundle (attributes and handlers) for every element that
// does something. Tinkr's own skin, which builds the elements, places the bundles and draws
// icons, is in src/kit/skin/targets/segmented.ts; a theme can draw it another way (a skin,
// src/kit/skin/). How to read it as a pattern:
//  - bundles run through one delegated listener per event type on the root, never one per option;
//  - state is in attributes (aria-checked, data-tk-state), so CSS and themes follow it;
//  - the buttons are rebuilt only when what they show changed, otherwise patched;
//  - the radiogroup keyboard model (one tab stop, arrows move and select) is the model's.

import type { ComponentDefinition } from '../../plugins/api'
// Only for the optional icon: the same icon names, path data and line drawing as a panel's icon.
import { toneRules } from './displayShared'
import { createBinder } from '../model/bundle'
import { modelContext } from '../model/context'
import { isIconOnly as itemIsIconOnly, readItems, type Item } from '../model/items'
import { OPTION_TONES, SEGMENTED_ITEMS, segmentedModel } from '../model/segmented'
import { hostSkin, type SkinHost } from '../skin/host'
import { skinRegistry } from '../skin/registry'
import '../skin/targets'

export { OPTION_TONES }

interface Option {
  value: string
  label: string
  /** The icon's path data: what `icon` (a name or path data) stood for when the options were read. */
  icon?: string
  /** What the icon becomes while the option is chosen (a filled one, say). */
  iconActive?: string
  tone?: string
  title?: string
  disabled?: boolean
}

/** An icon with no label: only the icon is drawn, and the option's name comes from `title` (or the value). */
export const isIconOnly = (o: Pick<Option, 'icon' | 'label'>) => itemIsIconOnly(o)

/** What an option is called in its tooltip and to screen readers: `title`, else the label, else (icon-only) the value. */
export const optionName = (o: Option) => o.title ?? (isIconOnly(o) ? o.value : undefined)

function toOption(item: Item): Option {
  if (item.plain) return { value: item.id, label: item.label }
  const option: Option = { value: item.id, label: item.label, title: item.title, disabled: item.disabled }
  if (item.icon !== undefined) option.icon = item.icon
  if (item.iconActive !== undefined) option.iconActive = item.iconActive
  if (item.tone !== undefined) option.tone = item.tone
  return option
}

/** Strings or { value, label?, icon?, iconActive?, tone?, title?, disabled? } objects → options. Bad entries are dropped. */
export function normalizeOptions(raw: unknown): Option[] {
  return readItems(raw, SEGMENTED_ITEMS).map(toOption)
}

export const segmented: ComponentDefinition = {
  name: 'segmented',
  version: '1.0.0',
  docs: 'One choice from a few options, as a row of buttons.',
  props: {
    options: { type: 'array', required: true, description: 'Strings, or { value, label?, icon?, iconActive?, tone?, title?, disabled? }. `icon` is an icon\'s name ("list"; Tinkr and plugins offer a set, and a plugin or theme can redraw a name) or SVG path data on a 24x24 grid ("M4 6h16M4 12h16"), drawn before the label (after it with `iconPosition`). `iconActive` is what the icon becomes while the option is chosen, and `tone` (accent, ok, warn or danger) tints an unchosen option. With an icon and no label the button shows only the icon, and `title` is its tooltip and its name for screen readers (the value when there is no title), so give one. Anything that isn\'t a known name or path data is ignored. The user\'s "controls show" setting (icons, icons and labels, or text) decides whether an icon-only option also shows its name.' },
    value: { type: 'string', description: 'The chosen option\'s value.' },
    size: { type: 'enum', values: ['s', 'm'], default: 'm', description: 'Button size.' },
    iconPosition: { type: 'enum', values: ['start', 'end'], default: 'start', description: 'Whether icons come before or after the name.' },
    disabled: { type: 'boolean', default: false },
    label: { type: 'string', description: 'What the control is for, read by screen readers.' },
    skin: { type: 'string', description: 'A skin to draw this one control with ("orrery.ring"), whatever the theme and the user picked. An unknown name is ignored.' },
  },
  events: ['change'],
  vmodel: { prop: 'value', event: 'change' },
  parts: { root: 'The control', option: 'One button (data-tk-state="selected" on the chosen one; data-icon="only" or "with" when it has an icon; data-tone)', icon: 'A button\'s icon', label: 'A button\'s name (hidden for an icon-only button unless the user asks for names)' },
  tokens: { '--tk-icon-stroke': 'Line weight of every icon (1.6)', '--tk-seg-gap': 'Space between buttons', '--tk-seg-bg': 'Background of the track', '--tk-seg-selected-bg': 'Background of the chosen button', '--tk-seg-selected-text': 'Text of the chosen button', '--tk-seg-icon-size': 'Size of a button\'s icon (16px, 14px in size s)' },
  // Icon-only buttons: `title` is each one's tooltip and name. Text labels (or both) work the same way.
  example: {
    options: [
      { value: 'list', title: 'List', icon: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01' },
      { value: 'grid', title: 'Grid', icon: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z' },
      { value: 'columns', title: 'Columns', icon: 'M4 5h16v14H4zM12 5v14', tone: 'warn' },
    ],
    value: 'list',
    label: 'View',
  },
  css: `
.tk-seg { display: inline-flex; flex-wrap: wrap; max-width: 100%; gap: var(--tk-seg-gap, 2px); padding: 2px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: var(--tk-seg-bg, var(--tk-surface-2)); vertical-align: middle; }
.tk-seg-opt { flex: 0 1 auto; min-width: 0; min-height: calc(var(--tk-control-height) - 10px); padding: 0 11px; overflow: hidden; border: 0; border-radius: max(0px, calc(var(--tk-radius-control) - 2px)); background: transparent; color: var(--tk-text-muted); font: inherit; font-size: calc(12px * var(--tk-text-scale)); text-overflow: ellipsis; white-space: nowrap; cursor: pointer; transition: background-color calc(0.1s * var(--tk-motion)), color calc(0.1s * var(--tk-motion)); }
.tk-seg[data-size='s'] .tk-seg-opt { min-height: 20px; padding: 0 8px; font-size: calc(11px * var(--tk-text-scale)); }
.tk-seg-opt[data-icon] { display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
.tk-seg-opt[data-icon='only'] { min-width: calc(var(--tk-control-height) - 10px); padding: 0 8px; }
.tk-seg[data-size='s'] .tk-seg-opt[data-icon='only'] { min-width: 20px; padding: 0 6px; }
.tk-seg-icon { flex: none; width: var(--tk-seg-icon-size, 16px); height: var(--tk-seg-icon-size, 16px); }
.tk-seg[data-size='s'] .tk-seg-icon { width: var(--tk-seg-icon-size, 14px); height: var(--tk-seg-icon-size, 14px); }
.tk-seg-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tk-seg-opt[data-icon='only'] .tk-seg-label { display: none; }
.tk-seg[data-icon-position='end'] .tk-seg-icon { order: 1; }
[data-tk-controls='both'] .tk-seg-opt[data-icon='only'], [data-tk-controls='text'] .tk-seg-opt[data-icon='only'] { padding: 0 11px; }
[data-tk-controls='both'] .tk-seg[data-size='s'] .tk-seg-opt[data-icon='only'], [data-tk-controls='text'] .tk-seg[data-size='s'] .tk-seg-opt[data-icon='only'] { padding: 0 8px; }
[data-tk-controls='both'] .tk-seg-opt[data-icon='only'] .tk-seg-label, [data-tk-controls='text'] .tk-seg-opt[data-icon='only'] .tk-seg-label { display: inline; }
[data-tk-controls='text'] .tk-seg-icon { display: none; }
${toneRules('tk-seg-opt', OPTION_TONES)}
.tk-seg-opt[data-tone]:not([aria-checked='true']) { color: var(--tkc-tone); }
.tk-seg-opt:hover:not(:disabled):not([aria-checked='true']) { color: var(--tk-text); background: color-mix(in srgb, var(--tk-text) 8%, transparent); }
.tk-seg-opt[aria-checked='true'] { background: var(--tk-seg-selected-bg, var(--tk-accent)); color: var(--tk-seg-selected-text, var(--tk-on-accent)); }
.tk-seg-opt:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px; }
.tk-seg-opt:disabled, .tk-seg[aria-disabled='true'] .tk-seg-opt { opacity: 0.5; cursor: default; }
`,
  create(props, ctx) {
    const binder = createBinder()
    let host: SkinHost | null = null
    const model = segmentedModel(props, modelContext(ctx, binder, { changed: () => host?.patch(), root: () => host?.el ?? null }))
    // Tinkr's skin, unless a theme, the user or this instance's `skin` prop picks another (src/kit/skin/registry.ts).
    host = hostSkin({ registry: skinRegistry, target: 'tk-segmented', vm: () => model.vm, binder, at: ctx.host, instance: typeof props.skin === 'string' ? props.skin : null, signal: ctx.signal, frame: ctx.frame })
    return {
      el: host.el,
      update(next, prev) {
        model.update(next, prev)
      },
    }
  },
}
