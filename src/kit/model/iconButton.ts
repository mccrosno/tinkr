// tk-icon-button's headless part: a button named by `label` that shows an icon, with the
// toggle and popup state a toolbar button has. It draws nothing;
// src/kit/skin/targets/iconButton.ts is Tinkr's skin for it. Contract `tk-icon-button@1`.

import { onIconsChange } from '../icons'
import { makeBundle, sameAttrs, type Bundle, type IconRef } from './bundle'
import type { ModelContext, ModelInstance } from './context'
import { iconRef, type ControlLabels } from './items'

export const ICON_BUTTON_POPUPS = ['menu', 'dialog', 'listbox', 'tree', 'grid']

export interface IconButtonVM {
  /**
   * Needs a <button>: aria-label (the label), title (the tooltip), aria-pressed, aria-expanded and
   * aria-haspopup when given, disabled, data-tk-label with showLabel "always"; click.
   */
  readonly button: Bundle
  /** The button's name: its tooltip too, unless a title was given. */
  readonly label: string
  /** Null draws the label's first letter instead. */
  readonly icon: IconRef | null
  /** The icon's size in pixels. */
  readonly size: number
  /** True or false for a toggle; null when the button isn't one (not in the contract's shape: it is in the bundle's aria-pressed). */
  readonly pressed: boolean | null
  readonly disabled: boolean
  /** 'auto': "Controls show" puts the words beside or instead of the icon in headers and toolbars. 'always': anywhere. */
  readonly showLabel: 'auto' | 'always'
  /** The user's "Controls show" choice, for a skin that draws the words itself. */
  readonly labels: ControlLabels
}

/** The bundle key. */
export const ICON_BUTTON_KEY = 'button'

export function iconButtonModel(initial: Record<string, unknown>, ctx: ModelContext): ModelInstance<IconButtonVM> {
  let props = initial
  let vm: IconButtonVM

  function onClick() {
    if (props.disabled === true) return
    ctx.emit('click', null)
  }

  function build(prev: IconButtonVM | undefined): IconButtonVM {
    const label = String(props.label ?? '')
    const disabled = props.disabled === true
    const showLabel = props.showLabel === 'always' ? 'always' : 'auto'
    const pressed = typeof props.pressed === 'boolean' ? props.pressed : null
    const expanded = typeof props.expanded === 'boolean' ? props.expanded : null
    const popup = ICON_BUTTON_POPUPS.includes(String(props.haspopup)) ? String(props.haspopup) : null
    const button = makeBundle(ICON_BUTTON_KEY, {
      'aria-label': label,
      title: props.title ? String(props.title) : label,
      'aria-pressed': pressed === null ? null : String(pressed),
      'aria-expanded': expanded === null ? null : String(expanded),
      'aria-haspopup': popup,
      disabled: disabled ? '' : null,
      'data-tk-label': showLabel === 'always' ? '' : null,
    }, { click: onClick }, { needs: 'button' })
    const icon = iconRef(props.icon)
    const size = Number(props.size) > 0 ? Number(props.size) : 18
    const labels = ctx.labels()
    const keep = prev && sameAttrs(prev.button, button) ? prev.button : button
    const keepIcon = prev?.icon && icon && prev.icon.d === icon.d && prev.icon.name === icon.name ? prev.icon : icon
    if (prev && prev.button === keep && prev.label === label && prev.icon === keepIcon && prev.size === size && prev.pressed === pressed && prev.disabled === disabled && prev.showLabel === showLabel && prev.labels === labels) return prev
    return Object.freeze({ button: keep, label, icon: keepIcon, size, pressed, disabled, showLabel, labels })
  }

  function refresh() {
    const next = build(vm)
    if (next === vm) return
    vm = next
    ctx.changed()
  }

  vm = build(undefined)

  // A plugin or theme redrawing a named icon changes what the button draws.
  const stopIcons = onIconsChange(refresh)
  ctx.signal.addEventListener('abort', stopIcons, { once: true })

  return {
    get vm() {
      return vm
    },
    update(next) {
      props = next
      refresh()
    },
  }
}
