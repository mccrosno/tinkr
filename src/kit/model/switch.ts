// tk-switch's headless part: whether it is on, what a click does, and the attributes the
// button and its label need to work together. It draws nothing; src/kit/skin/targets/switch.ts
// is Tinkr's skin for it. Contract `tk-switch@1`.

import { makeBundle, sameAttrs, type Bundle } from './bundle'
import type { ModelContext, ModelInstance } from './context'

export interface SwitchLabelVM {
  /** The label's words, which are also the switch's name. Needs the id and the label part. */
  readonly bundle: Bundle
  readonly text: string
  /** Kept for screen readers only: visually hidden, still in the page. */
  readonly hidden: boolean
  readonly position: 'after' | 'before'
}

export interface SwitchVM {
  /**
   * The switch and its label together: a click anywhere in it toggles (as a <label> would), and
   * data-tk-state, data-disabled, data-label-hidden and the root part. It must hold the track and the label.
   */
  readonly root: Bundle
  /** Needs a <button>: role=switch, aria-checked, aria-labelledby with a label, disabled and the track part. */
  readonly track: Bundle
  readonly checked: boolean
  readonly disabled: boolean
  /** Null without a label. */
  readonly label: SwitchLabelVM | null
}

/** The bundle keys. */
export const SWITCH_ROOT = 'root'
export const SWITCH_TRACK = 'track'
export const SWITCH_LABEL = 'label'

// Ids for aria-labelledby, unique in the page.
let seq = 0

export function switchModel(initial: Record<string, unknown>, ctx: ModelContext): ModelInstance<SwitchVM> {
  let props = initial
  let on = props.checked === true
  const labelId = `tk-switch-label-${++seq}`
  let vm: SwitchVM

  /** The click on the switch, or on its label, which moves focus to the switch as a <label> does. */
  function onClick(e: Event) {
    // A disabled button fires no click, but its label would: hence the check.
    if (props.disabled === true) return
    on = !on
    refresh()
    if (ctx.keyOf(e.target) !== SWITCH_TRACK) ctx.focus(SWITCH_TRACK)
    ctx.emit('change', on)
  }

  function build(prev: SwitchVM | undefined): SwitchVM {
    const disabled = props.disabled === true
    const text = typeof props.label === 'string' ? props.label : ''
    const hidden = text !== '' && props.hideLabel === true
    const root = makeBundle(SWITCH_ROOT, {
      'data-tk-part': 'component.tk-switch.root',
      'data-tk-state': on ? 'on' : 'off',
      'data-disabled': disabled ? '' : null,
      'data-label-hidden': hidden ? '' : null,
    }, { click: onClick }, { needs: 'any' })
    const track = makeBundle(SWITCH_TRACK, {
      role: 'switch',
      'data-tk-part': 'component.tk-switch.track',
      'aria-checked': String(on),
      'aria-labelledby': text ? labelId : null,
      disabled: disabled ? '' : null,
    }, {}, { needs: 'button' })
    let label: SwitchLabelVM | null = null
    if (text) {
      const bundle = makeBundle(SWITCH_LABEL, { id: labelId, 'data-tk-part': 'component.tk-switch.label' }, {}, { needs: 'any' })
      label = Object.freeze({
        bundle: prev?.label && sameAttrs(prev.label.bundle, bundle) ? prev.label.bundle : bundle,
        text,
        hidden,
        position: props.labelPosition === 'before' ? 'before' : 'after',
      } satisfies SwitchLabelVM)
      const was = prev?.label
      if (was && was.bundle === label.bundle && was.text === label.text && was.hidden === label.hidden && was.position === label.position) label = was
    }
    const next = Object.freeze({
      root: prev && sameAttrs(prev.root, root) ? prev.root : root,
      track: prev && sameAttrs(prev.track, track) ? prev.track : track,
      checked: on,
      disabled,
      label,
    } satisfies SwitchVM)
    return prev && prev.root === next.root && prev.track === next.track && prev.checked === next.checked && prev.disabled === next.disabled && prev.label === next.label ? prev : next
  }

  function refresh() {
    const next = build(vm)
    if (next === vm) return
    vm = next
    ctx.changed()
  }

  vm = build(undefined)

  return {
    get vm() {
      return vm
    },
    update(next, prev) {
      props = next
      // Only a new `checked` moves the switch: another prop changing (the label, say)
      // must not undo a toggle the consumer hasn't echoed back yet.
      if (next.checked !== prev.checked) on = next.checked === true
      refresh()
    },
  }
}
