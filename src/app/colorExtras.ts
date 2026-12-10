// Checking what a plugin adds to the color picker (`api.ui.registerColorSwatches` and
// `registerColorMode`), before any of it is drawn.

import type { ColorModeDefinition, ColorSwatches, SwatchColor } from '../plugins/api'
import { parseHex } from './color'

const MAX_COLORS = 48

const text = (value: unknown, what: string) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${what} is a text, and can't be empty`)
  return value.trim()
}

export function checkSwatches(colors: SwatchColor[]): { color: string; name: string }[] {
  if (!Array.isArray(colors) || colors.length > MAX_COLORS) throw new Error(`"colors" is a list of at most ${MAX_COLORS}`)
  return colors.map((entry) => {
    const given = typeof entry === 'string' ? entry : entry?.color
    const color = typeof given === 'string' ? parseHex(given) : null
    if (!color) throw new Error(`not a color like "#3366cc": ${String(given)}`)
    return { color, name: typeof entry === 'string' ? color : text(entry.name, "a color's name") }
  })
}

export function checkSwatchGroup(group: ColorSwatches) {
  text(group?.id, "a swatch group's id")
  return { title: text(group.title, "a swatch group's title"), colors: checkSwatches(group.colors) }
}

export function checkMode(mode: ColorModeDefinition) {
  text(mode?.id, "a color mode's id")
  text(mode.title, "a color mode's title")
  if (typeof mode.mount !== 'function') throw new Error('a color mode needs a mount function')
}
