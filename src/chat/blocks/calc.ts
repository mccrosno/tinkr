// The `calc` block's format and arithmetic, with no DOM. The text comes from a reply, so
// formulas are read by the data engine's parser (shared/data/expression.ts) and never run
// as code. One item per line:
//
//   slider id "label" min max start [step n]
//   select id "label" First | Second=20 | *Starts here=30
//   toggle id "label" [on|off]
//   out [id] "label" = formula ["unit"]
//   chart ["title"] outId[, outId] over inputId

import { compile } from '../../../shared/data/expression'
import { formatValue, type Value } from '../../../shared/data/table'
import { withUnit } from './formula'
import { MAX_SERIES, type Chart } from './parse'

export const CALC_LIMITS = {
  inputs: 12,
  outputs: 20,
  charts: 2,
  options: 20,
  /** A text result is cut here, so outputs that join earlier ones can't grow without end. */
  text: 200,
  /** Points of a chart across a slider. */
  points: 25,
}

export interface SliderInput {
  kind: 'slider'
  id: string
  label: string
  min: number
  max: number
  start: number
  step: number
}

export interface SelectInput {
  kind: 'select'
  id: string
  label: string
  /** `value` is what formulas see: the number after `=`, else the text itself. */
  options: { label: string; value: number | string }[]
  /** The label of the option it starts on. */
  start: string
}

export interface ToggleInput {
  kind: 'toggle'
  id: string
  label: string
  start: boolean
}

export type CalcInput = SliderInput | SelectInput | ToggleInput

export interface CalcOutput {
  /** Set when later outputs or a chart use it. */
  id?: string
  label: string
  formula: string
  unit: string
}

export interface CalcChart {
  title: string
  outputs: string[]
  over: string
}

export interface Calc {
  inputs: CalcInput[]
  outputs: CalcOutput[]
  charts: CalcChart[]
}

/** What the user set: a slider's number, a toggle's yes or no, a select's option label. */
export type CalcValues = Record<string, number | boolean | string>

const NAME = '[A-Za-z_]\\w*'
const NUMBER = '(-?\\d+(?:\\.\\d+)?)'
const SLIDER = new RegExp(`^slider\\s+(${NAME})\\s+"([^"]*)"\\s+${NUMBER}\\s+${NUMBER}\\s+${NUMBER}(?:\\s+step\\s+${NUMBER})?$`)
const SELECT = new RegExp(`^select\\s+(${NAME})\\s+"([^"]*)"\\s+(.+)$`)
const TOGGLE = new RegExp(`^toggle\\s+(${NAME})\\s+"([^"]*)"(?:\\s+(on|off))?$`)
const OUTPUT = new RegExp(`^out(?:\\s+(${NAME}))?\\s+"([^"]*)"\\s*=\\s*(.+)$`)
const CHART = new RegExp(`^chart(?:\\s+"([^"]*)")?\\s+(${NAME}(?:\\s*,\\s*${NAME})*)\\s+over\\s+(${NAME})$`)
/** Words the formulas use themselves. */
const RESERVED = ['and', 'or', 'not', 'in', 'if', 'true', 'false', 'null']

/** The last quoted text is the unit, unless the formula still needs it (`plan = "Pro"`). */
function splitUnit(rest: string) {
  const m = /^(.*?\S)\s+"([^"]*)"$/.exec(rest)
  if (!m || /(?:[-+*/%^(,=<>]|\b(?:and|or|not|in))$/i.test(m[1]!)) return { formula: rest, unit: '' }
  return { formula: m[1]!, unit: m[2]! }
}

function selectInput(id: string, label: string, list: string): SelectInput {
  let start: string | undefined
  const options = list.split('|').map((cell) => {
    let text = cell.trim()
    const chosen = text.startsWith('*')
    if (chosen) text = text.slice(1).trim()
    const m = new RegExp(`^(.*?)\\s*=\\s*${NUMBER}$`).exec(text)
    const name = (m ? m[1]! : text).replace(/^"(.*)"$/, '$1')
    if (!name) throw new Error(`The select "${id}" has an empty option.`)
    if (chosen) start ??= name
    return { label: name, value: m ? Number(m[2]) : name }
  })
  if (options.length > CALC_LIMITS.options) throw new Error(`A select takes at most ${CALC_LIMITS.options} options.`)
  if (new Set(options.map((o) => o.label)).size < options.length) throw new Error(`The select "${id}" has the same option twice.`)
  return { kind: 'select', id, label, options, start: start ?? options[0]!.label }
}

function sliderInput(line: string, s: RegExpExecArray): SliderInput {
  const [min, max, start] = [Number(s[3]), Number(s[4]), Number(s[5])]
  if (!(max > min)) throw new Error(`"${line}": the maximum must be above the minimum.`)
  const whole = [min, max, start].every(Number.isInteger)
  const step = s[6] ? Number(s[6]) : whole ? 1 : (max - min) / 100
  return { kind: 'slider', id: s[1]!, label: s[2]!, min, max, start: Math.min(max, Math.max(min, start)), step }
}

export function parseCalc(source: string): Calc {
  const calc: Calc = { inputs: [], outputs: [], charts: [] }
  const ids = new Set<string>()
  const claim = (id: string) => {
    if (RESERVED.includes(id.toLowerCase())) throw new Error(`"${id}" is a word formulas use: pick another name.`)
    if (ids.has(id)) throw new Error(`The name "${id}" is used twice.`)
    ids.add(id)
  }
  for (const line of source.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const slider = SLIDER.exec(line)
    const select = SELECT.exec(line)
    const toggle = TOGGLE.exec(line)
    const out = OUTPUT.exec(line)
    const chart = CHART.exec(line)
    if (slider || select || toggle) {
      const input: CalcInput = slider
        ? sliderInput(line, slider)
        : select
          ? selectInput(select[1]!, select[2]!, select[3]!)
          : { kind: 'toggle', id: toggle![1]!, label: toggle![2]!, start: toggle![3] === 'on' }
      claim(input.id)
      calc.inputs.push(input)
    } else if (out) {
      if (out[1]) claim(out[1])
      calc.outputs.push({ ...(out[1] ? { id: out[1] } : {}), label: out[2]!, ...splitUnit(out[3]!) })
    } else if (chart) {
      calc.charts.push({ title: chart[1] ?? '', outputs: chart[2]!.split(',').map((s) => s.trim()), over: chart[3]! })
    } else {
      throw new Error(`"${line}" isn't a slider, select, toggle, out or chart line.`)
    }
  }
  if (!calc.inputs.length) throw new Error('There are no sliders, selects or toggles.')
  if (!calc.outputs.length) throw new Error('There are no out lines.')
  if (calc.inputs.length > CALC_LIMITS.inputs) throw new Error(`A calc takes at most ${CALC_LIMITS.inputs} inputs.`)
  if (calc.outputs.length > CALC_LIMITS.outputs) throw new Error(`A calc takes at most ${CALC_LIMITS.outputs} out lines.`)
  if (calc.charts.length > CALC_LIMITS.charts) throw new Error(`A calc takes at most ${CALC_LIMITS.charts} charts.`)
  for (const chart of calc.charts) {
    const over = calc.inputs.find((i) => i.id === chart.over)
    if (!over || over.kind === 'toggle') throw new Error(`A chart goes over a slider or a select, and "${chart.over}" isn't one.`)
    const unknown = chart.outputs.find((id) => !calc.outputs.some((o) => o.id === id))
    if (unknown) throw new Error(`The chart shows "${unknown}", but no out line is named that (write: out ${unknown} "Label" = …).`)
    if (chart.outputs.length > MAX_SERIES) throw new Error(`A chart takes at most ${MAX_SERIES} series.`)
  }
  return calc
}

/** The saved value if it still fits the input, else where the input starts. */
export function startValues(calc: Calc, saved?: unknown): CalcValues {
  const kept = (saved ?? {}) as Record<string, unknown>
  const values: CalcValues = {}
  for (const input of calc.inputs) {
    const was = Object.hasOwn(kept, input.id) ? kept[input.id] : undefined
    const fits =
      input.kind === 'slider'
        ? typeof was === 'number' && was >= input.min && was <= input.max
        : input.kind === 'toggle'
          ? typeof was === 'boolean'
          : input.options.some((o) => o.label === was)
    values[input.id] = fits ? (was as number | boolean | string) : input.start
  }
  return values
}

export type CalcResult = { value: Value; error?: string }

/** Read every formula once; the result works out all the outputs for a set of inputs. */
export function compileCalc(calc: Calc): (values: CalcValues) => CalcResult[] {
  const names = calc.inputs.map((i) => ({ name: i.id }))
  // Where each name's value is: the inputs first, then each named output as it's reached.
  const outputs = calc.outputs.map((output) => {
    let work: (row: Value[]) => Value
    try {
      work = compile(output.formula, names.slice()).row
    } catch (e) {
      throw new Error((e as Error).message.replace(/There is no column (`[^`]*`)\. The columns are/, 'No input or earlier out is named $1. The names are'))
    }
    if (output.id) names.push({ name: output.id })
    return { id: output.id, work }
  })
  return (values) => {
    const row: Value[] = calc.inputs.map((input) =>
      input.kind === 'select' ? (input.options.find((o) => o.label === values[input.id])?.value ?? null) : (values[input.id] ?? null),
    )
    return outputs.map(({ id, work }) => {
      let result: CalcResult
      try {
        const value = work(row)
        result = { value: typeof value === 'string' ? value.slice(0, CALC_LIMITS.text) : value }
      } catch (e) {
        result = { value: null, error: (e as Error).message }
      }
      if (id) row.push(result.value)
      return result
    })
  }
}

/** A result for the screen: the unit goes with numbers only, and nothing is a dash. */
export function showResult(value: Value, unit: string) {
  if (typeof value === 'number') return withUnit(value, unit)
  return value === null ? '–' : formatValue(value)
}

/** The places along an input that a chart plots: slider positions, or a select's options. */
export function sweep(input: SliderInput | SelectInput): { label: string; value: number | string }[] {
  if (input.kind === 'select') return input.options.map((o) => ({ label: o.label, value: o.label }))
  const span = input.max - input.min
  const step = input.step > 0 ? input.step : span / (CALC_LIMITS.points - 1)
  const steps = Math.floor(span / step + 1e-9)
  const count = Math.max(0, Math.min(CALC_LIMITS.points - 1, steps))
  return Array.from({ length: count + 1 }, (_, i) => {
    const at = count ? Math.round((steps * i) / count) : 0
    const value = Number((input.min + at * step).toPrecision(12))
    return { label: value.toLocaleString('en-US', { maximumFractionDigits: 4 }), value }
  })
}

/** A chart line's data, with every other input as it is now. */
export function calcChart(calc: Calc, spec: CalcChart, values: CalcValues, work: (values: CalcValues) => CalcResult[]): Chart {
  const over = calc.inputs.find((i) => i.id === spec.over) as SliderInput | SelectInput
  const places = sweep(over)
  const results = places.map((place) => work({ ...values, [over.id]: place.value }))
  const plotted = (v: Value) => {
    const n = typeof v === 'boolean' ? Number(v) : v
    // Past this the axis can't be drawn; it's left as a gap, as a division by zero is.
    return typeof n === 'number' && Math.abs(n) <= 1e15 ? n : null
  }
  return {
    type: over.kind === 'select' ? 'bar' : 'line',
    labels: places.map((p) => p.label),
    series: spec.outputs.map((id) => {
      const at = calc.outputs.findIndex((o) => o.id === id)
      return { name: calc.outputs[at]!.label, values: results.map((r) => plotted(r[at]!.value)) }
    }),
  }
}
