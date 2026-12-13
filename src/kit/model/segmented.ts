// tk-segmented's headless part: which option is chosen, the radiogroup keyboard model, and
// what every option shows. It draws nothing; src/kit/components/segmented.ts is its default
// skin. Contract `tk-segmented@1` (a draft until the prototype, docs/design/skins-3.1.0.md §1.3).

import { onIconsChange } from '../icons'
import { makeBundle, sameAttrs, type Bundle } from './bundle'
import type { ModelContext, ModelInstance } from './context'
import { itemView, readItems, sameItems, sameView, type ControlLabels, type Item, type ItemVM, type ReadOptions } from './items'

/** The tones an option can take (its icon and name are tinted until it is chosen). */
export const OPTION_TONES = ['accent', 'ok', 'warn', 'danger']

export const SEGMENTED_ITEMS: ReadOptions = { idKey: 'value', tones: OPTION_TONES }

export interface SegmentedOptionVM extends ItemVM {
  /**
   * Needs a <button>: role=radio, aria-checked, the roving tabindex, title, aria-label when
   * icon-only, data-tk-state, data-icon, data-tone, data-value, disabled and the option part; click.
   */
  readonly button: Bundle
}

export interface SegmentedVM {
  /** role=radiogroup, aria-label, aria-disabled, data-size, data-icon-position and the root part; keydown. */
  readonly root: Bundle
  readonly size: 's' | 'm'
  readonly iconPosition: 'start' | 'end'
  readonly labels: ControlLabels
  readonly disabled: boolean
  readonly count: number
  /** -1 when nothing is chosen. */
  readonly selectedIndex: number
  /** The chosen value, whether or not an option has it. */
  readonly value: string | null
  readonly options: readonly SegmentedOptionVM[]
}

/** The bundle key of an option's button. */
export const optionKey = (value: string) => `option:${value}`

const ARROWS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }

/** Every field a skin reads, the same: the old view can be kept (unchanged parts keep their identity). */
const sameOption = (a: SegmentedOptionVM, b: SegmentedOptionVM) => sameView(a, b) && sameAttrs(a.button, b.button)

export function segmentedModel(initial: Record<string, unknown>, ctx: ModelContext): ModelInstance<SegmentedVM> {
  let props = initial
  let items: Item[] = readItems(props.options, SEGMENTED_ITEMS)
  let value = props.value as string | undefined
  let vm: SegmentedVM

  const controlDisabled = () => props.disabled === true
  const usable = (id: string) => {
    const item = items.find((i) => i.id === id)
    return !!item && !item.disabled && !controlDisabled()
  }

  function choose(next: string) {
    if (next === value) return
    value = next
    refresh()
    ctx.emit('change', next)
  }

  function onKey(e: Event) {
    const key = (e as KeyboardEvent).key
    const enabled = items.filter((i) => !i.disabled)
    if (!enabled.length) return
    let next: Item | undefined
    if (key in ARROWS) {
      const focused = ctx.focused()
      const at = enabled.findIndex((i) => optionKey(i.id) === focused)
      next = enabled[(at + ARROWS[key]! + enabled.length) % enabled.length]
    } else if (key === 'Home') next = enabled[0]
    else if (key === 'End') next = enabled[enabled.length - 1]
    if (!next) return
    e.preventDefault()
    choose(next.id)
    ctx.focus(optionKey(next.id))
  }

  function build(prev: SegmentedVM | undefined): SegmentedVM {
    const labels = ctx.labels()
    const disabled = controlDisabled()
    // One tab stop: the chosen option, or the first enabled one when nothing is chosen.
    const stop = items.find((i) => i.id === value && !i.disabled) ?? items.find((i) => !i.disabled)
    const old = new Map(prev?.options.map((o) => [o.key, o]))
    const options = items.map((item): SegmentedOptionVM => {
      const view = itemView(item, { selected: item.id === value, labels })
      const id = item.id
      // The tooltip is the title, or the value for an icon-only option; text buttons need none.
      const tooltip = item.title ?? (view.iconOnly ? id : null)
      const button = makeBundle(optionKey(id), {
        role: 'radio',
        title: tooltip,
        'data-value': id,
        'data-tk-part': 'component.tk-segmented.option',
        'data-icon': view.baseIcon ? (view.iconOnly ? 'only' : 'with') : null,
        // The drawing is hidden from screen readers: an icon-only button is named by aria-label (its title), one with words by them.
        'aria-label': view.iconOnly ? view.name : null,
        'data-tone': view.baseIcon && view.tone !== null ? view.tone : null,
        'aria-checked': String(view.selected),
        'data-tk-state': view.selected ? 'selected' : 'idle',
        tabindex: stop === item ? '0' : '-1',
        disabled: item.disabled || disabled ? '' : null,
      }, { click: () => usable(id) && choose(id) }, { needs: 'button' })
      const next: SegmentedOptionVM = Object.freeze({ ...view, disabled: view.disabled || disabled, button })
      const was = old.get(id)
      return was && sameOption(was, next) ? was : next
    })
    const root = makeBundle('root', {
      role: 'radiogroup',
      'data-tk-part': 'component.tk-segmented.root',
      'data-size': String(props.size),
      'data-icon-position': String(props.iconPosition),
      'aria-label': props.label ? String(props.label) : null,
      'aria-disabled': String(disabled),
    }, { keydown: onKey }, { needs: 'any' })
    const selectedIndex = items.findIndex((i) => i.id === value)
    return Object.freeze({
      root: prev && sameAttrs(prev.root, root) ? prev.root : root,
      size: props.size === 's' ? 's' : 'm',
      iconPosition: props.iconPosition === 'end' ? 'end' : 'start',
      labels,
      disabled,
      count: options.length,
      selectedIndex,
      value: value ?? null,
      options: prev && prev.options.length === options.length && options.every((o, i) => o === prev.options[i]) ? prev.options : Object.freeze(options),
    } satisfies SegmentedVM)
  }

  function refresh() {
    vm = build(vm)
    ctx.changed()
  }

  vm = build(undefined)

  // A plugin or theme redrawing a named icon changes what the options mean, so read them again.
  const stopIcons = onIconsChange(() => {
    items = readItems(props.options, SEGMENTED_ITEMS)
    refresh()
  })
  ctx.signal.addEventListener('abort', stopIcons, { once: true })

  return {
    get vm() {
      return vm
    },
    update(next) {
      props = next
      value = next.value as string | undefined
      const fresh = readItems(next.options, SEGMENTED_ITEMS)
      if (!sameItems(fresh, items)) items = fresh
      refresh()
    },
  }
}
