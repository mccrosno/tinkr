// What `skin:` can name: the built-in skins (their colors are in blocks.css) and ones plugins
// add with `api.chat.registerSkin`. A skin is the theme's colors changed for one card, with
// CSS of its own if wanted, which is held to the card like any `css:` section.

import type { SkinDefinition } from '../../plugins/api'
import { blockNames, redrawBlock } from './registry'

export const BUILT_IN_SKINS = ['grimoire', 'neon', 'paper', 'terminal']

const added = new Map<string, { plugin: string; def: SkinDefinition }>()

export const skinNames = () => [...BUILT_IN_SKINS, ...added.keys()]

export const skinCss = (name: string) => added.get(name)?.def.css ?? ''

/** The theme variable each color of a skin sets. */
const VARIABLES: Record<string, string> = {
  surface: '--tk-surface',
  surface2: '--tk-surface-2',
  border: '--tk-border',
  text: '--tk-text',
  muted: '--tk-text-muted',
  accent: '--tk-accent',
  ok: '--tk-ok',
  warn: '--tk-warn',
  danger: '--tk-danger',
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`chart${i + 1}`, `--tk-chart-${i + 1}`])),
}

const COLOR = /^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(rgb|rgba|hsl|hsla|oklch|oklab)\([\d\s.,%/+-]*\)|[a-z]{3,24})$/i

/** The rule that gives a card (and its hover card) a skin's colors. Throws on a value that isn't one. */
export function skinRule({ name, colors = {}, font, scheme }: SkinDefinition): string {
  const lines = Object.entries(colors).map(([key, value]) => {
    const variable = Object.hasOwn(VARIABLES, key) ? VARIABLES[key] : undefined
    if (!variable) throw new Error(`"${key}" isn't a color a skin sets: use ${Object.keys(VARIABLES).join(', ')}`)
    if (typeof value !== 'string' || !COLOR.test(value)) throw new Error(`the skin's ${key} isn't a color: ${String(value)}`)
    return `${variable}: ${value};`
  })
  // The second surface is also what code and popups sit on.
  if (colors.surface2) lines.push(`--tk-code-bg: ${colors.surface2};`, `--tk-popup: ${colors.surface2};`)
  if (font !== undefined) {
    if (!/^[\w ,"'-]{1,120}$/.test(font) || (font.match(/["']/g)?.length ?? 0) % 2) throw new Error(`"${font}" isn't a list of font names`)
    lines.push(`--tk-font: ${font};`, 'font-family: var(--tk-font);')
  }
  if (scheme !== undefined) {
    if (scheme !== 'light' && scheme !== 'dark') throw new Error('a skin\'s scheme is "light" or "dark"')
    lines.push(`color-scheme: ${scheme};`)
  }
  return `[data-tk-skin="${name}"] { ${lines.join(' ')} }`
}

export function registerSkin(plugin: string, def: SkinDefinition) {
  if (!/^[a-z][a-z0-9-]{1,29}$/.test(def.name)) throw new Error(`"${def.name}" can't name a skin: use lowercase letters, digits and "-"`)
  if (BUILT_IN_SKINS.includes(def.name) || added.has(def.name)) throw new Error(`there is already a "${def.name}" skin`)
  if (def.css !== undefined && typeof def.css !== 'string') throw new Error("a skin's css is text")
  const rule = skinRule(def)
  const style = typeof document === 'undefined' ? null : document.createElement('style')
  if (style) {
    style.textContent = rule
    document.head.append(style)
  }
  added.set(def.name, { plugin, def })
  const redraw = () => blockNames().forEach(redrawBlock)
  redraw()
  return {
    dispose() {
      if (added.get(def.name)?.def !== def) return
      added.delete(def.name)
      style?.remove()
      redraw()
    },
  }
}
