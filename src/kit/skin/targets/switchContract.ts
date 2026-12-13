// Contract `tk-switch@1`: what a skin for the on/off switch is given. The VM is built by
// src/kit/model/switch.ts. The label, when there is one, names the track and toggles it when
// clicked, so the root must hold both.

import { switchModel, type SwitchVM } from '../../model/switch'
import type { Contract, ObjectShape } from '../contract'
import { fixtureVM } from './fixtureContext'

const LABEL: ObjectShape = {
  kind: 'object',
  nullable: true,
  fields: {
    bundle: { kind: 'bundle', needs: 'any' },
    text: { kind: 'string' },
    hidden: { kind: 'boolean' },
    position: { kind: 'enum', values: ['after', 'before'] },
  },
}

/** A switch's view-model, as the model builds it. */
export function switchFixture(props: Record<string, unknown>): SwitchVM {
  return fixtureVM(switchModel, { checked: false, label: '', hideLabel: false, labelPosition: 'after', disabled: false, ...props })
}

export const switchContract: Contract<SwitchVM> = {
  target: 'tk-switch',
  version: '1',
  vm: {
    kind: 'object',
    fields: {
      root: { kind: 'bundle', needs: 'any' },
      track: { kind: 'bundle', needs: 'button' },
      checked: { kind: 'boolean' },
      disabled: { kind: 'boolean' },
      label: LABEL,
    },
  },
  example: switchFixture({ checked: true, label: 'Show hidden files' }),
  fixtures: [
    // Every fixture has a label: a switch with none has no name, and fails the check for one (the consumer's to give).
    switchFixture({ label: 'Off' }),
    switchFixture({ checked: true, label: 'On' }),
    switchFixture({ label: 'Autosave', labelPosition: 'before' }),
    switchFixture({ checked: true, label: 'Kept for screen readers only', hideLabel: true }),
    switchFixture({ label: 'Disabled', disabled: true }),
    switchFixture({ checked: true, label: 'Locked on', disabled: true }),
    switchFixture({ label: 'A rather long label that wraps onto more than one line when the switch sits in a narrow column of a panel' }),
  ],
}
