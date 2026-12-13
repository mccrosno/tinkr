// Contract `tk-icon-button@1`: what a skin for a button that shows an icon is given. The VM is
// built by src/kit/model/iconButton.ts. The button is named by its label, which every such
// button must have; "Controls show" decides whether the words sit beside or replace the icon.

import { CONTROL_LABELS } from '../../model/items'
import { iconButtonModel, type IconButtonVM } from '../../model/iconButton'
import type { Contract } from '../contract'
import { fixtureVM } from './fixtureContext'

const PLUS = 'M12 5v14M5 12h14'
const CHEVRON = 'M6 9l6 6 6-6'

/** An icon button's view-model, as the model builds it. */
export function iconButtonFixture(props: Record<string, unknown>, labels: 'icons' | 'both' | 'text' = 'icons'): IconButtonVM {
  return fixtureVM(iconButtonModel, { icon: PLUS, label: 'New chat', size: 18, showLabel: 'auto', disabled: false, ...props }, labels)
}

export const iconButtonContract: Contract<IconButtonVM> = {
  target: 'tk-icon-button',
  version: '1',
  vm: {
    kind: 'object',
    fields: {
      button: { kind: 'bundle', needs: 'button' },
      label: { kind: 'string' },
      icon: { kind: 'icon', nullable: true },
      size: { kind: 'number' },
      disabled: { kind: 'boolean' },
      showLabel: { kind: 'enum', values: ['auto', 'always'] },
      labels: { kind: 'enum', values: [...CONTROL_LABELS] },
    },
  },
  example: iconButtonFixture({ label: 'New chat', title: 'Start a new chat' }),
  fixtures: [
    iconButtonFixture({}),
    iconButtonFixture({ pressed: true, label: 'Pin' }),
    iconButtonFixture({ pressed: false, label: 'Pin' }),
    iconButtonFixture({ icon: CHEVRON, label: 'All panels', haspopup: 'dialog', expanded: true }),
    iconButtonFixture({ disabled: true }),
    iconButtonFixture({ icon: null, label: 'No icon' }),
    iconButtonFixture({ label: 'Always shows its words', showLabel: 'always' }, 'both'),
    iconButtonFixture({ label: 'A label long enough that it would crowd a header if the words were shown', size: 14 }, 'text'),
  ],
}
