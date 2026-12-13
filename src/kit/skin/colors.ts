// Colour-only skins: a skin with colours (and a font or scheme) but no template or code. It
// draws Tinkr's own skin with the theme's variables changed inside it. Reply cards' skins
// (`skin:` lines) are these (docs/design/skins-3.1.0.md decision D6); a control or view can
// have one too.

/** The colours a skin can set, and the theme variable each one sets. */
export const SKIN_COLORS: Readonly<Record<string, string>> = {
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

export interface SkinColors {
  readonly colors?: Readonly<Record<string, string>>
  readonly font?: string
  readonly scheme?: 'light' | 'dark'
}

const COLOR = /^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(rgb|rgba|hsl|hsla|oklch|oklab)\([\d\s.,%/+-]*\)|[a-z]{3,24})$/i

/** Whether a skin is colour-only (it changes variables and draws Tinkr's own markup). */
export const isColorSkin = (def: SkinColors & { template?: unknown; mount?: unknown }) =>
  !def.template && !def.mount && (def.colors !== undefined || def.font !== undefined || def.scheme !== undefined)

/**
 * The declarations a colour-only skin sets, as [property, value] pairs. Throws on a colour,
 * font or scheme that isn't one, saying which.
 */
export function colorDeclarations({ colors = {}, font, scheme }: SkinColors): [string, string][] {
  const out: [string, string][] = []
  for (const [key, value] of Object.entries(colors)) {
    const variable = Object.hasOwn(SKIN_COLORS, key) ? SKIN_COLORS[key] : undefined
    if (!variable) throw new Error(`"${key}" isn't a color a skin sets: use ${Object.keys(SKIN_COLORS).join(', ')}`)
    if (typeof value !== 'string' || !COLOR.test(value)) throw new Error(`the skin's ${key} isn't a color: ${String(value)}`)
    out.push([variable, value])
  }
  // The second surface is also what code and popups sit on.
  if (colors.surface2) out.push(['--tk-code-bg', colors.surface2], ['--tk-popup', colors.surface2])
  if (font !== undefined) {
    if (typeof font !== 'string' || !/^[\w ,"'-]{1,120}$/.test(font) || (font.match(/["']/g)?.length ?? 0) % 2) throw new Error(`"${font}" isn't a list of font names`)
    out.push(['--tk-font', font], ['font-family', 'var(--tk-font)'])
  }
  if (scheme !== undefined) {
    if (scheme !== 'light' && scheme !== 'dark') throw new Error('a skin\'s scheme is "light" or "dark"')
    out.push(['color-scheme', scheme])
  }
  return out
}

/** The same declarations as one CSS rule for `selector`. */
export const colorRule = (selector: string, def: SkinColors) =>
  `${selector} { ${colorDeclarations(def).map(([p, v]) => `${p}: ${v};`).join(' ')} }`
