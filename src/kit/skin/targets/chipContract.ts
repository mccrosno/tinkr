// Contract `tk-chip@1`: what a skin for the chip is given. The VM is built by
// src/kit/model/chip.ts. The label area is `press` (a button) when pressing it does something,
// and `plain` (anything) when it doesn't; `remove` is there only on a removable chip.

import { chipModel, type ChipVM } from '../../model/chip'
import type { IconRef } from '../../model/bundle'
import type { Contract } from '../contract'
import { fixtureVM } from './fixtureContext'

const PENCIL: IconRef = { d: 'M4 20l4-1 11-11-3-3L5 16zM14 6l3 3', name: 'pencil' }

/** A chip's view-model, as the model builds it. */
export function chipFixture(props: Record<string, unknown>): ChipVM {
  return fixtureVM(chipModel, { label: '', tone: 'neutral', clickable: false, removable: false, disabled: false, ...props })
}

export const chipContract: Contract<ChipVM> = {
  target: 'tk-chip',
  version: '1',
  vm: {
    kind: 'object',
    fields: {
      root: { kind: 'bundle', needs: 'any' },
      label: { kind: 'string' },
      icon: { kind: 'icon', nullable: true },
      tone: { kind: 'enum', values: ['neutral', 'accent', 'ok', 'warn', 'danger'] },
      disabled: { kind: 'boolean' },
      press: { kind: 'object', nullable: true, fields: { button: { kind: 'bundle', needs: 'button' } } },
      plain: { kind: 'object', nullable: true, fields: { body: { kind: 'bundle', needs: 'any' } } },
      remove: { kind: 'object', nullable: true, fields: { button: { kind: 'bundle', needs: 'button' } } },
    },
  },
  example: chipFixture({ label: 'Release 2.7', tone: 'accent', icon: PENCIL.d, removable: true }),
  fixtures: [
    chipFixture({ label: 'plain' }),
    chipFixture({ label: '' }),
    chipFixture({ label: 'Errors', pressed: false, tone: 'danger' }),
    chipFixture({ label: 'Errors', pressed: true, tone: 'danger', title: 'Show errors' }),
    chipFixture({ label: 'Open', clickable: true, icon: PENCIL.d }),
    chipFixture({ label: 'alpha', removable: true }),
    chipFixture({ label: 'alpha', pressed: true, removable: true, disabled: true }),
    chipFixture({ label: 'A chip with a label so long that it has to be cut short somewhere', tone: 'warn', removable: true }),
  ],
}
