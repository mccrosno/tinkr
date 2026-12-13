// Small pieces the display components (display.ts) share, so their CSS and number
// formatting say the same thing once: tones, text sizes, the focus ring, one-line text,
// line icons and en-US numbers (what Tinkr's own cards use).
//
// Only plain strings and pure functions live here. Every component still prefixes its
// selectors with its own class; these are pasted into those rules.

import type { SvgHelper } from '../../plugins/api'
import { iconPath, isPathData } from '../icons'

/** A text size that follows the user's text scale. */
export const fontSize = (px: number) => `calc(${px}px * var(--tk-text-scale))`

/** A duration that follows the user's motion setting (0 stops it). */
export const duration = (seconds: number) => `calc(${seconds}s * var(--tk-motion))`

/** One line, cut with "…" when it doesn't fit. */
export const ELLIPSIS = 'min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;'

/** The keyboard focus ring Tinkr's controls draw. */
export const FOCUS_RING = 'outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px;'

/** Figures that line up in columns. */
export const NUMBERS = 'font-variant-numeric: tabular-nums;'

/**
 * A component's root sets `--tkc-tone` to one of these; its pieces colour themselves from
 * it, so the tone is one attribute (`data-tone`) and themes only ever see tokens.
 */
export const TONE_COLORS: Readonly<Record<string, string>> = {
  neutral: 'var(--tk-text-muted)',
  muted: 'var(--tk-text-muted)',
  accent: 'var(--tk-accent)',
  info: 'var(--tk-accent)',
  running: 'var(--tk-accent)',
  ok: 'var(--tk-ok)',
  warn: 'var(--tk-warn)',
  danger: 'var(--tk-danger)',
}

/** `.cls[data-tone='ok'] { --tkc-tone: var(--tk-ok); }` for each tone named. */
export function toneRules(cls: string, tones: readonly string[]): string {
  return tones.map((tone) => `.${cls}[data-tone='${tone}'] { --tkc-tone: ${TONE_COLORS[tone] ?? TONE_COLORS.neutral}; }`).join('\n')
}

/** A faint wash of the tone, for a badge's background. Mixed with transparent, so it suits light and dark themes. */
export const TONE_TINT = 'color-mix(in srgb, var(--tkc-tone) 13%, transparent)'

/** The tone pulled towards the text colour, so tinted text stays readable on light and dark themes. */
export const TONE_TEXT = 'color-mix(in srgb, var(--tkc-tone) 72%, var(--tk-text))'

/** The empty part of a bar. */
export const TRACK = 'color-mix(in srgb, var(--tk-text) 11%, transparent)'

/**
 * `hidden` has to win over the `display` a component's own rules give its pieces
 * (author CSS beats the browser's `[hidden]`), so each component adds this once.
 */
export const hiddenRule = (cls: string) => `.${cls} [hidden] { display: none; }`

/** The heights the bars offer, as `data-height` values. */
export const BAR_HEIGHTS: Readonly<Record<string, string>> = { s: '4px', m: '6px', l: '10px' }

/** `.cls[data-height='s'] { --tkc-bar-h: 4px; }` for each bar height. */
export const barHeightRules = (cls: string) => Object.entries(BAR_HEIGHTS).map(([name, px]) => `.${cls}[data-height='${name}'] { --tkc-bar-h: ${px}; }`).join('\n')

// ---- writing only what changed ---------------------------------------------------

/** Set an element's text, only if it's different (an equal write still counts as a change for the page). */
export function setText(el: Element, value: string) {
  if (el.textContent !== value) el.textContent = value
}

/** Set an attribute, or remove it for null, only if that changes anything. */
export function setAttr(el: Element, name: string, value: string | null) {
  if (value === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name)
  } else if (el.getAttribute(name) !== value) el.setAttribute(name, value)
}

/** Show or hide with the `hidden` attribute (see `hiddenRule`). */
export function setHidden(el: Element, hidden: boolean) {
  setAttr(el, 'hidden', hidden ? '' : null)
}

// ---- numbers ---------------------------------------------------------------------

const formats = new Map<string, Intl.NumberFormat>()

/** One `Intl.NumberFormat` per number of decimals, made once and kept (they're costly to make). */
export function numberFormat(minDigits: number, maxDigits: number): Intl.NumberFormat {
  const key = `${minDigits},${maxDigits}`
  let format = formats.get(key)
  if (!format) {
    format = new Intl.NumberFormat('en-US', { minimumFractionDigits: minDigits, maximumFractionDigits: maxDigits })
    formats.set(key, format)
  }
  return format
}

/** A number as Tinkr's cards show one: fewer decimals the bigger it is. "–" when it isn't a number. */
export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return '–'
  const size = Math.abs(n)
  let digits = 4
  if (size >= 100) digits = 0
  else if (size >= 1 || n === 0) digits = 2
  return numberFormat(0, digits).format(n)
}

// ---- icons -----------------------------------------------------------------------

// `isPathData` lives with the named icons (../icons.ts); components import it from here as before.
export { isPathData }

/**
 * A line icon as Tinkr draws a panel's icon (AppIcon.vue): one path on a 24x24 grid,
 * stroked in the text colour. Hidden from screen readers; say what it means elsewhere.
 * The line's weight is `--tk-icon-stroke` (1.6 when a theme leaves it alone).
 */
export function lineIcon(svg: SvgHelper, d: string, cls: string, part: string): { icon: SVGElement; path: SVGElement } {
  const path = svg('path', { d })
  const icon = svg('svg', { class: cls, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', style: 'stroke-width: var(--tk-icon-stroke, 1.6)', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', 'data-tk-part': part }, path)
  return { icon, path }
}

/** A component's one icon, kept in step with its prop: drawn, changed in place or removed, never rebuilt for the same one. */
export interface IconSlot {
  /** The drawing while there is one. */
  readonly el: SVGElement | null
  /**
   * Show the icon `value` stands for (a name or path data), as the first child of `parent`
   * or before `before`; nothing (or an unusable value) removes it. Returns the path drawn.
   */
  set(parent: Element, value: unknown, before?: Node | null): string | undefined
}

export function iconSlot(svg: SvgHelper, cls: string, part: string): IconSlot {
  let drawn: { icon: SVGElement; path: SVGElement } | null = null
  return {
    get el() {
      return drawn?.icon ?? null
    },
    set(parent, value, before) {
      const d = iconPath(value)
      if (d === undefined) {
        drawn?.icon.remove()
        drawn = null
        return undefined
      }
      if (!drawn) {
        drawn = lineIcon(svg, d, cls, part)
        parent.insertBefore(drawn.icon, before === undefined ? parent.firstChild : before)
      } else {
        if (drawn.path.getAttribute('d') !== d) drawn.path.setAttribute('d', d)
        // Its parent may have been emptied or replaced since (a heading that moved its children).
        if (drawn.icon.parentNode !== parent) parent.insertBefore(drawn.icon, before === undefined ? parent.firstChild : before)
      }
      return d
    },
  }
}

/** The `icon` prop every component with an icon shares, so each describes it the same way. */
export const ICON_PROP = {
  type: 'string' as const,
  default: '',
  description: 'An icon: the name of one ("rewind", "close"; see the icon names Tinkr and plugins offer) or SVG path data on a 24x24 grid ("M4 6h16M4 12h16"). Drawn as a line in the text color. A plugin or theme can redraw a name everywhere it is used (`api.icons.register`).',
}
