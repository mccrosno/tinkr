// How see-through everything is: what a theme asks for, with the user's own choices on
// top. "See-through" is a fraction from 0 (solid) to MAX_TRANSLUCENCY, and there has to
// be something behind to see: the desktop (a "backdrop") or a theme's picture.

/** How the desktop shows through the window. */
export type Backdrop = 'clear' | 'blur' | 'acrylic' | 'mica'
export const BACKDROPS: Backdrop[] = ['clear', 'blur', 'acrylic', 'mica']

export const MAX_TRANSLUCENCY = 0.9
/** Used when the user turns see-through on and the theme says nothing about how much. */
export const DEFAULT_SEE_THROUGH = 0.5

/** What a theme says about it. */
export interface ThemeTransparency {
  background: unknown
  translucency: number
  backdrop?: Backdrop | null
  windowTranslucency?: number
  panelTranslucency?: Record<string, number>
}

/** What the user chose (settings.json); anything missing follows the theme. */
export interface TransparencyChoices {
  backdrop?: Backdrop | 'off'
  /** Every panel. */
  panels?: number
  /** The window's color (or picture) behind the panels and bars. */
  frame?: number
  /** Single panels, by id. */
  panel: Record<string, number>
}

/** What's in effect. */
export interface Transparency {
  backdrop: Backdrop | null
  panels: number
  frame: number
  /** Panels that have their own value, by id. */
  panel: Record<string, number>
}

export const isBackdrop = (v: unknown): v is Backdrop => BACKDROPS.includes(v as Backdrop)

/** `v` kept in range, or undefined if it isn't a number. */
export const amount = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(MAX_TRANSLUCENCY, Math.max(0, v)) : undefined)

/** The entries of `v` that are amounts. */
export function amounts(v: unknown): Record<string, number> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  return Object.fromEntries(Object.entries(v).flatMap(([id, n]) => (amount(n) === undefined ? [] : [[id, amount(n)!]])))
}

/** Saved choices, checked: settings.json can be edited by hand. */
export function readChoices(saved: { backdrop?: unknown; panels?: unknown; frame?: unknown; panel?: unknown }): TransparencyChoices {
  const backdrop = saved.backdrop === 'off' || isBackdrop(saved.backdrop) ? saved.backdrop : undefined
  return { backdrop, panels: amount(saved.panels), frame: amount(saved.frame), panel: amounts(saved.panel) }
}

const NOTHING: Transparency = { backdrop: null, panels: 0, frame: 0, panel: {} }

/**
 * How strongly the theme's picture is drawn. It fills the window, so over the desktop it
 * becomes a wash of color, as see-through as the window. A theme that asks for both a
 * picture and the desktop has set the picture's opacity itself.
 */
export function pictureOpacity(theme: { background: { opacity: number }; backdrop?: Backdrop | null }, see: { backdrop: Backdrop | null; frame: number }) {
  return theme.background.opacity * (see.backdrop && !theme.backdrop ? 1 - see.frame : 1)
}

/** `supported` is what this system can put behind the window. */
export function resolveTransparency(theme: ThemeTransparency, choices: TransparencyChoices, supported: Backdrop[]): Transparency {
  let backdrop = choices.backdrop === 'off' ? null : (choices.backdrop ?? theme.backdrop ?? null)
  // A theme made on Windows still shows the desktop where there's no blur.
  // Windows has no clear see-through (window.cjs), so a theme or choice asking for it gets blur.
  if (backdrop && !supported.includes(backdrop)) backdrop = (['clear', 'blur'] as const).find((b) => supported.includes(b)) ?? null
  if (!backdrop && !theme.background) return NOTHING

  // A theme with its own backdrop meant its amount, even 0. One without, which the
  // user is making see-through, needs some or nothing would show.
  const themed = amount(theme.translucency) || (backdrop && !theme.backdrop ? DEFAULT_SEE_THROUGH : 0)
  const panels = choices.panels ?? themed
  return {
    backdrop,
    panels,
    // Not the user's `panels`: turning the panels up mustn't fade the window's color too,
    // or none of the theme is left over the desktop.
    frame: backdrop ? (choices.frame ?? amount(theme.windowTranslucency) ?? themed) : 0,
    // The user's "all panels" beats the theme's single panels; their single ones beat both.
    panel: { ...(choices.panels === undefined ? amounts(theme.panelTranslucency) : {}), ...choices.panel },
  }
}
