// A `chart` block with data of its own (`from:` or `rows:`): choosing which columns are the
// x axis, the values and the series, from the result of the block's steps. Pure, so it is
// tested without a page.

import { parseFence, type Query } from '../../../shared/data/query'
import { columnIndex, DataError, formatValue, noColumn } from '../../../shared/data/table'
import type { BlockData } from '../../plugins/api'
import { chartTypeName, LOOK_OPTIONS } from './chartModel'
import { MAX_SERIES, type Chart } from './parse'

export const CHART_OPTIONS = ['type', 'x', 'y', 'color', ...LOOK_OPTIONS]
/** The built-in types drawn from labels and series; the others read the table itself. */
const SERIES_TYPES = ['line', 'area', 'bar', 'stacked bar', 'horizontal bar', 'donut']
/** More points than this can't be seen in a chart this size. */
export const MAX_POINTS = 500

/**
 * Is this the new format? A `from:` or `rows:` line says so, except that a series really
 * named "from" with numbers still reads the old way.
 */
export function isDataChart(source: string) {
  return source.split('\n').some((line) => {
    const m = /^\s*(from|rows)\s*:(.*)$/.exec(line)
    if (!m) return false
    const rest = m[2]!.trim()
    if (m[1] === 'rows') return rest === ''
    return !rest.split(',').every((v) => v.trim() !== '' && Number.isFinite(Number(v)))
  })
}

/** Values that can be added together: a count or a sum, but not an average of them. */
function addsUp(query: Query, column: string) {
  const value = query.value.find((v) => v.name === column)
  if (!value) return !query.value.length
  return /^(count|sum)\s*\([^()]*(\([^()]*\))?[^()]*\)$/i.test(value.expression.trim())
}

export interface DataChart {
  chart: Chart
  /** What the card says under the chart, so nothing is changed silently. */
  notes: string[]
  /** Where each label is on a number or date axis, when x holds numbers or dates. */
  x?: { date: boolean; values: number[] }
}

/** Keep the largest parts and add the rest together as "Other". */
function fold(parts: { name: string; values: (number | null)[] }[], column: string, query: Query, what: string) {
  if (parts.length <= MAX_SERIES) return { parts, note: '' }
  if (!addsUp(query, column)) {
    throw new DataError(`There are ${parts.length} ${what} and at most ${MAX_SERIES} can be told apart. "${column}" can't be added together as "Other": narrow it with where: or limit:.`)
  }
  const size = (p: { values: (number | null)[] }) => p.values.reduce<number>((sum, v) => sum + Math.abs(v ?? 0), 0)
  const keep = new Set([...parts].sort((a, b) => size(b) - size(a)).slice(0, MAX_SERIES - 1))
  const rest = parts.filter((p) => !keep.has(p))
  const other = {
    name: 'Other',
    values: rest[0]!.values.map((_, i) => rest.reduce<number | null>((sum, p) => (p.values[i] === null ? sum : (sum ?? 0) + p.values[i]!), null)),
  }
  return { parts: [...parts.filter((p) => keep.has(p)), other], note: `${rest.length} ${what} are added together as "Other".` }
}

export function chartFromData(source: string, data: BlockData): DataChart {
  const type = chartTypeName(data.options.type ?? 'line')
  if (!SERIES_TYPES.includes(type)) throw new DataError(`"${type}" isn't a chart type: use ${SERIES_TYPES.join(', ')}, scatter, histogram or heatmap.`)
  return shapeChart(source, data)
}

/** The data as labels and series, by `x:`, `y:` and `color:`, whatever draws them. */
export function shapeChart(source: string, data: BlockData): DataChart {
  const { query } = parseFence(source, [...CHART_OPTIONS, ...Object.keys(data.options)])
  const { options, columns, rows } = data
  const type = chartTypeName(options.type ?? 'line')
  if (!rows.length) throw new DataError('No rows are left to draw.')

  const indexOf = (name: string) => {
    const i = columnIndex(columns, name)
    if (i < 0) throw noColumn(name, columns)
    return i
  }
  // The first thing grouped by is the x axis; without groups, the first column of words or dates.
  const first = query.group.length ? columnIndex(columns, query.group[0]!.name) : columns.findIndex((c) => c.type !== 'number')
  const x = options.x ? indexOf(options.x) : Math.max(0, first)
  const named = options.y?.split(',').map((s) => s.trim()).filter(Boolean)
  let color = options.color ? indexOf(options.color) : -1
  const labelOf = (v: (typeof rows)[number][number], column = x) => formatValue(v, columns[column]!.format) || '(none)'

  // Grouped by two things: the other one makes the series, even if no x happens to have two
  // of it, so that a grouping is never lost from view.
  if (color < 0) {
    const free = (i: number) => i >= 0 && i !== x && !named?.includes(columns[i]!.name)
    if (query.group.length > 1) color = query.group.map((g) => columnIndex(columns, g.name)).find(free) ?? -1
    else if (new Set(rows.map((r) => labelOf(r[x]!))).size < rows.length) color = columns.findIndex((c, i) => c.type !== 'number' && free(i))
  }

  const ys = named ? named.map(indexOf) : columns.flatMap((c, i) => (c.type === 'number' && i !== x && i !== color ? [i] : []))
  if (!ys.length) throw new DataError('There is no number column to draw. Add value: (for example value: count()).')
  const notNumber = ys.find((i) => columns[i]!.type !== 'number')
  if (notNumber !== undefined) throw new DataError(`"${columns[notNumber]!.name}" isn't a number column, so it can't be drawn.`)
  if (color >= 0 && ys.length > 1) throw new DataError('A chart split by color: takes one y: column.')

  const labels: string[] = []
  const places: number[] = []
  const at = new Map<string, number>()
  for (const row of rows) {
    const label = labelOf(row[x]!)
    if (at.has(label)) continue
    at.set(label, labels.push(label) - 1)
    places.push(row[x] === null ? Number.NaN : Number(row[x]))
  }
  const along = columns[x]!.type
  // A missing x has no place on a number or date axis, so then the labels are just listed.
  const axis = (along === 'number' || along === 'date') && places.every(Number.isFinite) ? { date: along === 'date', values: places } : undefined
  if (labels.length > MAX_POINTS) throw new DataError(`There are ${labels.length} points; a chart draws at most ${MAX_POINTS}. Use group: or limit:.`)

  const byName = new Map<string, (number | null)[]>()
  const seen = new Set<string>()
  const series = (name: string) => {
    let values = byName.get(name)
    if (!values) byName.set(name, (values = labels.map(() => null)))
    return values
  }
  for (const row of rows) {
    const i = at.get(labelOf(row[x]!))!
    for (const y of ys) {
      const name = color >= 0 ? labelOf(row[color]!, color) : columns[y]!.name
      if (seen.has(`${name}\u0000${i}`)) throw new DataError(`"${labels[i]}" appears more than once. Add group: and value: to put its rows together.`)
      seen.add(`${name}\u0000${i}`)
      series(name)[i] = (row[y] as number | null) ?? null
    }
  }
  let parts = [...byName].map(([name, values]) => ({ name, values }))
  const column = columns[ys[0]!]!.name
  const notes: string[] = []

  if (type === 'donut') {
    if (parts.length > 1) throw new DataError('A donut takes one series.')
    // A slice is a label, so the folding is done across labels instead of series.
    const slices = fold(labels.map((name, i) => ({ name, values: [parts[0]!.values[i]!] })), column, query, 'slices')
    const values = slices.parts.map((p) => p.values[0] ?? 0)
    if (values.some((v) => v < 0) || !values.some((v) => v > 0)) throw new DataError('A donut needs values of zero or more, not all zero.')
    if (slices.note) notes.push(slices.note)
    return { chart: { type, labels: slices.parts.map((p) => p.name), series: [{ name: column, values }] }, notes }
  }

  if (ys.length > MAX_SERIES) throw new DataError(`A chart takes at most ${MAX_SERIES} series.`)
  const folded = fold(parts, column, query, 'series')
  parts = folded.parts
  if (folded.note) notes.push(folded.note)
  return { chart: { type, labels, series: parts }, notes, ...(axis ? { x: axis } : {}) }
}

/** "data/outages.csv · 1,204 rows · read 14:32" under a card. */
export function sourceLine(data: Pick<BlockData, 'file' | 'sourceRows' | 'readAt' | 'ran'>) {
  const rows = `${data.sourceRows.toLocaleString('en-US')} ${data.sourceRows === 1 ? 'row' : 'rows'}`
  if (data.file === null) return `${rows} typed in the reply`
  const time = data.readAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (data.ran) return `${rows} · run ${time} · ${(data.ran.ms / 1000).toFixed(1)} s`
  return `${data.file} · ${rows} · read ${time}`
}
