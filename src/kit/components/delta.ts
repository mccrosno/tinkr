// tk-delta: a change badge, "▲ +3.2%". Which direction is good decides the colour (ok or
// danger), so a falling error rate can be green. The arithmetic is `formatDelta`, a pure
// function, so the rules (rounding to nothing is no change, the sign, the spoken label)
// are tested without a page.

import type { ComponentDefinition } from '../../plugins/api'
import { ELLIPSIS, NUMBERS, TONE_TEXT, TONE_TINT, fontSize, numberFormat, setAttr, setText } from './displayShared'

export type DeltaFormat = 'number' | 'percent' | 'points'
export type DeltaGood = 'up' | 'down' | 'none'

export interface DeltaOptions {
  format?: DeltaFormat
  /** Decimals shown, 0 to 4. */
  precision?: number
  good?: DeltaGood
  /** A change smaller than this (either way) is no change. */
  zeroEpsilon?: number
  prefix?: string
  suffix?: string
}

export interface DeltaView {
  direction: 'up' | 'down' | 'flat' | 'none'
  tone: 'ok' | 'danger' | 'neutral'
  /** ▲, ▼, – (no change) or nothing (no value). */
  glyph: string
  /** What is shown: "+3.2%". */
  text: string
  /** What a screen reader says: "up 3.2 percent". */
  label: string
}

const UNITS: Record<DeltaFormat, { short: string; spoken: string }> = {
  number: { short: '', spoken: '' },
  percent: { short: '%', spoken: ' percent' },
  points: { short: ' pts', spoken: ' points' },
}

/**
 * A change as the badge shows it. `percent` means the value is already in percent (3.2 is
 * +3.2%), `points` is percentage points. A change that rounds to zero at `precision`, or is
 * smaller than `zeroEpsilon`, is shown as no change ("0"), never as "▲ +0.0".
 */
export function formatDelta(value: number | null | undefined, options: DeltaOptions = {}): DeltaView {
  const unit = UNITS[options.format ?? 'number'] ?? UNITS.number
  const precision = Math.max(0, Math.min(4, Math.round(options.precision ?? 1)))
  const good = options.good ?? 'up'
  const epsilon = Math.max(0, options.zeroEpsilon ?? 0)
  const prefix = options.prefix ?? ''
  const suffix = options.suffix ?? ''
  if (typeof value !== 'number' || !Number.isFinite(value)) return { direction: 'none', tone: 'neutral', glyph: '', text: '–', label: 'no value' }
  const size = Math.abs(value)
  if (size < epsilon || Number(size.toFixed(precision)) === 0) {
    return { direction: 'flat', tone: 'neutral', glyph: '–', text: `${prefix}0${unit.short}${suffix}`, label: 'no change' }
  }
  const up = value > 0
  let tone: DeltaView['tone'] = 'neutral'
  if (good !== 'none') tone = up === (good === 'up') ? 'ok' : 'danger'
  const number = numberFormat(precision, precision).format(size)
  return {
    direction: up ? 'up' : 'down',
    tone,
    glyph: up ? '▲' : '▼',
    // A real minus sign: as wide as "+", so a column of badges lines up.
    text: `${up ? '+' : '−'}${prefix}${number}${unit.short}${suffix}`,
    label: `${up ? 'up' : 'down'} ${prefix}${number}${unit.spoken}${suffix}`,
  }
}

const part = (piece: string) => `component.tk-delta.${piece}`

export const delta: ComponentDefinition = {
  name: 'delta',
  version: '1.0.0',
  docs: 'A change badge: ▲ +3.2% in the good colour, ▼ in the bad one, – for no change. Say which direction is good.',
  props: {
    value: { type: 'number', description: 'The change; left out (or null) shows "–".' },
    format: { type: 'enum', values: ['number', 'percent', 'points'], default: 'number', description: 'percent: the value is already in percent (3.2 → +3.2%); points: percentage points.' },
    precision: { type: 'number', default: 1, min: 0, max: 4, description: 'Decimals shown.' },
    good: { type: 'enum', values: ['up', 'down', 'none'], default: 'up', description: 'Which direction is good (ok colour); the other is danger. none: always neutral.' },
    zeroEpsilon: { type: 'number', default: 0, min: 0, description: 'A change smaller than this shows as no change.' },
    prefix: { type: 'string', default: '', description: 'Before the number, after the sign ("$").' },
    suffix: { type: 'string', default: '', description: 'After the number and unit (" ms").' },
  },
  parts: {
    root: 'The badge (data-tone: ok, danger or neutral; data-direction: up, down, flat or none)',
    glyph: 'The arrow',
    text: 'The number',
  },
  tokens: {
    '--tk-delta-good': 'Colour of a good change (--tk-ok)',
    '--tk-delta-bad': 'Colour of a bad change (--tk-danger)',
    '--tk-delta-bg': 'Background (a wash of the colour)',
    '--tk-delta-radius': 'Corners',
  },
  example: { value: 3.2, format: 'percent', good: 'up' },
  css: `
.tk-delta { --tkc-tone: var(--tk-text-muted); display: inline-flex; align-items: baseline; gap: 3px; max-width: 100%; padding: 0 5px; border-radius: var(--tk-delta-radius, var(--tk-radius-sm)); background: var(--tk-delta-bg, ${TONE_TINT}); color: ${TONE_TEXT}; font-size: ${fontSize(11.5)}; line-height: 1.5; white-space: nowrap; vertical-align: baseline; ${NUMBERS} }
.tk-delta[data-tone='ok'] { --tkc-tone: var(--tk-delta-good, var(--tk-ok)); }
.tk-delta[data-tone='danger'] { --tkc-tone: var(--tk-delta-bad, var(--tk-danger)); }
.tk-delta-glyph { flex: none; font-size: 0.78em; }
.tk-delta-glyph:empty { display: none; }
.tk-delta-text { ${ELLIPSIS} }
`,
  create(props, ctx) {
    const glyph = ctx.h('span.tk-delta-glyph', { 'aria-hidden': 'true', 'data-tk-part': part('glyph') })
    const text = ctx.h('span.tk-delta-text', { 'aria-hidden': 'true', 'data-tk-part': part('text') })
    // role="img": the badge is read as its label ("up 3.2 percent"), not as "▲ +3.2%".
    const root = ctx.h('span.tk-delta', { role: 'img', 'data-tk-part': part('root') }, glyph, text)

    function paint(p: Record<string, unknown>) {
      const view = formatDelta(p.value as number | undefined, {
        format: p.format as DeltaFormat,
        precision: p.precision as number,
        good: p.good as DeltaGood,
        zeroEpsilon: p.zeroEpsilon as number,
        prefix: p.prefix as string,
        suffix: p.suffix as string,
      })
      setText(glyph, view.glyph)
      setText(text, view.text)
      setAttr(root, 'aria-label', view.label)
      setAttr(root, 'data-tone', view.tone)
      setAttr(root, 'data-direction', view.direction)
    }

    paint(props)
    return { el: root, update: (next) => paint(next) }
  },
}
