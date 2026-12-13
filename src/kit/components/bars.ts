// tk-inline-bar and tk-range-bar: thin bars for a table cell or a row of figures. Both are
// pure CSS: the numbers become CSS variables (--v, --a, --w, --p) and the fill is scaled
// and moved with `transform`, so a new value never makes the page lay anything out again.
// Where the numbers fall is worked out by the pure functions below, tested without a page.

import type { ComponentDefinition } from '../../plugins/api'
import { BAR_HEIGHTS, ELLIPSIS, NUMBERS, TRACK, barHeightRules, duration, fontSize, formatNumber, hiddenRule, setAttr, setHidden, setText, toneRules } from './displayShared'

const TONES = ['accent', 'ok', 'warn', 'danger', 'muted']
const HEIGHTS = Object.keys(BAR_HEIGHTS)

/** Where `value` falls from `min` to `max`, as 0 to 1. Not a number, or a range with no width, is 0. */
export function barFraction(value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max) || max <= min) return 0
  return Math.max(0, Math.min(1, (value - min) / (max - min)))
}

/** The value as the bar writes it: the number, or its share of the range in percent. */
export function barValueText(value: number, min: number, max: number, format: string): string {
  if (format === 'percent') return `${Math.round(barFraction(value, min, max) * 100)}%`
  return formatNumber(value)
}

/** A range's start and width, and the point's place, each as 0 to 1. `low` and `high` given the wrong way round are swapped. */
export function rangeGeometry(low: number, high: number, point: number | null | undefined, min: number, max: number) {
  const start = barFraction(Math.min(low, high), min, max)
  const end = barFraction(Math.max(low, high), min, max)
  const at = typeof point === 'number' && Number.isFinite(point) ? barFraction(point, min, max) : null
  return { start, width: end - start, point: at }
}

/** What a screen reader says for a range bar: "Latency: 12 to 30, marked at 18 (scale 0 to 100)". */
export function describeRange(p: { low: number; high: number; point?: number | null; min: number; max: number; label?: string }): string {
  const lo = Math.min(p.low, p.high)
  const hi = Math.max(p.low, p.high)
  const head = p.label ? `${p.label}: ` : ''
  const mark = typeof p.point === 'number' && Number.isFinite(p.point) ? `, marked at ${formatNumber(p.point)}` : ''
  return `${head}${formatNumber(lo)} to ${formatNumber(hi)}${mark} (scale ${formatNumber(p.min)} to ${formatNumber(p.max)})`
}

/** Set a CSS variable only when it changes. */
function setVar(el: HTMLElement, name: string, value: number) {
  const text = String(Math.round(value * 10000) / 10000)
  if (el.style.getPropertyValue(name) !== text) el.style.setProperty(name, text)
}

/** What both bars share: the row, its tones and heights, the label and the value at its end. */
function rowCss(cls: string) {
  return `
.${cls} { --tkc-tone: var(--tk-accent); --tkc-bar-h: ${BAR_HEIGHTS.s}; display: flex; align-items: center; gap: 6px; }
${toneRules(cls, TONES)}
${barHeightRules(cls)}
${hiddenRule(cls)}
.${cls}-label { flex: 0 1 auto; max-width: 60%; color: var(--tk-text-muted); font-size: ${fontSize(11)}; line-height: 1.3; ${ELLIPSIS} }
.${cls}-value { flex: none; color: var(--tk-text); font-size: ${fontSize(11)}; line-height: 1.3; ${NUMBERS} }
`
}

const ibar = (piece: string) => `component.tk-inline-bar.${piece}`
const rbar = (piece: string) => `component.tk-range-bar.${piece}`

export const inlineBar: ComponentDefinition = {
  name: 'inline-bar',
  version: '1.0.0',
  docs: 'A thin bar showing a value between min and max, for a table cell; optionally with a label and the value at its end.',
  props: {
    value: { type: 'number', default: 0 },
    min: { type: 'number', default: 0 },
    max: { type: 'number', default: 1 },
    tone: { type: 'enum', values: TONES, default: 'accent', description: 'The fill\'s colour.' },
    label: { type: 'string', default: '', description: 'Text at the end of the bar (also its accessible name).' },
    showValue: { type: 'boolean', default: false, description: 'Write the value at the end.' },
    format: { type: 'enum', values: ['number', 'percent'], default: 'number', description: 'How the value is written: the number, or its share of the range.' },
    height: { type: 'enum', values: HEIGHTS, default: 's', description: 's 4px, m 6px, l 10px.' },
  },
  parts: { root: 'The bar and its text (role="meter")', track: 'The empty bar', fill: 'The filled part', label: 'The label', value: 'The value' },
  tokens: {
    '--tk-inline-bar-fill': 'Fill colour (the tone)',
    '--tk-inline-bar-track': 'Colour of the empty bar',
    '--tk-inline-bar-height': 'Height (overrides the size)',
    '--tk-inline-bar-radius': 'Corners',
  },
  example: { value: 0.62, label: '62 of 100', tone: 'accent' },
  css: `${rowCss('tk-inline-bar')}
.tk-inline-bar-track { position: relative; flex: 1 1 32px; min-width: 16px; height: var(--tk-inline-bar-height, var(--tkc-bar-h)); overflow: hidden; border-radius: var(--tk-inline-bar-radius, min(999px, var(--tk-radius-control))); background: var(--tk-inline-bar-track, ${TRACK}); }
.tk-inline-bar-fill { position: absolute; inset: 0; background: var(--tk-inline-bar-fill, var(--tkc-tone)); transform: scaleX(var(--v, 0)); transform-origin: left center; transition: transform ${duration(0.2)} ease-out; }
`,
  create(props, ctx) {
    const fill = ctx.h('div.tk-inline-bar-fill', { 'data-tk-part': ibar('fill') })
    const track = ctx.h('div.tk-inline-bar-track', { 'data-tk-part': ibar('track') }, fill)
    const label = ctx.h('span.tk-inline-bar-label', { 'aria-hidden': 'true', 'data-tk-part': ibar('label') })
    const value = ctx.h('span.tk-inline-bar-value', { 'aria-hidden': 'true', 'data-tk-part': ibar('value') })
    const root = ctx.h('div.tk-inline-bar', { role: 'meter', 'data-tk-part': ibar('root') }, track, label, value)

    function paint(p: Record<string, unknown>) {
      const v = Number(p.value)
      const min = Number(p.min)
      const max = Number(p.max)
      const fraction = barFraction(v, min, max)
      setVar(fill, '--v', fraction)
      // The meter's numbers stay inside its range, as ARIA asks.
      const top = max > min ? max : min
      setAttr(root, 'aria-valuemin', String(min))
      setAttr(root, 'aria-valuemax', String(top))
      setAttr(root, 'aria-valuenow', String(Math.max(min, Math.min(top, Number.isFinite(v) ? v : min))))
      const valueText = barValueText(v, min, max, String(p.format))
      setAttr(root, 'aria-valuetext', valueText)
      const labelText = String(p.label ?? '')
      setAttr(root, 'aria-label', labelText || null)
      setText(label, labelText)
      setHidden(label, !labelText)
      setText(value, p.showValue === true ? valueText : '')
      setHidden(value, p.showValue !== true)
      setAttr(root, 'data-tone', String(p.tone))
      setAttr(root, 'data-height', String(p.height))
    }

    paint(props)
    return { el: root, update: (next) => paint(next) }
  },
}

export const rangeBar: ComponentDefinition = {
  name: 'range-bar',
  version: '1.0.0',
  docs: 'A thin bar showing a low–high range between min and max, with an optional point marked on it (today against the usual range, say).',
  props: {
    low: { type: 'number', default: 0, description: 'Where the range starts.' },
    high: { type: 'number', default: 0, description: 'Where it ends.' },
    point: { type: 'number', description: 'A value marked with a tick; left out for none.' },
    min: { type: 'number', default: 0 },
    max: { type: 'number', default: 1 },
    tone: { type: 'enum', values: TONES, default: 'accent', description: 'The range\'s colour.' },
    label: { type: 'string', default: '', description: 'Text at the end of the bar (also read out).' },
    height: { type: 'enum', values: HEIGHTS, default: 's', description: 's 4px, m 6px, l 10px.' },
  },
  parts: { root: 'The bar and its text (role="img", described in numbers)', track: 'The empty bar', fill: 'The range', point: 'The marked point', label: 'The label' },
  tokens: {
    '--tk-range-bar-fill': 'Range colour (the tone)',
    '--tk-range-bar-track': 'Colour of the empty bar',
    '--tk-range-bar-point': 'Colour of the marked point',
    '--tk-range-bar-height': 'Height (overrides the size)',
    '--tk-range-bar-radius': 'Corners',
  },
  example: { low: 12, high: 30, point: 18, min: 0, max: 40, label: '12–30 ms' },
  css: `${rowCss('tk-range-bar')}
.tk-range-bar-box { position: relative; flex: 1 1 32px; min-width: 16px; height: var(--tk-range-bar-height, var(--tkc-bar-h)); }
.tk-range-bar-track { position: absolute; inset: 0; overflow: hidden; border-radius: var(--tk-range-bar-radius, min(999px, var(--tk-radius-control))); background: var(--tk-range-bar-track, ${TRACK}); }
.tk-range-bar-fill { position: absolute; inset: 0; background: var(--tk-range-bar-fill, var(--tkc-tone)); transform: translateX(calc(var(--a, 0) * 100%)) scaleX(var(--w, 0)); transform-origin: left center; transition: transform ${duration(0.2)} ease-out; }
.tk-range-bar-mark { position: absolute; inset: 0; pointer-events: none; transform: translateX(calc(var(--p, 0) * 100%)); transition: transform ${duration(0.2)} ease-out; }
.tk-range-bar-point { position: absolute; top: -3px; bottom: -3px; left: -1px; width: 2px; border-radius: 1px; background: var(--tk-range-bar-point, var(--tk-text)); box-shadow: 0 0 0 1px var(--tk-surface); }
`,
  create(props, ctx) {
    const fill = ctx.h('div.tk-range-bar-fill', { 'data-tk-part': rbar('fill') })
    const track = ctx.h('div.tk-range-bar-track', { 'data-tk-part': rbar('track') }, fill)
    // The point sits on a full-width layer that is moved, so placing it is a transform too.
    const mark = ctx.h('div.tk-range-bar-mark', null, ctx.h('div.tk-range-bar-point', { 'data-tk-part': rbar('point') }))
    const bar = ctx.h('div.tk-range-bar-box', null, track, mark)
    const label = ctx.h('span.tk-range-bar-label', { 'data-tk-part': rbar('label') })
    const root = ctx.h('div.tk-range-bar', { role: 'img', 'data-tk-part': rbar('root') }, bar, label)

    function paint(p: Record<string, unknown>) {
      const low = Number(p.low)
      const high = Number(p.high)
      const min = Number(p.min)
      const max = Number(p.max)
      const point = typeof p.point === 'number' ? p.point : null
      const g = rangeGeometry(low, high, point, min, max)
      setVar(fill, '--a', g.start)
      setVar(fill, '--w', g.width)
      if (g.point !== null) setVar(mark, '--p', g.point)
      setHidden(mark, g.point === null)
      const labelText = String(p.label ?? '')
      setText(label, labelText)
      setHidden(label, !labelText)
      setAttr(root, 'aria-label', describeRange({ low, high, point, min, max, label: labelText }))
      setAttr(root, 'data-tone', String(p.tone))
      setAttr(root, 'data-height', String(p.height))
    }

    paint(props)
    return { el: root, update: (next) => paint(next) }
  },
}
