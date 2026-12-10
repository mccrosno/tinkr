// The `chart` block: finding the type, giving it the table, and the built-in types. Those
// are registered like a plugin's (`api.chat.registerChartType`, see ../../builtins).

import { parseFence } from '../../../shared/data/query'
import { DataError, typeOfValues, type Value } from '../../../shared/data/table'
import { parseDate } from '../../../shared/data/read'
import type { BlockData, ChartInput, ChartTypeDefinition, ReplyBlockContext } from '../../plugins/api'
import { drawChart, drawHeatmap, drawHistogram, drawScatter } from './chart'
import { BUILT_IN_CHART_NAMES, chartTypeName, heatmapFrom, histogramFrom, LOOK_OPTIONS, optionLines, parseLook, scatterFrom } from './chartModel'
import { chartTypeFor, chartTypeNames } from './chartTypes'
import { sourceNote, whenLoaded } from './dataBlocks'
import { CHART_OPTIONS, isDataChart, shapeChart } from './dataChart'
import { el } from './dom'
import { parseChart, type Chart } from './parse'

/** A typed chart's series as a table, for the types that read one. */
export function typedData(chart: Chart): BlockData {
  const numbers = chart.labels.map((l) => (l === '' ? Number.NaN : Number(l)))
  const dates = chart.labels.map(parseDate)
  const x: Value[] = numbers.every(Number.isFinite) ? numbers : dates.every((d) => d !== null) ? dates : chart.labels
  const options: Record<string, string> = { type: chart.type }
  for (const [name, lines] of Object.entries(chart.options ?? {})) options[name] = lines.at(-1)!
  return {
    columns: [{ name: 'x', type: typeOfValues(x) }, ...chart.series.map((s) => ({ name: s.name, type: 'number' as const }))],
    rows: x.map((label, i) => [label, ...chart.series.map((s) => s.values[i] ?? null)]),
    sourceRows: chart.labels.length,
    file: null,
    readAt: new Date(),
    options,
  }
}

export function drawChartBlock(host: HTMLElement, block: ReplyBlockContext) {
  const typed = !isDataChart(block.source)
  const name = chartTypeName(optionLines(block.source, ['type']).type?.at(-1) ?? 'line')
  const type = chartTypeFor(name)
  if (!type) throw new DataError(`"${name}" isn't a chart type: use ${chartTypeNames().join(', ')}.`)
  const own = type.def.options ?? []

  const draw = (data: BlockData, chart: Chart | null) => {
    const notes: string[] = []
    const note = (text: string) => {
      if (!notes.includes(text)) notes.push(text)
    }
    const area = el('div', {})
    area.dataset.tkPart = 'chat.block.chart'
    area.dataset.tkKind = name
    host.append(area)
    const input: ChartInput = {
      source: block.source,
      data,
      series() {
        if (chart) return { labels: chart.labels, series: chart.series }
        const shaped = shapeChart(block.source, data)
        shaped.notes.forEach(note)
        return { labels: shaped.chart.labels, series: shaped.chart.series }
      },
      note,
      hoverCard: block.hoverCard,
    }
    const stop = type.def.draw(area, input)
    block.offerData({ columns: data.columns.map((c) => c.name), rows: data.rows })
    if (!chart) host.append(sourceNote(data, notes))
    else if (notes.length) host.append(el('div', { class: 'tkb-source' }, notes.join(' · ')))
    return stop
  }

  if (typed) {
    const chart = parseChart(block.source, [...LOOK_OPTIONS, ...own])
    return draw(typedData(chart), chart)
  }
  return whenLoaded(host, block, [...CHART_OPTIONS, ...own], (data) => draw(data, null))
}

const lookOf = (input: ChartInput) =>
  parseLook(isDataChart(input.source) ? optionLines(input.source, LOOK_OPTIONS) : (parseChart(input.source, LOOK_OPTIONS).options ?? {}))

/** The types drawn from labels and series (chart.ts). */
function seriesType(type: string): ChartTypeDefinition {
  return {
    name: type,
    draw(host, input) {
      const look = lookOf(input)
      const shown = input.series()
      // A number or date axis is only for data; typed labels stay evenly spaced.
      const x = isDataChart(input.source) ? shapeChart(input.source, input.data).x : undefined
      return drawChart(host, { type, ...shown }, input.hoverCard, { look, x, note: input.note })
    },
  }
}

/** The names a data chart is grouped by, which say a heatmap's two sides. */
function groupedBy(source: string, options: Record<string, string>) {
  return isDataChart(source) ? parseFence(source, [...CHART_OPTIONS, ...Object.keys(options)]).query.group.map((g) => g.name) : []
}

const DRAWN_FROM_TABLE: ChartTypeDefinition[] = [
  {
    name: 'scatter',
    draw(host, input) {
      const look = lookOf(input)
      // Typed labels are the x values.
      const data = isDataChart(input.source) ? input.data : { ...input.data, options: { ...input.data.options, x: 'x' } }
      const points = scatterFrom(data)
      points.notes.forEach(input.note)
      return drawScatter(host, points, look, input.note, input.hoverCard)
    },
  },
  {
    name: 'histogram',
    draw(host, input) {
      if (!isDataChart(input.source)) throw new DataError('A histogram counts the values in data: give it "from:" or "rows:".')
      const look = lookOf(input)
      const bins = histogramFrom(input.data, look.bins)
      bins.notes.forEach(input.note)
      return drawHistogram(host, bins, look, input.note, input.hoverCard)
    },
  },
  {
    name: 'heatmap',
    draw(host, input) {
      const grid = heatmapFrom(input.data, groupedBy(input.source, input.data.options))
      return drawHeatmap(host, grid, lookOf(input), input.note, input.hoverCard)
    },
  },
]

export const BUILT_IN_CHART_TYPES: ChartTypeDefinition[] = BUILT_IN_CHART_NAMES.map((name) => DRAWN_FROM_TABLE.find((t) => t.name === name) ?? seriesType(name))
