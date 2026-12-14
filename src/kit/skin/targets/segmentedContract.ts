// Contract `tk-segmented@1`: what a skin for the segmented control is given. The VM is built
// by src/kit/model/segmented.ts. A draft until the maintainer reviews it (step 2's exit criteria).

import { makeBundle, type IconRef } from '../../model/bundle'
import { CONTROL_LABELS } from '../../model/items'
import type { SegmentedOptionVM, SegmentedVM } from '../../model/segmented'
import type { Contract, ObjectShape } from '../contract'

const ITEM: ObjectShape = {
  kind: 'object',
  fields: {
    key: { kind: 'string' },
    button: { kind: 'bundle', needs: 'button' },
    label: { kind: 'string' },
    name: { kind: 'string' },
    title: { kind: 'string', nullable: true },
    icon: { kind: 'icon', nullable: true },
    baseIcon: { kind: 'icon', nullable: true },
    iconOnly: { kind: 'boolean' },
    showIcon: { kind: 'boolean' },
    showLabel: { kind: 'boolean' },
    tone: { kind: 'enum', values: ['accent', 'ok', 'warn', 'danger'], nullable: true },
    badge: { kind: 'string', nullable: true },
    selected: { kind: 'boolean' },
    disabled: { kind: 'boolean' },
  },
}

const LIST: IconRef = { d: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01', name: 'list' }
const GRID: IconRef = { d: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z', name: 'grid' }

/** A fixture VM, as the model would build it (handlers are inert). */
export function segmentedFixture(options: { value: string; label?: string; icon?: IconRef | null; disabled?: boolean }[], selected: string | null, labels: 'icons' | 'both' | 'text' = 'icons', size: 's' | 'm' = 'm'): SegmentedVM {
  const opts = options.map((o, i): SegmentedOptionVM => {
    const iconOnly = !o.label && !!o.icon
    const name = o.label || o.value
    const isSel = o.value === selected
    const stop = selected === null ? i === 0 : isSel
    return Object.freeze({
      key: o.value,
      label: o.label || name,
      name,
      title: iconOnly ? name : null,
      icon: o.icon ?? null,
      baseIcon: o.icon ?? null,
      iconOnly,
      showIcon: !!o.icon && labels !== 'text',
      showLabel: !iconOnly || labels !== 'icons',
      tone: null,
      badge: null,
      selected: isSel,
      disabled: !!o.disabled,
      button: makeBundle(`option:${o.value}`, {
        role: 'radio',
        title: iconOnly ? name : null,
        'data-value': o.value,
        'data-tk-part': 'component.tk-segmented.option',
        'aria-label': iconOnly ? name : null,
        'aria-checked': String(isSel),
        'data-tk-state': isSel ? 'selected' : 'idle',
        tabindex: stop ? '0' : '-1',
        disabled: o.disabled ? '' : null,
      }, {}, { needs: 'button' }),
    })
  })
  return Object.freeze({
    root: makeBundle('root', { role: 'radiogroup', 'data-tk-part': 'component.tk-segmented.root', 'aria-label': 'View', 'aria-disabled': 'false', 'data-size': size }, {}, { needs: 'any' }),
    size,
    iconPosition: 'start',
    labels,
    disabled: false,
    count: opts.length,
    selectedIndex: opts.findIndex((o) => o.selected),
    value: selected,
    options: Object.freeze(opts),
  })
}

const many = Array.from({ length: 12 }, (_, i) => ({ value: `o${i + 1}`, label: `Option ${i + 1}` }))

export const segmentedContract: Contract<SegmentedVM> = {
  target: 'tk-segmented',
  version: '1',
  vm: {
    kind: 'object',
    fields: {
      root: { kind: 'bundle', needs: 'any' },
      size: { kind: 'enum', values: ['s', 'm'] },
      iconPosition: { kind: 'enum', values: ['start', 'end'] },
      labels: { kind: 'enum', values: [...CONTROL_LABELS] },
      disabled: { kind: 'boolean' },
      count: { kind: 'number' },
      selectedIndex: { kind: 'number' },
      value: { kind: 'string', nullable: true },
      options: { kind: 'list', of: ITEM },
    },
  },
  example: segmentedFixture([{ value: 'list', icon: LIST }, { value: 'grid', icon: GRID }, { value: 'columns', label: 'Columns' }], 'list'),
  fixtures: [
    segmentedFixture([], null),
    segmentedFixture([{ value: 'one', label: 'One' }], 'one'),
    segmentedFixture(many, 'o3'),
    segmentedFixture([{ value: 'list', icon: LIST }, { value: 'grid', icon: GRID }], 'grid', 'both'),
    segmentedFixture([{ value: 'list', icon: LIST }, { value: 'grid', icon: GRID }], null, 'text', 's'),
    segmentedFixture([{ value: 'a', label: 'A rather long label for one option', disabled: true }, { value: 'b', label: 'B', disabled: true }], 'a'),
  ],
}
