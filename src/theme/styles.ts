// A theme's styles: several looks under one card in Appearance. A style lists only what
// differs from its theme. Each look has an id of its own, "<theme id>:<style id>", so it
// can be chosen wherever a theme can; the first style keeps the theme's plain id, so a
// choice made before the theme had styles still finds it. Pure, tested in
// test/themeStyles.test.ts.

import type { ThemeDefinition, ThemeStyle } from '../plugins/api'
import { tokenName, type ResolvedTheme } from './apply'

export const MAX_STYLES = 12

export const lookId = (theme: string, style: string, index: number) => (index ? `${theme}:${style}` : theme)
/** The theme a look belongs to. */
export const familyOf = (id: string) => id.split(':')[0]!

/** The styles that can be used. Theme files are written by hand: a bad one is left out and said. */
export function readStyles(styles: unknown, problem: (message: string) => void): ThemeStyle[] {
  if (styles === undefined) return []
  if (!Array.isArray(styles)) return problem('"styles" must be a list'), []
  const kept: ThemeStyle[] = []
  for (const [i, s] of (styles as unknown[]).entries()) {
    const style = s as ThemeStyle | null
    if (!style || typeof style !== 'object' || typeof style.id !== 'string' || !/^[\w-]+$/.test(style.id)) problem(`style ${i + 1} needs an "id" of letters, numbers, - or _`)
    else if (kept.some((k) => k.id === style.id)) problem(`two styles have the id "${style.id}"`)
    else if (kept.length === MAX_STYLES) return problem(`only the first ${MAX_STYLES} styles are used`), kept
    else kept.push(style)
  }
  return kept
}

// By full name, so a style's "--tk-accent" replaces its theme's "accent".
const tokens = (a: Record<string, string> = {}, b: Record<string, string> = {}) =>
  Object.fromEntries([...Object.entries(a), ...Object.entries(b)].map(([k, v]) => [tokenName(k), v]))

type Side = NonNullable<ThemeDefinition['light']>
function side(a: Side | undefined, b: Side | undefined): Side | undefined {
  if (!a || !b) return b ?? a
  return { ...a, ...b, tokens: tokens(a.tokens, b.tokens), ...(a.background || b.background ? { background: { ...a.background, ...b.background } as Side['background'] } : {}) }
}

/**
 * The theme as one of its styles has it. Tokens, icons, the background and the light and
 * dark sides are laid over the theme's; CSS is added after it; anything else replaces.
 * Skins and the hosts it may load from are the theme's alone.
 */
export function styleDefinition(def: ThemeDefinition, style: ThemeStyle): ThemeDefinition {
  const { id: _id, name: _name, ...own } = style
  const merged: ThemeDefinition = { ...def, ...own, id: def.id, name: def.name, styles: undefined, skins: def.skins, remote: def.remote }
  merged.tokens = tokens(def.tokens, style.tokens)
  if (def.icons || style.icons) merged.icons = { ...def.icons, ...style.icons }
  if (def.background || style.background) merged.background = { ...def.background, ...style.background } as ThemeDefinition['background']
  merged.light = side(def.light, style.light)
  merged.dark = side(def.dark, style.dark)
  if (def.css || style.css) merged.css = [def.css, style.css].filter(Boolean).join('\n')
  return merged
}

/** Every look there is to choose: each style of a theme that has them, else the theme. */
export const allLooks = (themes: readonly ResolvedTheme[]) => themes.flatMap((t) => t.styles ?? [t])

/** The look with this id; one whose style has gone is its theme's first. */
export function findLook(themes: readonly ResolvedTheme[], id: string): ResolvedTheme | undefined {
  const looks = allLooks(themes)
  return looks.find((t) => t.id === id) ?? looks.find((t) => t.id === familyOf(id))
}

/** "Theme", or "Theme: Style" where the theme has styles. */
export const lookName = (t: ResolvedTheme) => (t.styleName ? `${t.name}: ${t.styleName}` : t.name)
