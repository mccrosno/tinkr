// Drawing the `calc` block: its controls, its results and the charts that follow them.
// The format and the arithmetic are in calc.ts.

import type { ReplyBlockContext } from '../../plugins/api'
import { calcChart, compileCalc, parseCalc, showResult, startValues, type CalcInput, type CalcValues } from './calc'
import { drawChart } from './chart'
import { el } from './dom'
import { formatNumber } from './formula'

/** One input's row. `changed` is told what the user set. */
function field(input: CalcInput, value: number | boolean | string, changed: (value: number | boolean | string) => void) {
  const row = el('label', { class: 'tkb-field', 'data-tk-kind': input.kind }, el('span', {}, input.label))
  row.dataset.tkPart = 'chat.block.input'
  if (input.kind === 'slider') {
    const range = el('input', { type: 'range', min: input.min, max: input.max, step: input.step, 'aria-label': input.label })
    range.value = String(value)
    const shown = el('b', {}, formatNumber(value as number))
    range.addEventListener('input', () => {
      shown.textContent = formatNumber(Number(range.value))
      changed(Number(range.value))
    })
    row.append(range, shown)
  } else if (input.kind === 'toggle') {
    const box = el('input', { type: 'checkbox', class: 'tk-switch', role: 'switch' })
    box.checked = value as boolean
    box.addEventListener('change', () => changed(box.checked))
    row.append(box)
  } else {
    const list = el('select', { class: 'tk-input' }, ...input.options.map((o) => el('option', { value: o.label }, o.label)))
    list.value = value as string
    list.addEventListener('change', () => changed(list.value))
    row.append(list)
  }
  return row
}

export function drawCalc(host: HTMLElement, block: ReplyBlockContext) {
  const calc = parseCalc(block.source)
  const work = compileCalc(calc)
  // A formula that can't be worked out even as written is the block's mistake.
  const broken = work(startValues(calc)).find((r) => r.error)
  if (broken) throw new Error(broken.error)
  const values: CalcValues = startValues(calc, block.state.get())

  const shown = calc.outputs.map(() => el('b'))
  const charts = calc.charts.map((spec) => ({ spec, box: el('div'), drawn: '', stop: undefined as void | (() => void) }))
  const update = () => {
    work(values).forEach((result, i) => {
      shown[i]!.textContent = showResult(result.value, calc.outputs[i]!.unit)
      shown[i]!.title = result.error ?? ''
    })
    for (const chart of charts) {
      const data = calcChart(calc, chart.spec, values, work)
      // Moving the input the chart goes over changes nothing in it.
      const key = JSON.stringify(data)
      if (key === chart.drawn) continue
      chart.drawn = key
      chart.stop?.()
      chart.box.replaceChildren()
      chart.stop = drawChart(chart.box, data, block.hoverCard)
    }
  }

  for (const input of calc.inputs) {
    host.append(
      field(input, values[input.id]!, (value) => {
        values[input.id] = value
        block.state.set(values)
        update()
      }),
    )
  }
  const rows = calc.outputs.map((output, i) => {
    const row = el('div', { class: 'tkb-out' }, el('span', {}, output.label), shown[i]!)
    row.dataset.tkPart = 'chat.block.output'
    return row
  })
  host.append(
    ...rows,
    ...charts.map(({ spec, box }) => {
      const title = spec.title || `By ${calc.inputs.find((i) => i.id === spec.over)!.label}`
      return el('div', { class: 'tkb-calc-chart' }, el('div', { class: 'tkb-subtitle' }, title), box)
    }),
  )
  update()
  return () => {
    for (const chart of charts) chart.stop?.()
  }
}
