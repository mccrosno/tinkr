// The arithmetic behind the charts: the lines that change how a chart looks, scales and
// ticks, and the shapes of scatter plots, histograms and heatmaps. No page, so it's tested
// on its own; chart.ts draws what comes out.

import { columnIndex, compareValues, DataError, formatDate, formatValue, noColumn, type Value } from '../../../shared/data/table'
import type { BlockData } from '../../plugins/api'

export const BUILT_IN_CHART_NAMES = ['line', 'area', 'bar', 'stacked bar', 'horizontal bar', 'donut', 'scatter', 'histogram', 'heatmap']

/** The lines about how a chart looks, in both of its formats. */
export const LOOK_OPTIONS = ['panels', 'height', 'scale', 'unit', 'xtitle', 'ytitle', 'line', 'note', 'bins']

export const MAX_SCATTER = 2_000
export const MAX_CELLS = 2_000
export const MAX_BINS = 100
const MAX_GROUPS = 8

/** "Bar  Horizontal" and "horizontal bar" are one type. */
export function chartTypeName(raw: string) {
  const name = raw.trim().toLowerCase().replace(/\s+/g, ' ')
  return name === 'bar horizontal' ? 'horizontal bar' : name === 'bar stacked' ? 'stacked bar' : name
}

/**
 * Every line of each name, since `line:` and `note:` may be given more than once. Stops at
 * `rows:`, whose lines are data.
 */
export function optionLines(source: string, names: string[]) {
  const found: Record<string, string[]> = {}
  for (const line of source.split('\n')) {
    if (/^\s*rows\s*:\s*$/.test(line)) break
    const m = /^\s*([a-z]+)\s*:\s*(.*?)\s*$/i.exec(line)
    const name = m?.[1]!.toLowerCase()
    if (m && name && names.includes(name)) (found[name] ??= []).push(m[2]!)
  }
  return found
}

/**
 * "ms", or by column: "minutes m, cost $". A part that starts with a column's name is that
 * column's; any other part is for all of them.
 */
export function perColumn(text: string | undefined, names: string[]) {
  const own = new Map<string, string>()
  let all = ''
  for (const part of (text ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const name = [...names].sort((a, b) => b.length - a.length).find((n) => part.toLowerCase().startsWith(`${n.toLowerCase()} `))
    if (name === undefined) all = part
    else own.set(name, part.slice(name.length).trim())
  }
  /** `shared` false asks only for what was said of this column by name. */
  return (column: string, shared = true) => own.get(column) ?? (shared ? all : '')
}

/** A number with its unit: a currency sign goes in front, a word gets a space. */
export function inUnit(text: string, unit: string) {
  if (!unit || text === '–' || text === '') return text
  if (/^[$€£¥]$/.test(unit)) return text.startsWith('-') ? `-${unit}${text.slice(1)}` : `${unit}${text}`
  return /^\p{L}{3,}/u.test(unit) ? `${text} ${unit}` : `${text}${unit}`
}

export interface ReferenceLine {
  value: number
  label: string
  /** With `panels:`, the series it belongs to; all of them when absent. */
  column?: string
}

export interface Look {
  panels: boolean
  /** Pixels of plot, or null for the type's own. */
  height: number | null
  log: boolean
  unit: string | undefined
  xTitle: string
  yTitle: string
  lines: ReferenceLine[]
  /** Marks at a place on the x axis, written as the axis shows it. */
  notes: { x: string; label: string }[]
  bins: number | null
}

export function parseLook(found: Record<string, string[]>): Look {
  const last = (name: string) => found[name]?.at(-1) ?? ''
  const height = last('height').toLowerCase()
  let pixels: number | null = null
  if (height) {
    pixels = height === 'tall' ? 340 : Number(height.replace(/px$/, ''))
    if (!(pixels >= 120 && pixels <= 800)) throw new DataError(`"height:" takes "tall" or 120 to 800 (pixels), not "${height}".`)
  }
  const scale = last('scale').toLowerCase()
  if (scale && scale !== 'log' && scale !== 'linear') throw new DataError(`"scale:" is log or linear, not "${scale}".`)
  const bins = last('bins')
  if (bins && !(Number.isInteger(Number(bins)) && Number(bins) >= 1 && Number(bins) <= MAX_BINS)) throw new DataError(`"bins:" takes 1 to ${MAX_BINS}, not "${bins}".`)
  return {
    panels: /^(yes|true|on)$/i.test(last('panels')),
    height: pixels,
    log: scale === 'log',
    unit: last('unit') || undefined,
    xTitle: last('xtitle'),
    yTitle: last('ytitle'),
    lines: (found.line ?? []).map((text) => {
      const [at = '', label = '', column = ''] = text.split('|').map((s) => s.trim())
      const value = at === '' ? Number.NaN : Number(at.replaceAll(',', ''))
      if (!Number.isFinite(value)) throw new DataError(`"line:" is "number | label", not "${text}".`)
      return { value, label, ...(column ? { column } : {}) }
    }),
    notes: (found.note ?? []).map((text) => {
      const [x = '', ...label] = text.split('|').map((s) => s.trim())
      if (!x) throw new DataError(`"note:" is "x value | label", not "${text}".`)
      return { x, label: label.join(' | ') }
    }),
    bins: bins ? Number(bins) : null,
  }
}

// ---------------------------------------------------------------------------
// Scales
// ---------------------------------------------------------------------------

/** Round tick values covering `min` to `max`, about five of them. */
export function ticks(min: number, max: number) {
  const step = niceStep((max - min || 1) / 4)
  const first = Math.floor(min / step)
  const last = Math.max(first + 1, Math.ceil(max / step))
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)))
}

/** 1, 2, 2.5 or 5 times a power of ten, at least `rough`. */
export function niceStep(rough: number) {
  const unit = 10 ** Math.floor(Math.log10(rough))
  return unit * ([1, 2, 2.5, 5, 10].find((m) => m * unit >= rough) ?? 10)
}

export interface Scale {
  ticks: number[]
  low: number
  high: number
  /** 0 at the bottom of the scale to 1 at the top; null for a value it can't place. */
  at(value: number): number | null
}

/** `zero` keeps 0 on the scale (bars are read by their length). */
export function valueScale(values: number[], options: { log?: boolean; zero?: boolean } = {}): Scale {
  if (options.log) {
    const positive = values.filter((v) => v > 0)
    if (!positive.length) throw new DataError('A log scale needs values above zero.')
    const low = Math.floor(Math.log10(Math.min(...positive)) + 1e-9)
    const high = Math.max(low + 1, Math.ceil(Math.log10(Math.max(...positive)) - 1e-9))
    // Within one or two powers of ten, 2 and 5 are marked too.
    const steps = high - low <= 2 ? [1, 2, 5] : [1]
    const marks: number[] = []
    for (let p = low; p <= high; p++) for (const m of p === high ? [1] : steps) marks.push(Number((m * 10 ** p).toPrecision(12)))
    return { ticks: marks, low: 10 ** low, high: 10 ** high, at: (v) => (v > 0 ? (Math.log10(v) - low) / (high - low) : null) }
  }
  const least = values.length ? Math.min(...values) : 0
  const most = values.length ? Math.max(...values) : 0
  const marks = options.zero ? ticks(Math.min(0, least), Math.max(0, most)) : ticks(least, most)
  const [low, high] = [marks[0]!, marks.at(-1)!]
  return { ticks: marks, low, high, at: (v) => (v - low) / (high - low) }
}

const DAY = 86_400_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export interface Tick {
  at: number
  label: string
}

/** Marks for a date axis, in milliseconds: days, months or years, about `count` of them. */
export function dateTicks(min: number, max: number, count: number): Tick[] {
  const room = Math.max(2, count)
  const days = (max - min) / DAY
  if (days <= 2) {
    const step = [1, 2, 3, 6, 12, 24].find((h) => (days * 24) / h <= room) ?? 24
    const size = step * 3_600_000
    const out: Tick[] = []
    for (let t = Math.ceil(min / size) * size; t <= max; t += size) {
      const d = new Date(t)
      out.push({ at: t, label: d.getUTCHours() ? `${String(d.getUTCHours()).padStart(2, '0')}:00` : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` })
    }
    return out
  }
  const dayStep = [1, 2, 7, 14].find((s) => days / s <= room)
  if (dayStep) {
    const out: Tick[] = []
    for (let t = Math.ceil(min / DAY) * DAY; t <= max; t += dayStep * DAY) out.push({ at: t, label: `${new Date(t).getUTCDate()} ${MONTHS[new Date(t).getUTCMonth()]}` })
    return out
  }
  const months = days / 30.4
  const step = [1, 2, 3, 6, 12, 24, 60, 120, 240, 600, 1200].find((s) => months / s <= room) ?? 1200
  const start = new Date(min)
  const out: Tick[] = []
  const manyYears = new Date(min).getUTCFullYear() !== new Date(max).getUTCFullYear()
  for (let n = Math.ceil((start.getUTCFullYear() * 12 + start.getUTCMonth()) / step) * step; ; n += step) {
    const t = Date.UTC(Math.floor(n / 12), n % 12, 1)
    if (t > max) break
    if (t < min) continue
    const [year, month] = [Math.floor(n / 12), n % 12]
    out.push({ at: t, label: step >= 12 ? String(year) : manyYears && month === 0 ? String(year) : MONTHS[month]! })
  }
  return out
}

/** A number or date x axis: where each value goes (0 to 1) and what is marked. */
export function xScale(values: number[], date: boolean, count: number) {
  let low = Math.min(...values)
  let high = Math.max(...values)
  if (low === high) {
    low -= date ? DAY : 1
    high += date ? DAY : 1
  }
  const whole = !date && values.every(Number.isInteger)
  const marks: Tick[] = date
    ? dateTicks(low, high, count)
    : ticks(low, high)
        .filter((t) => t >= low && t <= high && (!whole || Number.isInteger(t)))
        .map((t) => ({ at: t, label: formatValue(t) }))
  return { low, high, marks, at: (v: number) => (v - low) / (high - low) }
}

/**
 * Each series on top of the ones before it: `[from, to]` at every x, or null where it has
 * no value. Values below zero stack downwards.
 */
export function stack(series: { values: (number | null)[] }[]) {
  const up: number[] = []
  const down: number[] = []
  return series.map((s) =>
    s.values.map((v, i): [number, number] | null => {
      if (v === null) return null
      const side = v >= 0 ? up : down
      const from = side[i] ?? 0
      side[i] = from + v
      return [from, from + v]
    }),
  )
}

// ---------------------------------------------------------------------------
// Scatter, histogram, heatmap
// ---------------------------------------------------------------------------

const indexOf = (data: BlockData, name: string) => {
  const i = columnIndex(data.columns, name)
  if (i < 0) throw noColumn(name, data.columns)
  return i
}

const label = (v: Value) => formatValue(v) || '(none)'
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

export interface Point {
  x: number
  y: number
  series: number
  row: Value[]
}

export interface Scatter {
  points: Point[]
  series: string[]
  xName: string
  yName: string
  xDate: boolean
  /** Columns that say which point it is, for the hover card. */
  about: number[]
  notes: string[]
}

const numeric = (type: string) => type === 'number' || type === 'date'

export function scatterFrom(data: BlockData): Scatter {
  const { columns, rows, options } = data
  const x = options.x ? indexOf(data, options.x) : columns.findIndex((c) => numeric(c.type))
  if (x < 0 || !numeric(columns[x]!.type)) throw new DataError(`A scatter chart needs numbers or dates on x:${x >= 0 ? `, and "${columns[x]!.name}" isn't` : ''}.`)
  const named = options.y?.split(',').map((s) => s.trim()).filter(Boolean)
  const color = options.color ? indexOf(data, options.color) : -1
  const ys = named ? named.map((n) => indexOf(data, n)) : [columns.findIndex((c, i) => c.type === 'number' && i !== x && i !== color)]
  if (ys.some((i) => i < 0 || columns[i]!.type !== 'number')) throw new DataError('A scatter chart needs a number column for y:.')
  if (color >= 0 && ys.length > 1) throw new DataError('A chart split by color: takes one y: column.')
  if (ys.length > MAX_GROUPS) throw new DataError(`A chart takes at most ${MAX_GROUPS} series.`)

  const notes: string[] = []
  const series: string[] = color >= 0 ? [] : ys.map((i) => columns[i]!.name)
  // Over eight colors can't be told apart. Points aren't added up, so any can share one.
  let names = new Map<string, number>()
  if (color >= 0) {
    const counts = new Map<string, number>()
    for (const row of rows) counts.set(label(row[color]!), (counts.get(label(row[color]!)) ?? 0) + 1)
    const all = [...counts.keys()]
    const kept = all.length <= MAX_GROUPS ? all : [...all].sort((a, b) => counts.get(b)! - counts.get(a)!).slice(0, MAX_GROUPS - 1)
    series.push(...all.filter((n) => kept.includes(n)))
    names = new Map(series.map((n, i) => [n, i]))
    if (all.length > kept.length) {
      series.push('Other')
      notes.push(`${all.length - kept.length} groups are shown together as "Other".`)
    }
  }

  const points: Point[] = []
  let missing = 0
  for (const row of rows) {
    ys.forEach((y, s) => {
      const at = row[x]
      const v = row[y]
      if (at === null || at === undefined || v === null || v === undefined) return void missing++
      points.push({ x: Number(at), y: v as number, series: color >= 0 ? (names.get(label(row[color]!)) ?? series.length - 1) : s, row })
    })
  }
  if (!points.length) throw new DataError('No rows are left to draw.')
  if (points.length > MAX_SCATTER) throw new DataError(`There are ${points.length.toLocaleString('en-US')} points; a scatter chart draws at most ${MAX_SCATTER.toLocaleString('en-US')}. Use where: or limit:.`)
  if (missing) notes.push(`${plural(missing, 'point')} with a missing value ${missing === 1 ? 'is' : 'are'} not drawn.`)
  points.sort((a, b) => a.x - b.x || a.y - b.y)
  const about = columns.flatMap((c, i) => (i !== x && !ys.includes(i) && (c.type !== 'number' || i === color) ? [i] : [])).slice(0, 3)
  return { points, series, xName: columns[x]!.name, yName: ys.length === 1 ? columns[ys[0]!]!.name : '', xDate: columns[x]!.type === 'date', about, notes }
}

export interface Histogram {
  name: string
  /** `counts.length + 1` edges. Each bin holds its lower edge; the last holds both. */
  edges: number[]
  counts: number[]
  total: number
  notes: string[]
}

export function histogramFrom(data: BlockData, bins: number | null = null): Histogram {
  const { columns, rows, options } = data
  const wanted = options.x ?? options.y
  const x = wanted ? indexOf(data, wanted) : columns.findIndex((c) => c.type === 'number')
  if (x < 0 || columns[x]!.type !== 'number') throw new DataError('A histogram needs a number column: name it with x:.')
  const values = rows.flatMap((r) => (typeof r[x] === 'number' ? [r[x] as number] : []))
  if (!values.length) throw new DataError('No rows are left to draw.')
  const min = values.reduce((a, b) => Math.min(a, b))
  const max = values.reduce((a, b) => Math.max(a, b))
  const clean = (n: number) => Number(n.toPrecision(12))
  let edges: number[]
  if (bins !== null) {
    const width = (max - min || 1) / bins
    edges = Array.from({ length: bins + 1 }, (_, i) => clean(min + i * width))
  } else {
    // Sturges' rule, then rounded to a readable width.
    const rough = (max - min || 1) / Math.min(30, Math.ceil(Math.log2(values.length)) + 1)
    const width = values.every(Number.isInteger) ? Math.max(1, Math.ceil(niceStep(rough))) : niceStep(rough)
    const first = Math.floor(min / width)
    const last = Math.max(first + 1, Math.ceil(max / width))
    edges = Array.from({ length: last - first + 1 }, (_, i) => clean((first + i) * width))
  }
  const counts = Array.from({ length: edges.length - 1 }, () => 0)
  for (const v of values) {
    let i = counts.length - 1
    while (i > 0 && v < edges[i]!) i--
    counts[i]!++
  }
  const missing = rows.length - values.length
  return { name: columns[x]!.name, edges, counts, total: values.length, notes: missing ? [`${plural(missing, 'row')} without a value ${missing === 1 ? 'is' : 'are'} left out.`] : [] }
}

export interface Heatmap {
  xs: string[]
  ys: string[]
  /** `cells[y][x]`; null is no value. */
  cells: (number | null)[][]
  xName: string
  yName: string
  valueName: string
  low: number
  high: number
}

/**
 * Two ways in. With `y:` (or two things grouped by), each row of the data is one cell:
 * `x:` along the bottom, `y:` down the side, `color:` the number that shades it. Otherwise
 * the first column is x and every number column is a row of cells.
 */
export function heatmapFrom(data: BlockData, grouped: string[] = []): Heatmap {
  const { columns, rows, options } = data
  if (!rows.length) throw new DataError('No rows are left to draw.')
  const long = options.y !== undefined || options.color !== undefined || grouped.length >= 2
  let xs: string[]
  let ys: string[]
  let cells: (number | null)[][]
  let names: [string, string, string]
  const x = options.x ? indexOf(data, options.x) : grouped[0] ? indexOf(data, grouped[0]) : 0

  if (long) {
    const side = options.y ? indexOf(data, options.y) : grouped[1] ? indexOf(data, grouped[1]) : columns.findIndex((c, i) => i !== x && c.type !== 'number')
    if (side < 0 || side === x) throw new DataError('A heatmap needs two columns for its sides: x: and y:.')
    const value = options.color ? indexOf(data, options.color) : columns.findIndex((c, i) => c.type === 'number' && i !== x && i !== side)
    if (value < 0 || columns[value]!.type !== 'number') throw new DataError('A heatmap needs a number to shade its cells by: color:, or value: count().')
    // Numbers and dates go by size (hour 2 before hour 10) whatever order the rows came in;
    // words stay as the data has them, so "Mon, Tue, Wed" isn't made alphabetical.
    const sides = (i: number) => {
      const seen = new Map<string, Value>()
      for (const row of rows) seen.set(label(row[i]!), row[i]!)
      const found = [...seen]
      if (columns[i]!.type !== 'text') found.sort(([, a], [, b]) => compareValues(a, b))
      return found.map(([name]) => name)
    }
    xs = sides(x)
    ys = sides(side)
    if (xs.length * ys.length > MAX_CELLS) throw new DataError(`That makes ${(xs.length * ys.length).toLocaleString('en-US')} cells; a heatmap draws at most ${MAX_CELLS.toLocaleString('en-US')}. Group by something with fewer values.`)
    cells = ys.map(() => xs.map(() => null))
    const filled = new Set<string>()
    for (const row of rows) {
      const [i, j] = [xs.indexOf(label(row[x]!)), ys.indexOf(label(row[side]!))]
      if (filled.has(`${i} ${j}`)) throw new DataError(`"${ys[j]}, ${xs[i]}" appears more than once. Add group: and value: to put its rows together.`)
      filled.add(`${i} ${j}`)
      cells[j]![i] = (row[value] as number | null) ?? null
    }
    names = [columns[x]!.name, columns[side]!.name, columns[value]!.name]
  } else {
    const across = columns.flatMap((c, i) => (i !== x && c.type === 'number' ? [i] : []))
    if (!across.length) throw new DataError('There is no number column to shade by. Add value: (for example value: count()).')
    xs = rows.map((r) => label(r[x]!))
    ys = across.map((i) => columns[i]!.name)
    if (xs.length * ys.length > MAX_CELLS) throw new DataError(`That makes ${(xs.length * ys.length).toLocaleString('en-US')} cells; a heatmap draws at most ${MAX_CELLS.toLocaleString('en-US')}.`)
    cells = across.map((i) => rows.map((r) => (r[i] as number | null) ?? null))
    names = [columns[x]!.name, '', 'value']
  }
  const all = cells.flat().filter((v): v is number => v !== null)
  if (!all.length) throw new DataError('There are no values to shade by.')
  return { xs, ys, cells, xName: names[0], yName: names[1], valueName: names[2], low: all.reduce((a, b) => Math.min(a, b)), high: all.reduce((a, b) => Math.max(a, b)) }
}

/** How much of the full color a cell takes, in percent. Even the lowest can be seen. */
export function shade(value: number, low: number, high: number) {
  return high === low ? 60 : Math.round(12 + (88 * (value - low)) / (high - low))
}

/** The x value a `note:` names, on a number or date axis; null if it isn't one. */
export function readX(text: string, date: boolean) {
  if (date) {
    const t = Date.parse(/^\d{4}-\d{2}(-\d{2})?$/.test(text) ? text : text.replace(' ', 'T') + 'Z')
    return Number.isNaN(t) ? null : t
  }
  const n = Number(text.replaceAll(',', ''))
  return text.trim() !== '' && Number.isFinite(n) ? n : null
}

/** A place on a number or date axis, for the hover card. */
export const xText = (v: number, date: boolean) => (date ? formatDate(new Date(v)) : formatValue(v))
