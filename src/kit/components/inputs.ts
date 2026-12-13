// Tinkr's input components: a switch, a number stepper, a chip, a combobox and a tag input.
// The tag input is made of a combobox and chips (through `ctx.use`), so they come first.

import type { ComponentDefinition } from '../../plugins/api'
import { chip } from './chip'
import { combobox } from './combobox'
import { numberStepper } from './stepper'
import { switchControl } from './switch'
import { tagInput } from './tagInput'

export const INPUT_COMPONENTS: ComponentDefinition[] = [switchControl, numberStepper, chip, combobox, tagInput]
