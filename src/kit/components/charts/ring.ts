// tk-ring-gauge: a small ring filled to a value of a maximum, with a label in the middle
// (role="meter"). Two circles and a line of text; a new value only changes the dash
// offset, which CSS eases over `--tk-motion` (0 with reduced motion: no animation).

import type { ComponentDefinition } from '../../../plugins/api'
import { percentText, ringShape, toneRules, TONES } from './data'

export const ringGauge: ComponentDefinition = {
  name: 'ring-gauge',
  version: '1.0.0',
  docs: 'A small ring filled to a value of a maximum, with a label in the middle: disk used, a budget spent, a score.',
  props: {
    value: { type: 'number', default: 0, description: 'How much; outside 0 to max is shown as empty or full.' },
    max: { type: 'number', default: 100, description: 'What full is.' },
    label: { type: 'string', description: 'The text in the middle; the percentage when left out, nothing when "".' },
    name: { type: 'string', description: 'What it measures, read by screen readers ("Disk used").' },
    tone: { type: 'enum', values: TONES, default: 'accent', description: 'The ring\'s color.' },
    size: { type: 'number', default: 56, min: 16, max: 400, description: 'Width and height in pixels.' },
    thickness: { type: 'number', default: 6, min: 1, max: 100, description: 'The ring\'s width in pixels.' },
  },
  parts: { root: 'The gauge (role="meter")', track: 'The empty ring', value: 'The filled arc', label: 'The text in the middle' },
  tokens: { '--tk-ring-gauge-color': 'The arc\'s color for the accent tone', '--tk-ring-gauge-track': 'The empty ring\'s color' },
  example: { value: 72, max: 100, name: 'Disk used', tone: 'accent' },
  css: `
.tk-ring-gauge { position: relative; display: inline-grid; flex: none; place-items: center; vertical-align: middle; color: var(--tk-ring-gauge-color, var(--tk-accent)); }
${toneRules('.tk-ring-gauge', 'color')}
.tk-ring-gauge > * { grid-area: 1 / 1; }
.tk-ring-gauge-svg { display: block; }
.tk-ring-gauge-track { fill: none; stroke: var(--tk-ring-gauge-track, color-mix(in srgb, var(--tk-text) 12%, transparent)); }
.tk-ring-gauge-value { fill: none; stroke: currentColor; stroke-linecap: round; transition: stroke-dashoffset calc(0.4s * var(--tk-motion)) ease-out; }
.tk-ring-gauge-value[hidden] { display: none; }
.tk-ring-gauge-label { max-width: 80%; overflow: hidden; color: var(--tk-text); font-size: calc(var(--tk-ring-gauge-fs, 13px) * var(--tk-text-scale)); font-variant-numeric: tabular-nums; font-weight: 600; line-height: 1; text-overflow: ellipsis; white-space: nowrap; }
`,
  create(props, ctx) {
    const { h, svg } = ctx
    const part = (piece: string) => `component.tk-ring-gauge.${piece}`
    const track = svg('circle', { class: 'tk-ring-gauge-track', 'data-tk-part': part('track') })
    const arc = svg('circle', { class: 'tk-ring-gauge-value', 'data-tk-part': part('value') })
    const drawing = svg('svg', { class: 'tk-ring-gauge-svg', 'aria-hidden': 'true' }, track, arc)
    const label = h('span.tk-ring-gauge-label', { 'data-tk-part': part('label') })
    const root = h('span.tk-ring-gauge', { role: 'meter', 'aria-valuemin': 0, 'data-tk-part': part('root') }, drawing, label)

    /** Size and thickness: the circles and the box. */
    function shape(next: Record<string, unknown>) {
      const size = Number(next.size)
      const ring = ringShape(Number(next.value), Number(next.max), size, Number(next.thickness))
      const middle = size / 2
      for (const [key, value] of Object.entries({ width: size, height: size, viewBox: `0 0 ${size} ${size}` })) drawing.setAttribute(key, String(value))
      for (const circle of [track, arc]) {
        circle.setAttribute('cx', String(middle))
        circle.setAttribute('cy', String(middle))
        circle.setAttribute('r', String(ring.radius))
        circle.setAttribute('stroke-width', String(ring.thickness))
      }
      // From the top, clockwise.
      arc.setAttribute('transform', `rotate(-90 ${middle} ${middle})`)
      arc.setAttribute('stroke-dasharray', String(ring.length))
      root.style.setProperty('--tk-ring-gauge-fs', `${Math.max(9, Math.round(size * 0.24))}px`)
    }

    /** The value: the arc's dash offset (eased by CSS), the label and what screen readers hear. */
    function paint(next: Record<string, unknown>) {
      const ring = ringShape(Number(next.value), Number(next.max), Number(next.size), Number(next.thickness))
      arc.style.strokeDashoffset = String(ring.offset)
      // A round cap would show a dot at zero.
      arc.toggleAttribute('hidden', ring.fraction === 0)
      const own = typeof next.label === 'string' ? next.label : null
      const text = own ?? percentText(ring.fraction)
      label.textContent = text
      label.hidden = text === ''
      root.setAttribute('data-tone', String(next.tone))
      root.setAttribute('aria-valuenow', String(Number(next.value)))
      root.setAttribute('aria-valuemax', String(Number(next.max)))
      root.setAttribute('aria-valuetext', own || percentText(ring.fraction))
      if (next.name) root.setAttribute('aria-label', String(next.name))
      else root.removeAttribute('aria-label')
    }

    shape(props)
    paint(props)

    return {
      el: root,
      update(next, prev) {
        if (next.size !== prev.size || next.thickness !== prev.thickness) shape(next)
        paint(next)
      },
    }
  },
}
