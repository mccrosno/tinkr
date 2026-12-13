// tk-chip's headless part: the toggle state of a pressable chip, what pressing, removing and
// Delete do, and the attributes of the pill and its buttons. It draws nothing;
// src/kit/skin/targets/chip.ts is Tinkr's skin for it. Contract `tk-chip@1`.

import { onIconsChange } from '../icons'
import { makeBundle, sameAttrs, type Bundle, type IconRef } from './bundle'
import type { ModelContext, ModelInstance } from './context'
import { iconRef } from './items'

export const CHIP_TONES = ['neutral', 'accent', 'ok', 'warn', 'danger']

export interface ChipVM {
  /**
   * The pill: data-tone, data-tk-state, data-interactive, data-removable, data-disabled, title
   * and the root part; keydown (Delete or Backspace on a removable chip removes it).
   */
  readonly root: Bundle
  readonly label: string
  readonly icon: IconRef | null
  readonly tone: 'neutral' | 'accent' | 'ok' | 'warn' | 'danger'
  /** True or false for a toggle; null for a chip that isn't one (not in the contract's shape: a template reads data-tk-state, or tells press from plain). */
  readonly pressed: boolean | null
  readonly disabled: boolean
  /** The label area when pressing it does something (a toggle, or `clickable`). Needs a <button>: aria-pressed on a toggle, disabled and the body part; click. */
  readonly press: null | { readonly button: Bundle }
  /** The label area when it does nothing: the body part. */
  readonly plain: null | { readonly body: Bundle }
  /** The remove button, when removable. Needs a <button>: aria-label, disabled and the remove part; click. */
  readonly remove: null | { readonly button: Bundle }
}

/** The bundle keys. */
export const CHIP_ROOT = 'root'
export const CHIP_PRESS = 'press'
export const CHIP_BODY = 'body'
export const CHIP_REMOVE = 'remove'

export function chipModel(initial: Record<string, unknown>, ctx: ModelContext): ModelInstance<ChipVM> {
  let props = initial
  let pressed: boolean | null = typeof props.pressed === 'boolean' ? props.pressed : null
  let vm: ChipVM

  const disabled = () => props.disabled === true
  const interactive = () => pressed !== null || props.clickable === true
  const text = () => String(props.label ?? '')

  function onPress() {
    if (disabled()) return
    if (pressed === null) {
      ctx.emit('click', null)
      return
    }
    pressed = !pressed
    refresh()
    ctx.emit('click', pressed)
  }

  function onRemove() {
    if (disabled()) return
    ctx.emit('remove', text())
  }

  // Delete or Backspace on a removable chip removes it, as in most tag fields.
  function onKey(e: Event) {
    const key = (e as KeyboardEvent).key
    if (props.removable !== true || disabled() || (key !== 'Delete' && key !== 'Backspace')) return
    e.preventDefault()
    ctx.emit('remove', text())
  }

  /** The old bundle when it would write the same attributes. */
  const keep = (old: Bundle | undefined, next: Bundle) => (old && sameAttrs(old, next) ? old : next)

  function build(prev: ChipVM | undefined): ChipVM {
    const off = disabled()
    const words = text()
    const removable = props.removable === true
    const asButton = interactive()
    const tone = CHIP_TONES.includes(String(props.tone)) ? (String(props.tone) as ChipVM['tone']) : 'neutral'
    const root = keep(prev?.root, makeBundle(CHIP_ROOT, {
      'data-tk-part': 'component.tk-chip.root',
      'data-tone': String(props.tone),
      'data-tk-state': pressed === true ? 'pressed' : 'idle',
      'data-interactive': asButton ? '' : null,
      'data-removable': removable ? '' : null,
      'data-disabled': off ? '' : null,
      title: props.title ? String(props.title) : null,
    }, { keydown: onKey }, { needs: 'any' }))
    let press: ChipVM['press'] = null
    let plain: ChipVM['plain'] = null
    if (asButton) {
      const button = keep(prev?.press?.button, makeBundle(CHIP_PRESS, {
        'data-tk-part': 'component.tk-chip.body',
        'aria-pressed': pressed === null ? null : String(pressed),
        disabled: off ? '' : null,
      }, { click: onPress }, { needs: 'button' }))
      press = prev?.press?.button === button ? prev.press : Object.freeze({ button })
    } else {
      const body = keep(prev?.plain?.body, makeBundle(CHIP_BODY, { 'data-tk-part': 'component.tk-chip.body' }, {}, { needs: 'any' }))
      plain = prev?.plain?.body === body ? prev.plain : Object.freeze({ body })
    }
    let remove: ChipVM['remove'] = null
    if (removable) {
      const button = keep(prev?.remove?.button, makeBundle(CHIP_REMOVE, {
        'data-tk-part': 'component.tk-chip.remove',
        'aria-label': words ? `Remove ${words}` : 'Remove',
        disabled: off ? '' : null,
      }, { click: onRemove }, { needs: 'button' }))
      remove = prev?.remove?.button === button ? prev.remove : Object.freeze({ button })
    }
    const icon = iconRef(props.icon)
    const next: ChipVM = Object.freeze({
      root,
      label: words,
      icon: prev?.icon && icon && prev.icon.d === icon.d && prev.icon.name === icon.name ? prev.icon : icon,
      tone,
      pressed,
      disabled: off,
      press,
      plain,
      remove,
    })
    return prev && prev.root === root && prev.label === words && prev.icon === next.icon && prev.tone === tone && prev.pressed === pressed && prev.disabled === off && prev.press === press && prev.plain === plain && prev.remove === remove ? prev : next
  }

  function refresh() {
    const next = build(vm)
    if (next === vm) return
    vm = next
    ctx.changed()
  }

  vm = build(undefined)

  // A plugin or theme redrawing a named icon changes what the chip's icon is.
  const stopIcons = onIconsChange(refresh)
  ctx.signal.addEventListener('abort', stopIcons, { once: true })

  return {
    get vm() {
      return vm
    },
    update(next, prev) {
      props = next
      // Only a new `pressed` moves the toggle, so other changes keep an un-echoed press.
      if (next.pressed !== prev.pressed) pressed = typeof next.pressed === 'boolean' ? next.pressed : null
      refresh()
    },
  }
}
