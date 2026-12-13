// tk-kpi: one figure as a tile: a label, the value large with its unit, an optional change
// badge (tk-delta, made with ctx.use only once a delta is given) and a note. It reflows by
// its own width: the label is cut with "…", the unit and the badge wrap under the value
// before the value itself breaks, which it only does in very narrow tiles (about 100px).

import type { ComponentDefinition, ComponentHandle } from '../../plugins/api'
import { ELLIPSIS, NUMBERS, fontSize, formatNumber, hiddenRule, setAttr, setHidden, setText, toneRules } from './displayShared'

const part = (piece: string) => `component.tk-kpi.${piece}`

/** The value as shown: numbers in Tinkr's style, text as given, "–" for nothing. */
export function kpiValueText(value: unknown): string {
  if (typeof value === 'number') return formatNumber(value)
  if (typeof value === 'string' && value.trim()) return value
  return '–'
}

export const kpi: ComponentDefinition = {
  name: 'kpi',
  version: '1.0.0',
  docs: 'One figure as a tile: label, large value with its unit, an optional change badge and a small note.',
  props: {
    label: { type: 'string', default: '', description: 'What the figure is.' },
    value: { type: 'any', description: 'A number (formatted for you) or text; left out shows "–".' },
    unit: { type: 'string', default: '', description: 'After the value ("ms", "%").' },
    note: { type: 'string', default: '', description: 'Small text under it ("last 24 hours").' },
    delta: { type: 'number', description: 'A change, shown as a tk-delta badge; left out (or null) for none.' },
    deltaFormat: { type: 'enum', values: ['number', 'percent', 'points'], default: 'percent', description: 'How the change reads (see tk-delta).' },
    deltaGood: { type: 'enum', values: ['up', 'down', 'none'], default: 'up', description: 'Which direction of change is good.' },
    tone: { type: 'enum', values: ['neutral', 'ok', 'warn', 'danger'], default: 'neutral', description: 'The value\'s colour.' },
    align: { type: 'enum', values: ['start', 'center', 'end'], default: 'start' },
  },
  parts: {
    root: 'The tile (data-tone, data-align)',
    label: 'The label',
    value: 'The value',
    unit: 'The unit',
    delta: 'Where the change badge sits',
    note: 'The note',
  },
  tokens: {
    '--tk-kpi-bg': 'Tile background',
    '--tk-kpi-border': 'Tile border colour',
    '--tk-kpi-radius': 'Tile corners',
    '--tk-kpi-padding': 'Space inside the tile',
    '--tk-kpi-value-size': 'Size of the value (22px, times the text scale)',
  },
  example: { label: 'Requests', value: 12840, unit: '/ day', delta: 3.2, note: 'last 24 hours' },
  css: `
.tk-kpi { --tkc-tone: var(--tk-text); display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: var(--tk-kpi-padding, 8px 10px); border: 1px solid var(--tk-kpi-border, var(--tk-border)); border-radius: var(--tk-kpi-radius, var(--tk-radius-sm)); background: var(--tk-kpi-bg, transparent); text-align: start; }
${toneRules('tk-kpi', ['ok', 'warn', 'danger'])}
${hiddenRule('tk-kpi')}
.tk-kpi[data-align='center'] { align-items: center; text-align: center; }
.tk-kpi[data-align='end'] { align-items: flex-end; text-align: end; }
.tk-kpi-label { max-width: 100%; color: var(--tk-text-muted); font-size: ${fontSize(11.5)}; ${ELLIPSIS} }
.tk-kpi-main { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 4px; row-gap: 2px; max-width: 100%; min-width: 0; }
.tk-kpi[data-align='center'] .tk-kpi-main { justify-content: center; }
.tk-kpi[data-align='end'] .tk-kpi-main { justify-content: flex-end; }
.tk-kpi-value { min-width: 0; color: var(--tkc-tone); font-size: var(--tk-kpi-value-size, ${fontSize(22)}); font-weight: 600; line-height: 1.15; overflow-wrap: anywhere; ${NUMBERS} }
.tk-kpi[data-empty] .tk-kpi-value { color: var(--tk-text-muted); }
.tk-kpi-unit { color: var(--tk-text-muted); font-size: ${fontSize(12)}; white-space: nowrap; }
.tk-kpi-delta { flex: none; margin-inline-start: 2px; }
.tk-kpi-note { max-width: 100%; color: var(--tk-text-muted); font-size: ${fontSize(11)}; line-height: 1.4; overflow-wrap: anywhere; }
`,
  create(props, ctx) {
    const label = ctx.h('div.tk-kpi-label', { 'data-tk-part': part('label') })
    const value = ctx.h('span.tk-kpi-value', { 'data-tk-part': part('value') })
    const unit = ctx.h('span.tk-kpi-unit', { 'data-tk-part': part('unit') })
    const deltaBox = ctx.h('span.tk-kpi-delta', { hidden: true, 'data-tk-part': part('delta') })
    const note = ctx.h('div.tk-kpi-note', { 'data-tk-part': part('note') })
    const main = ctx.h('div.tk-kpi-main', null, value, unit, deltaBox)
    const root = ctx.h('div.tk-kpi', { 'data-tk-part': part('root') }, label, main, note)
    /** Made the first time a delta is given, then only updated (and hidden when the delta goes). */
    let badge: ComponentHandle | null = null

    function paint(p: Record<string, unknown>) {
      const labelText = String(p.label ?? '')
      setText(label, labelText)
      setHidden(label, !labelText)
      const valueText = kpiValueText(p.value)
      setText(value, valueText)
      setAttr(root, 'data-empty', valueText === '–' ? '' : null)
      const unitText = String(p.unit ?? '')
      setText(unit, unitText)
      setHidden(unit, !unitText)
      const noteText = String(p.note ?? '')
      setText(note, noteText)
      setHidden(note, !noteText)
      setAttr(root, 'data-tone', String(p.tone))
      setAttr(root, 'data-align', String(p.align))

      const change = typeof p.delta === 'number' ? p.delta : null
      if (change !== null) {
        const deltaProps = { value: change, format: p.deltaFormat, good: p.deltaGood }
        if (!badge) {
          badge = ctx.use('tk-delta', deltaProps)
          deltaBox.append(badge.el)
        } else badge.update(deltaProps)
      }
      setHidden(deltaBox, change === null)
    }

    paint(props)
    return { el: root, update: (next) => paint(next) }
  },
}
