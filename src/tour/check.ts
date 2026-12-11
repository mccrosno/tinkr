// Checking what a plugin hands `api.ui.showTour`, so a mistake fails where it is made
// rather than as a blank card. The same pictures are allowed as in `ui.showImage`: ones
// that can't send anything anywhere when they load.

import type { TourStep } from '../plugins/api'
import { parseTarget } from '../ui/targets'

export const MAX_STEPS = 20
const MAX_TITLE = 80
const MAX_TEXT = 600
const MAX_LABEL = 40
const PICTURE = /^(data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,|blob:)/i

/** Wraps a plugin's function so its errors (thrown or rejected) are logged under the plugin. */
export type Guard = (what: string, fn: () => unknown) => () => void

/** The steps as Tinkr keeps them (copies, with the plugin's functions guarded). Throws for anything else. */
export function checkTourSteps(steps: unknown, guard: Guard): TourStep[] {
  if (!Array.isArray(steps) || !steps.length) throw new Error('showTour needs { steps: [{ title, text }] }')
  if (steps.length > MAX_STEPS) throw new Error(`a tour has at most ${MAX_STEPS} steps`)
  return steps.map((given: Partial<TourStep> | null | undefined, i) => {
    const wrong = (why: string) => new Error(`tour step ${i + 1}: ${why}`)
    const words = (value: unknown, name: string, max: number) => {
      if (typeof value !== 'string' || !value.trim()) throw wrong(`"${name}" is needed`)
      if (value.length > max) throw wrong(`"${name}" is at most ${max} characters`)
      return value
    }
    const step: TourStep = { title: words(given?.title, 'title', MAX_TITLE), text: words(given?.text, 'text', MAX_TEXT) }
    const { target, image, before, action } = given!
    if (target !== undefined) {
      parseTarget(target) // throws for an unknown part name
      step.target = target
    }
    if (image !== undefined) {
      if (typeof image !== 'string' || !PICTURE.test(image)) throw wrong('"image" is a data:image/...;base64, or blob: URL')
      step.image = image
    }
    if (before !== undefined) {
      if (typeof before !== 'function') throw wrong('"before" is a function')
      step.before = guard("a tour step's before", before)
    }
    if (action !== undefined) {
      if (typeof action?.run !== 'function') throw wrong('"action" is { label, run }')
      step.action = { label: words(action.label, 'action.label', MAX_LABEL), run: guard("a tour step's action", action.run) }
    }
    return step
  })
}
