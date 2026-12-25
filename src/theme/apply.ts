// Turning a theme into the page's look: which base color set
// (dark/light), the token overrides, see-through panels over a background picture or the
// desktop, blur behind them, and the theme's extra CSS. (How see-through each thing is
// comes from transparency.ts.)
//
// `themeVars` is the pure part (unit-tested): a theme in, CSS variables out.
// `applyTheme` puts them on <html> and removes the previous theme's.

import { DEFAULT_GAP, readGap } from '../layout/gap'
import { readNav } from '../layout/nav'
import { PLUGIN_STYLE } from '../ui/styleSheets'
import { MAX_TRANSLUCENCY, resolveTransparency, type Backdrop, type Transparency } from './transparency'

export { MAX_TRANSLUCENCY }

/** A theme as the app uses it: a plugin's ThemeDefinition with its picture resolved to a URL. */
export interface ResolvedTheme {
  id: string
  /** The plugin it came from ("themes" for the built-in ones). */
  plugin: string
  name: string
  /** For a theme with styles: the look's own name, and on the theme every look (theme/styles.ts). */
  styleName?: string
  styles?: ResolvedTheme[]
  /** null = follow the OS (the "System" theme). */
  kind: 'dark' | 'light' | null
  tokens: Record<string, string>
  /** Icons by name the theme redraws while it's on (kit/icons.ts). */
  icons?: Record<string, string>
  /** The hosts it loads files from ("remote"), shown in Appearance. */
  remote?: string[]
  /** Which skin draws each target while it's on: target → skin id (its own are registered as "<theme id>.<target>"). */
  skins?: Record<string, string>
  background: { url: string; size: 'cover' | 'contain' | 'tile'; position: string; opacity: number } | null
  /** A picture in place of Tinkr's mark (icon.ts), as a URL. */
  icon?: string | null
  /** With two sides, the icon the theme has outside them (`icon` is the side that's on). */
  baseIcon?: string | null
  /** The icon is pixel art: keep it sharp. */
  iconPixelated?: boolean
  translucency: number
  /** The desktop behind the window, if the theme asks for it. */
  backdrop?: Backdrop | null
  /** How see-through the window's color is over the desktop. */
  windowTranslucency?: number
  /** Panels with an amount of their own, by id. */
  panelTranslucency?: Record<string, number>
  blur: number
  css: string
  /** A "system" theme's differences when the computer is light or dark. */
  light?: ThemeVariant
  dark?: ThemeVariant
  /** Which of them is on, for a theme whose `kind` is null. */
  shade?: 'dark' | 'light'
}

export interface ThemeVariant {
  tokens: Record<string, string>
  background: ResolvedTheme['background']
  icon?: string | null
}

/** Panels and bars that turn see-through over a background (menus use --tk-popup and stay opaque). */
export const SEE_THROUGH_TOKENS = ['--tk-bg', '--tk-surface', '--tk-surface-2', '--tk-code-bg'] as const

/** "accent" -> "--tk-accent"; "--tk-accent" stays. */
export const tokenName = (name: string) => (name.startsWith('--') ? name : `--tk-${name.replace(/^tk-/, '')}`)

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo))

/** The theme as it is when the computer is light or dark: that side's tokens and picture on top. */
export function forScheme(theme: ResolvedTheme, light: boolean): ResolvedTheme {
  if (theme.kind) return theme
  const shade = light ? 'light' : 'dark'
  const variant = theme[shade]
  if (!theme.light && !theme.dark) return theme
  // Both with full names, so "accent" and "--tk-accent" are one token.
  const named = (tokens: Record<string, string>) => Object.fromEntries(Object.entries(tokens).map(([k, v]) => [tokenName(k), v]))
  return {
    ...theme,
    shade,
    tokens: { ...named(theme.tokens), ...named(variant?.tokens ?? {}) },
    background: variant?.background ?? theme.background,
    icon: variant?.icon ?? theme.icon,
    baseIcon: theme.icon,
  }
}

/** Tokens that are plain numbers, and the range each is kept in. */
export const NUMBER_TOKENS = { '--tk-text-scale': [0.85, 1.3], '--tk-motion': [0, 2] } as const

export interface ThemeVars {
  /** data-tk-scheme on <html>; null = follow the OS. */
  scheme: 'dark' | 'light' | null
  /** CSS variables to set on <html>. */
  vars: Record<string, string>
  /** Blur in px for see-through panels, 0 = none. */
  blur: number
  /** Something shows through somewhere. */
  seeThrough: boolean
  /** Colors for the panels that differ from the rest, by panel id. */
  panels: Record<string, Record<string, string>>
}

/**
 * The CSS variables for a theme. `base(name)` gives a token's value in the theme's base
 * color set (read from the page in the app), used when a see-through token isn't
 * overridden. `reduceEffects` turns blur off. `see` is how see-through things are;
 * by default, what the theme says without a backdrop.
 */
export function themeVars(
  theme: ResolvedTheme,
  base: (name: string) => string,
  reduceEffects: boolean,
  see: Transparency = resolveTransparency(theme, { panel: {} }, []),
): ThemeVars {
  const vars: Record<string, string> = {}
  for (const [name, value] of Object.entries(theme.tokens)) {
    // A value that could end the declaration (`;`, `{`) isn't a value; skip it.
    if (/[;{}]/.test(value)) continue
    vars[tokenName(name)] = value.trim()
  }
  // The gap is used as a number too: make it plain pixels, or leave the default.
  const gap = vars['--tk-gap'] === undefined ? null : readGap(vars['--tk-gap'])
  if (gap === null) delete vars['--tk-gap']
  else vars['--tk-gap'] = `${gap}px`
  // These are multiplied by in the CSS: keep them numbers, in range, or leave the default.
  for (const [name, [lo, hi]] of Object.entries(NUMBER_TOKENS)) {
    if (vars[name] === undefined) continue
    if (/^(\d+\.?\d*|\.\d+)$/.test(vars[name])) vars[name] = String(clamp(Number(vars[name]), lo, hi))
    else delete vars[name]
  }
  // The opaque colors follow the theme's own bg/surface unless it sets them itself:
  // the window around the panel cards (darker than bg, so the cards stand out), and
  // menus/popups.
  const darken = (theme.kind ?? theme.shade) === 'light' ? 93 : 65
  if (vars['--tk-bg']) vars['--tk-window'] ??= `color-mix(in srgb, ${vars['--tk-bg']} ${darken}%, black)`
  if (vars['--tk-surface']) vars['--tk-popup'] ??= vars['--tk-surface']

  const mix = (color: string, through: number) => (through > 0 ? `color-mix(in srgb, ${color} ${Math.round((1 - through) * 100)}%, transparent)` : color)
  // The solid colors, before any are replaced by see-through ones.
  const solid = SEE_THROUGH_TOKENS.map((name) => [name, vars[name] ?? base(name)] as const)
  const colors = (through: number) => Object.fromEntries(solid.map(([name, color]) => [name, mix(color, through)]))
  if (see.panels > 0) {
    // The logo's tile stays opaque (mark.ts).
    vars['--tk-solid-bg'] = solid[0][1]
    Object.assign(vars, colors(see.panels))
  }
  const panels = Object.fromEntries(
    Object.entries(see.panel)
      .filter(([, through]) => through !== see.panels)
      .map(([id, through]) => [id, colors(through)]),
  )
  // With the desktop behind: the window's color becomes a see-through wash over it, so
  // the blur takes the theme's color. A picture is the wash instead (BackgroundLayer.vue).
  if (see.backdrop) vars['--tk-window'] = theme.background ? 'transparent' : mix(vars['--tk-window'] ?? base('--tk-window'), see.frame)
  const panelsShowThrough = see.panels > 0 || Object.values(see.panel).some((through) => through > 0)
  // This blur softens the theme's picture; the desktop is blurred by the system.
  const blur = theme.background && panelsShowThrough && !reduceEffects ? clamp(theme.blur, 0, 60) : 0
  if (blur) vars['--tk-blur'] = `${blur}px`
  return { scheme: theme.kind, vars, blur, seeThrough: !!see.backdrop || panelsShowThrough, panels }
}

let applied: string[] = []

/** Apply a theme to the page (the previous one's variables are removed first). */
export function applyTheme(theme: ResolvedTheme, reduceEffects: boolean, see: Transparency, root: HTMLElement = document.documentElement) {
  for (const name of applied) root.style.removeProperty(name)
  applied = []
  if (theme.kind) root.dataset.tkScheme = theme.kind
  else delete root.dataset.tkScheme
  // Base values are read after the scheme is set and the old overrides are gone.
  const computed = getComputedStyle(root)
  const { vars, blur, seeThrough, panels } = themeVars(theme, (name) => computed.getPropertyValue(name).trim(), reduceEffects, see)
  for (const [name, value] of Object.entries(vars)) {
    root.style.setProperty(name, value)
    applied.push(name)
  }
  root.classList.toggle('tk-glass', blur > 0)
  root.classList.toggle('tk-has-background', !!theme.background)
  root.classList.toggle('tk-see-through', seeThrough)
  root.classList.toggle('tk-desktop', !!see.backdrop)

  let style = document.getElementById('tk-theme-css') as HTMLStyleElement | null
  if (theme.css) {
    if (!style) {
      style = document.createElement('style')
      style.id = 'tk-theme-css'
      // Before plugins' stylesheets (ui/styleSheets.ts), which are meant to win.
      const plugins = document.head.querySelector(`style[${PLUGIN_STYLE}]`)
      if (plugins) document.head.insertBefore(style, plugins)
      else document.head.append(style)
    }
    style.textContent = theme.css
  } else style?.remove()
  // Read last: the theme's CSS may set it too.
  return { panels, gap: readGap(computed.getPropertyValue('--tk-gap')) ?? DEFAULT_GAP, nav: readNav(computed.getPropertyValue('--tk-nav')) }
}

/** The "System" theme: Tinkr's own colors, light or dark as the OS says. */
export const SYSTEM_THEME: ResolvedTheme = {
  id: 'system',
  plugin: 'themes',
  name: 'System',
  kind: null,
  tokens: {},
  background: null,
  translucency: 0,
  blur: 0,
  css: '',
}
