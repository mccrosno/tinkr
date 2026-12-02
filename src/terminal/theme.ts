// xterm.js colors from Tinkr's CSS variables (src/styles/tokens.css). xterm.js needs
// actual color values rather than `var(...)` or `color-mix(...)` (which a see-through
// theme uses), so each one is resolved to rgba(); call it again when the theme or the
// color scheme changes.

import type { ITheme } from '@xterm/xterm'
import { cssColor, cssVar } from '../theme/color'

const ANSI = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'] as const

/** Build an xterm.js theme. `read` looks up a variable (injectable for tests). */
export function terminalTheme(read: (name: string) => string = (name) => cssColor(name)): ITheme {
  const theme: ITheme = {
    background: read('--tk-bg'),
    foreground: read('--tk-text'),
    cursor: read('--tk-accent'),
    cursorAccent: read('--tk-bg'),
    selectionBackground: read('--tk-selection'),
    // xterm.js draws its own scrollbar, so the ::-webkit-scrollbar rules don't reach it.
    scrollbarSliderBackground: read('--tk-scrollbar-thumb'),
    scrollbarSliderHoverBackground: read('--tk-scrollbar-thumb-hover'),
    scrollbarSliderActiveBackground: read('--tk-scrollbar-thumb-hover'),
  }
  // "red" -> theme.red from --tk-term-red, theme.brightRed from --tk-term-bright-red.
  // The casts are needed because TypeScript can't check keys built from strings.
  for (const name of ANSI) {
    const bright = `bright${name[0].toUpperCase()}${name.slice(1)}` as keyof ITheme
    ;(theme as Record<string, string>)[name] = read(`--tk-term-${name}`)
    ;(theme as Record<string, string>)[bright] = read(`--tk-term-bright-${name}`)
  }
  return theme
}

/**
 * The colors for a terminal in `el` (its panel may have its own see-through amount).
 * When see-through, the terminal paints no background: its card already does.
 */
export function terminalColors(el: HTMLElement | undefined): ITheme {
  const theme = terminalTheme((name) => cssColor(name, el))
  if (document.documentElement.classList.contains('tk-see-through')) theme.background = 'rgba(0, 0, 0, 0)'
  return theme
}

/** The terminal font: the same monospace stack as the editor. */
export const terminalFont = () => cssVar('--tk-font-mono')
