// tk-icon-button: a button that shows an icon and is named by its `label`. The kit's version
// of Tinkr's own IconButton.vue, so a skin can redraw every toolbar button; a plugin can use it
// too. Its look is base.css's `.tk-icon-button` rules, which the default skin's element carries.
//
// Split in two like tk-segmented (docs/design/skins-3.1.0.md §1): src/kit/model/iconButton.ts
// keeps the attributes and the click, and Tinkr's own skin, which builds the elements, is in
// src/kit/skin/targets/iconButton.ts.

import type { ComponentDefinition } from '../../plugins/api'
import { ICON_PROP } from './displayShared'
import { createBinder } from '../model/bundle'
import { modelContext } from '../model/context'
import { ICON_BUTTON_POPUPS, iconButtonModel } from '../model/iconButton'
import { hostSkin, type SkinHost } from '../skin/host'
import { skinRegistry } from '../skin/registry'
import '../skin/targets'

export const iconButton: ComponentDefinition = {
  name: 'icon-button',
  version: '1.0.0',
  docs: 'A button that shows an icon, named by its label: the name for screen readers, the tooltip, and the words the "controls show" setting puts beside or instead of the icon.',
  props: {
    icon: ICON_PROP,
    label: { type: 'string', required: true, description: 'What the button does, in a few words: its name, and its tooltip unless `title` is given.' },
    title: { type: 'string', description: 'A longer tooltip, when the label alone says too little.' },
    pressed: { type: 'boolean', description: 'A toggle\'s state (aria-pressed). Leave out for a button that is not a toggle.' },
    expanded: { type: 'boolean', description: 'Whether the menu or list the button opens is open (aria-expanded).' },
    haspopup: { type: 'enum', values: ICON_BUTTON_POPUPS, description: 'What the button opens (aria-haspopup).' },
    disabled: { type: 'boolean', default: false },
    size: { type: 'number', default: 18, min: 8, max: 64, description: 'The icon\'s size in pixels.' },
    showLabel: { type: 'enum', values: ['auto', 'always'], default: 'auto', description: 'auto: "controls show" puts the label beside or instead of the icon in panel headers and toolbars. always: anywhere.' },
    skin: { type: 'string', description: 'A skin to draw this one control with ("orrery.ring"), whatever the theme and the user picked. An unknown name is ignored.' },
  },
  events: ['click'],
  parts: {
    root: 'The button (aria-pressed, aria-expanded; data-tk-label with showLabel always)',
    icon: 'The icon',
    label: 'The words, in a skin that draws them itself (Tinkr\'s shows them with CSS from the label)',
  },
  tokens: { '--tk-icon-stroke': 'Line weight of every icon (1.6)' },
  example: { icon: 'plus', label: 'New chat', title: 'Start a new chat' },
  create(props, ctx) {
    const binder = createBinder()
    let host: SkinHost | null = null
    const model = iconButtonModel(props, modelContext(ctx, binder, { changed: () => host?.patch(), root: () => host?.el ?? null }))
    // Tinkr's skin, unless a theme, the user or this instance's `skin` prop picks another (src/kit/skin/registry.ts).
    host = hostSkin({ registry: skinRegistry, target: 'tk-icon-button', vm: () => model.vm, binder, at: ctx.host, instance: typeof props.skin === 'string' ? props.skin : null, signal: ctx.signal, frame: ctx.frame })
    return {
      el: host.el,
      update(next, prev) {
        model.update(next, prev)
      },
    }
  },
}
