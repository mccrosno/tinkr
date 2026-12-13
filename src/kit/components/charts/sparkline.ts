// tk-sparkline: a tiny line of values, for table cells, stat tiles and lists, where there may
// be hundreds. So it is as cheap as a picture: one path for the line (the reply charts' gap
// rule, via ./data.ts), no listeners, no observer. It fills its container's width by
// stretching a drawing 100 units wide (`preserveAspectRatio="none"`) with strokes that keep
// their width (`vector-effect`), so a resize costs nothing here at all.

import type { ComponentDefinition } from '../../../plugins/api'
import { formatNumber } from '../../../chat/blocks/formula'
import { numberOrNone, numberOrNull, sameList, sparkShape, SPARK_WIDTH, toneRules, TONES } from './data'

/** "12 values, from 3 to 13": the line in words, when no label is given. */
export function sparkSummary(values: (number | null)[]) {
  const known = values.filter((v): v is number => v !== null)
  if (!known.length) return 'No values'
  if (known.length === 1) return `One value, ${formatNumber(known[0]!)}`
  return `${values.length} values, from ${formatNumber(known[0]!)} to ${formatNumber(known.at(-1)!)}`
}

export const sparkline: ComponentDefinition = {
  name: 'sparkline',
  version: '1.0.0',
  docs: 'A tiny line of values that fills its container\'s width, for table cells and stat tiles. No hover, no axes: cheap enough for hundreds.',
  props: {
    values: { type: 'array', required: true, description: 'Numbers; null is a gap.' },
    tone: { type: 'enum', values: TONES, default: 'accent', description: 'The line\'s color.' },
    height: { type: 'number', default: 24, min: 8, max: 200, description: 'Height in pixels.' },
    last: { type: 'boolean', default: false, description: 'A dot on the last value.' },
    baseline: { type: 'number', description: 'A faint dashed line across at this value.' },
    label: { type: 'string', description: 'What the line shows, read by screen readers (otherwise its first and last value).' },
  },
  parts: { root: 'The sparkline', line: 'The line', last: 'The dot on the last value', baseline: 'The dashed line at `baseline`' },
  tokens: { '--tk-sparkline-color': 'The line\'s color for the accent tone', '--tk-sparkline-width': 'Line width (1.5px)', '--tk-sparkline-dot': 'Size of the last value\'s dot (5px)' },
  example: { values: [3, 5, 4, 6, 8, 7, null, 9, 12, 10, 13], tone: 'accent', last: true, baseline: 8, label: 'Builds per day' },
  css: `
.tk-sparkline { display: block; width: 100%; min-width: 0; line-height: 0; color: var(--tk-sparkline-color, var(--tk-accent)); }
${toneRules('.tk-sparkline', 'color')}
.tk-sparkline-svg { display: block; width: 100%; overflow: visible; }
.tk-sparkline-line { fill: none; stroke: currentColor; stroke-width: var(--tk-sparkline-width, 1.5px); stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.tk-sparkline-last { fill: none; stroke: currentColor; stroke-width: var(--tk-sparkline-dot, 5px); stroke-linecap: round; vector-effect: non-scaling-stroke; }
.tk-sparkline-base { stroke: var(--tk-text-muted); stroke-width: 1px; stroke-dasharray: 2 2; opacity: 0.7; vector-effect: non-scaling-stroke; }
.tk-sparkline-last[hidden], .tk-sparkline-base[hidden] { display: none; }
`,
  create(props, ctx) {
    const { h, svg } = ctx
    const part = (piece: string) => `component.tk-sparkline.${piece}`
    const line = svg('path', { class: 'tk-sparkline-line', 'data-tk-part': part('line') })
    const last = svg('path', { class: 'tk-sparkline-last', 'data-tk-part': part('last') })
    const base = svg('line', { class: 'tk-sparkline-base', x1: 0, x2: SPARK_WIDTH, 'data-tk-part': part('baseline') })
    const drawing = svg('svg', { class: 'tk-sparkline-svg', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, base, line, last)
    const root = h('span.tk-sparkline', { role: 'img', 'data-tk-part': part('root') }, drawing)
    let values: (number | null)[] = []

    function shape(next: Record<string, unknown>) {
      const height = Number(next.height)
      drawing.setAttribute('height', String(height))
      drawing.setAttribute('viewBox', `0 0 ${SPARK_WIDTH} ${height}`)
      const baseline = numberOrNone(next.baseline) ?? null
      const s = sparkShape(values, height, baseline)
      line.setAttribute('d', s.d)
      if (next.last === true && s.last) last.setAttribute('d', `M${s.last.x} ${s.last.y}l0.01 0`)
      last.toggleAttribute('hidden', !(next.last === true && s.last))
      if (s.base !== null) {
        base.setAttribute('y1', String(s.base))
        base.setAttribute('y2', String(s.base))
      }
      base.toggleAttribute('hidden', s.base === null)
    }

    function head(next: Record<string, unknown>) {
      root.setAttribute('data-tone', String(next.tone))
      root.setAttribute('aria-label', next.label ? String(next.label) : sparkSummary(values))
    }

    values = Array.isArray(props.values) ? props.values.map(numberOrNull) : []
    shape(props)
    head(props)

    return {
      el: root,
      update(next, prev) {
        const fresh = Array.isArray(next.values) ? next.values.map(numberOrNull) : []
        const same = sameList(fresh, values)
        values = fresh
        if (!same || next.height !== prev.height || next.baseline !== prev.baseline || next.last !== prev.last) shape(next)
        if (!same || next.tone !== prev.tone || next.label !== prev.label) head(next)
      },
    }
  },
}
