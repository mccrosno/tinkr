// The chart components' data and arithmetic. Panels pass plain props
// ({ labels, series: [{ name, values }] }, a grid of numbers, a value of a maximum); this
// turns them into what Tinkr's reply chart engine works with and reuses the engine's maths:
// the value scale and ticks, stacking and shading (chat/blocks/chartModel.ts), the series
// colors, gap handling and the value axis' room (chat/blocks/chart.ts). No page here, so it
// is tested on its own (test/kitCharts.test.ts); the components draw what comes out.

import { changed, color, runsOf, tickWidth } from '../../../chat/blocks/chart'
import { inUnit, MAX_CELLS, shade, ticks, valueScale, type Scale } from '../../../chat/blocks/chartModel'
import { formatNumber } from '../../../chat/blocks/formula'
import { MAX_SERIES } from '../../../chat/blocks/parse'

// ---------------------------------------------------------------------------------
// Colors: always a theme token, never a color from the data
// ---------------------------------------------------------------------------------

/** The colors a series, a sparkline or a gauge may name. */
export const TONES = ['accent', 'muted', 'ok', 'warn', 'danger', 'chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'chart-6', 'chart-7', 'chart-8']

/** The ends a heatmap may shade between: the tones, and the two surfaces for "nothing". */
export const HEAT_COLORS = ['surface', 'surface-2', ...TONES]

/** A tone's CSS color. Only names from the lists above get here (props are enums). */
export function toneColor(tone: string) {
  return tone === 'muted' ? 'var(--tk-text-muted)' : `var(--tk-${tone})`
}

/**
 * CSS rules giving each tone its color, for a component's `[data-tone]` attribute. The
 * accent is left to the component's own rule, so its token (`--tk-<name>-color`) can change it.
 */
export function toneRules(selector: string, property: string) {
  return TONES.filter((tone) => tone !== 'accent')
    .map((tone) => `${selector}[data-tone='${tone}'] { ${property}: ${toneColor(tone)}; }`)
    .join('\n')
}

// ---------------------------------------------------------------------------------
// Labels and series → the engine's model
// ---------------------------------------------------------------------------------

/** A finite number, or null for anything else (a gap). */
export const numberOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** A finite number, or undefined: for optional props such as `yMin`. */
export const numberOrNone = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

const textOf = (v: unknown) => (v === null || v === undefined ? '' : String(v))

export interface SeriesData {
  name: string
  /** One per label; null is a gap. */
  values: (number | null)[]
  /** Drawn dashed: a baseline or a target. */
  dashed: boolean
  /** A tone from `TONES`, or null for the engine's color by position. */
  tone: string | null
}

/** The engine's `Chart` without its type: labels along x and the series over them. */
export interface ChartData {
  labels: string[]
  series: SeriesData[]
  /** Series past `MAX_SERIES` that were left out (their colors couldn't be told apart). */
  dropped: number
}

/**
 * `labels` and `series` props → the engine's model. Values that aren't finite numbers are
 * gaps; every series gets one value per label (padded with gaps or cut). Without labels the
 * points are numbered. Entries that aren't objects are dropped.
 */
export function chartData(rawLabels: unknown, rawSeries: unknown): ChartData {
  const given = Array.isArray(rawSeries) ? rawSeries.filter(isRecord) : []
  const all: SeriesData[] = given.map((o, n) => ({
    name: typeof o.name === 'string' || typeof o.name === 'number' ? String(o.name) : `Series ${n + 1}`,
    values: Array.isArray(o.values) ? o.values.map(numberOrNull) : [],
    dashed: o.dashed === true,
    tone: typeof o.tone === 'string' && TONES.includes(o.tone) ? o.tone : null,
  }))
  const series = all.slice(0, MAX_SERIES)
  const named = Array.isArray(rawLabels) ? rawLabels.map(textOf) : []
  const count = named.length || Math.max(0, ...series.map((s) => s.values.length))
  const labels = named.length ? named : Array.from({ length: count }, (_, i) => String(i + 1))
  for (const s of series) s.values = Array.from({ length: count }, (_, i) => s.values[i] ?? null)
  return { labels, series, dropped: all.length - series.length }
}

export const sameList = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]))

/** Same labels and series, value for value: a consumer passing equal new arrays redraws nothing. */
export function sameChartData(a: ChartData, b: ChartData) {
  return (
    sameList(a.labels, b.labels) &&
    a.series.length === b.series.length &&
    a.series.every((s, i) => {
      const t = b.series[i]!
      return s.name === t.name && s.dashed === t.dashed && s.tone === t.tone && sameList(s.values, t.values)
    })
  )
}

/** What the legend shows of the series; it is only rebuilt when this changes. */
export const legendKey = (data: ChartData) => JSON.stringify(data.series.map((s) => [s.name, s.dashed, s.tone]))

/** A series' color: its own tone, or the engine's (the accent alone, the chart colors in order). */
export function seriesColor(data: ChartData, i: number) {
  const tone = data.series[i]?.tone
  return tone ? toneColor(tone) : color(data, i)
}

// ---------------------------------------------------------------------------------
// The value axis and where things go
// ---------------------------------------------------------------------------------

/**
 * The engine's value scale, with ends a panel may fix. Without `min` and `max` it is the
 * reply charts' scale (round ticks, from zero when `zero`). A given end is the plot's edge
 * and the other is found from the data as usual; values past an end are drawn at it.
 */
export function yScale(values: number[], options: { zero: boolean; min?: number; max?: number }): Scale {
  const { min, max } = options
  if (min === undefined && max === undefined) return valueScale(values, { zero: options.zero })
  const known = options.zero ? [...values, 0] : values
  const found = known.length ? valueScale(known) : null
  let low = min ?? found?.low ?? 0
  let high = max ?? found?.high ?? low + 1
  // The data lies wholly past a fixed end: keep the fixed end and give the plot some height.
  if (!(high > low)) {
    if (min === undefined) low = high - (Math.abs(high) || 1)
    else high = low + (Math.abs(low) || 1)
  }
  const slack = (high - low) * 1e-9
  const marks = ticks(low, high).filter((t) => t >= low - slack && t <= high + slack)
  return { ticks: marks.length ? marks : [low, high], low, high, at: (v) => (v - low) / (high - low) }
}

export interface XYLayout {
  width: number
  height: number
  /** Where the plot starts, after the value axis' numbers. */
  left: number
  top: number
  bottom: number
  /** The room each label has along x. */
  band: number
  count: number
  x(i: number): number
  y(v: number): number
}

/** Above the plot, room for the top number; under it, for the labels. */
const PLOT_TOP = 8
const AXIS_ROOM = 22

/** Where a line or area chart's pieces go at a width: labels evenly spaced, as in reply charts. */
export function xyLayout(width: number, height: number, count: number, scale: Scale, unit: string): XYLayout {
  const left = tickWidth(scale, unit)
  const top = PLOT_TOP
  const bottom = Math.max(top + 16, height - AXIS_ROOM)
  const band = Math.max(0, width - left) / Math.max(1, count)
  const share = (v: number) => Math.min(1, Math.max(0, scale.at(v) ?? 0))
  return { width, height, left, top, bottom, band, count, x: (i) => left + band * (i + 0.5), y: (v) => top + (bottom - top) * (1 - share(v)) }
}

/** The label under a point `px` from the drawing's left edge, or -1 off the plot. */
export function indexAt(px: number, layout: XYLayout) {
  if (!layout.count || !(layout.band > 0) || px < layout.left || px > layout.width) return -1
  return Math.min(layout.count - 1, Math.max(0, Math.floor((px - layout.left) / layout.band)))
}

/** Coordinates to a tenth of a pixel: shorter paths, nothing visible lost. */
const at10 = (n: number) => Math.round(n * 10) / 10

export interface SeriesPaths {
  /** One path for the whole series; the pen lifts over gaps. */
  line: string
  /** The filled shape down to `base` (areas only), one path. */
  area: string
  /** Points with a gap on both sides: no line reaches them, so they get a dot. */
  alone: number[]
}

/**
 * A series as paths, with the engine's gap rule (`runsOf`): points where `keep` holds,
 * `top` where each sits, and for an area `base`, where its fill reaches down to.
 */
export function seriesPaths(count: number, keep: (i: number) => boolean, x: (i: number) => number, top: (i: number) => number, base?: (i: number) => number): SeriesPaths {
  const runs = runsOf(Array.from({ length: count }, (_, i) => i), keep)
  const through = (run: number[]) => run.map((i, k) => `${k ? 'L' : 'M'}${at10(x(i))} ${at10(top(i))}`).join('')
  const line = runs.map(through).join('')
  const area = base
    ? runs
        .filter((run) => run.length > 1)
        .map((run) => `${through(run)}${[...run].reverse().map((i) => `L${at10(x(i))} ${at10(base(i))}`).join('')}Z`)
        .join('')
    : ''
  return { line, area, alone: runs.filter((run) => run.length === 1).map((run) => run[0]!) }
}

export interface HoverRow {
  label: string
  value: string
  color?: string
}

/**
 * The hover card's rows at label `i`, as the reply charts write them: each shown series'
 * value with its unit, how far it moved from the label before, and a total when stacked.
 */
export function pointRows(data: ChartData, shown: number[], i: number, unit: string, stacked: boolean): HoverRow[] {
  const before = i > 0 ? i - 1 : undefined
  const rows: HoverRow[] = shown.map((s) => {
    const series = data.series[s]!
    const v = series.values[i] ?? null
    const value = v === null ? '–' : inUnit(formatNumber(v), unit)
    const moved = changed(v, before === undefined ? null : series.values[before], unit)
    return { label: series.name, value: moved && shown.length > 1 ? `${value} (${moved})` : value, color: seriesColor(data, s) }
  })
  if (before !== undefined && shown.length === 1) {
    const series = data.series[shown[0]!]!
    const moved = changed(series.values[i], series.values[before], unit)
    if (moved) rows.push({ label: 'change', value: moved })
  }
  if (stacked && shown.length > 1) {
    const total = shown.reduce((sum, s) => sum + (data.series[s]!.values[i] ?? 0), 0)
    rows.push({ label: 'Total', value: inUnit(formatNumber(total), unit) })
  }
  return rows
}

export interface Region {
  from: number
  to: number
  label: string
}

const MAX_REGIONS = 20

/**
 * `regions` → shaded ranges of labels. `from` and `to` are a label or its index (numbers
 * outside are brought in); ranges that name no label, or lie wholly outside, are dropped.
 */
export function regionsOf(raw: unknown, labels: string[]): Region[] {
  if (!Array.isArray(raw) || !labels.length) return []
  const last = labels.length - 1
  const place = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : typeof v === 'string' ? labels.indexOf(v) : Number.NaN)
  const out: Region[] = []
  for (const item of raw) {
    if (!isRecord(item)) continue
    const a = place(item.from)
    const b = item.to === undefined ? a : place(item.to)
    if (Number.isNaN(a) || Number.isNaN(b) || (typeof item.from === 'string' && a < 0) || (typeof item.to === 'string' && b < 0)) continue
    const [low, high] = a <= b ? [a, b] : [b, a]
    if (high < 0 || low > last) continue
    out.push({ from: Math.max(0, low), to: Math.min(last, high), label: textOf(item.label) })
    if (out.length === MAX_REGIONS) break
  }
  return out
}

export const sameRegions = (a: Region[], b: Region[]) => a.length === b.length && a.every((r, i) => r.from === b[i]!.from && r.to === b[i]!.to && r.label === b[i]!.label)

// ---------------------------------------------------------------------------------
// Sparkline
// ---------------------------------------------------------------------------------

/** The sparkline's drawing box is 100 wide, stretched to the element's width. */
export const SPARK_WIDTH = 100

export interface SparkShape {
  /** The line: one path, the pen lifted over gaps; a lone point is a tiny step so its round cap shows. */
  d: string
  /** The last value's place, for its dot. */
  last: { x: number; y: number } | null
  /** Where `baseline` is drawn across, if it is. */
  base: number | null
}

/** A sparkline's path in a box `SPARK_WIDTH` wide and `height` tall, scaled to its own values (and `baseline`). */
export function sparkShape(values: (number | null)[], height: number, baseline: number | null = null): SparkShape {
  const known = values.filter((v): v is number => v !== null)
  if (!known.length) return { d: '', last: null, base: null }
  const spread = baseline === null ? known : [...known, baseline]
  const low = spread.reduce((a, b) => Math.min(a, b))
  const high = spread.reduce((a, b) => Math.max(a, b))
  // Room for the dot's round cap at the top and bottom.
  const edge = 3
  const n = values.length
  const x = (i: number) => (n === 1 ? SPARK_WIDTH / 2 : (i / (n - 1)) * SPARK_WIDTH)
  const y = (v: number) => (high === low ? height / 2 : edge + (1 - (v - low) / (high - low)) * Math.max(0, height - edge * 2))
  const runs = runsOf(Array.from({ length: n }, (_, i) => i), (i) => values[i] !== null)
  const d = runs
    .map((run) => {
      const line = run.map((i, k) => `${k ? 'L' : 'M'}${at10(x(i))} ${at10(y(values[i]!))}`).join('')
      return run.length === 1 ? `${line}l0.01 0` : line
    })
    .join('')
  let lastAt = n - 1
  while (values[lastAt] === null) lastAt--
  return { d, last: { x: at10(x(lastAt)), y: at10(y(values[lastAt]!)) }, base: baseline === null ? null : at10(y(baseline)) }
}

// ---------------------------------------------------------------------------------
// Heatmap
// ---------------------------------------------------------------------------------

export interface HeatGrid {
  rows: string[]
  cols: string[]
  /** `cells[row][col]`; null is no value. */
  cells: (number | null)[][]
  low: number
  high: number
  /** Rows left out to stay within `MAX_CELLS` (the engine's limit). */
  dropped: number
  /** Some cell has no value. */
  gaps: boolean
}

/**
 * `rows`, `columns` and `values` props → a grid. Missing labels are numbered, short rows are
 * padded with gaps, and past `MAX_CELLS` cells the later rows are left out. `min` and `max`
 * fix the shading's ends; otherwise they are the data's.
 */
export function heatGrid(rawRows: unknown, rawCols: unknown, rawValues: unknown, min?: number, max?: number): HeatGrid {
  const values = Array.isArray(rawValues) ? rawValues.map((row) => (Array.isArray(row) ? row.map(numberOrNull) : [])) : []
  const rowNames = Array.isArray(rawRows) ? rawRows.map(textOf) : []
  const colNames = Array.isArray(rawCols) ? rawCols.map(textOf) : []
  const nx = Math.min(MAX_CELLS, Math.max(colNames.length, ...values.map((r) => r.length), 0))
  const wanted = Math.max(rowNames.length, values.length)
  const ny = nx ? Math.min(wanted, Math.max(1, Math.floor(MAX_CELLS / nx))) : 0
  const cells = Array.from({ length: ny }, (_, j) => Array.from({ length: nx }, (_, i) => values[j]?.[i] ?? null))
  let low = Infinity
  let high = -Infinity
  let gaps = false
  for (const row of cells) {
    for (const v of row) {
      if (v === null) gaps = true
      else {
        low = Math.min(low, v)
        high = Math.max(high, v)
      }
    }
  }
  if (low > high) [low, high] = [0, 0]
  return {
    rows: Array.from({ length: ny }, (_, j) => rowNames[j] ?? String(j + 1)),
    cols: Array.from({ length: nx }, (_, i) => colNames[i] ?? String(i + 1)),
    cells,
    low: min ?? low,
    high: max ?? high,
    dropped: wanted - ny,
    gaps,
  }
}

/** How much of the high color a cell takes, in percent: the engine's `shade`, kept in range when the ends are fixed. */
export const heatShade = (v: number, grid: HeatGrid) => Math.min(100, Math.max(12, shade(v, grid.low, grid.high)))

export interface HeatLayout {
  width: number
  height: number
  /** Where the cells start, after the row names. */
  left: number
  top: number
  bottom: number
  /** A cell's width and height. */
  wide: number
  tall: number
  nx: number
  ny: number
}

/** Below this many pixels a cell stops narrowing and the heatmap scrolls sideways. */
export const LEAST_CELL = 8

/** Where a heatmap's pieces go, as the reply heatmap places them. */
export function heatLayout(width: number, grid: HeatGrid, tall: number): HeatLayout {
  const nx = grid.cols.length
  const ny = grid.rows.length
  const longest = grid.rows.reduce((n, name) => Math.max(n, name.length), 0)
  const left = Math.min(width * 0.35, longest * 6.8 + 8)
  const wide = Math.max(0, width - left) / Math.max(1, nx)
  const top = 2
  const bottom = top + tall * ny
  return { width, height: bottom + 20, left, top, bottom, wide, tall, nx, ny }
}

/** The width a heatmap is drawn at in `room` pixels: wider when its cells would be too narrow. */
export const heatWidth = (room: number, grid: HeatGrid) => Math.max(room, Math.ceil(60 + grid.cols.length * LEAST_CELL))

/** The cell (numbered row by row) at a point in the drawing, or -1. */
export function cellAt(px: number, py: number, layout: HeatLayout) {
  if (!(layout.wide > 0)) return -1
  const i = Math.floor((px - layout.left) / layout.wide)
  const j = Math.floor((py - layout.top) / layout.tall)
  return i < 0 || j < 0 || i >= layout.nx || j >= layout.ny ? -1 : j * layout.nx + i
}

// ---------------------------------------------------------------------------------
// Ring gauge
// ---------------------------------------------------------------------------------

export interface RingShape {
  /** The circle's radius and the stroke's width, in pixels. */
  radius: number
  thickness: number
  /** The circle's length: the dash. */
  length: number
  /** How much of the dash is hidden: `length` at zero, 0 when full. */
  offset: number
  /** 0 to 1. */
  fraction: number
}

/** The ring for `value` of `max` in a box `size` pixels across. */
export function ringShape(value: number, max: number, size: number, thickness: number): RingShape {
  const t = Math.max(1, Math.min(thickness, size / 2 - 1))
  const radius = Math.max(0.5, (size - t) / 2)
  const length = 2 * Math.PI * radius
  const fraction = max > 0 && Number.isFinite(value) ? Math.min(1, Math.max(0, value / max)) : 0
  return { radius, thickness: t, length, offset: length * (1 - fraction), fraction }
}

/** "72%": what the gauge says when no label is given. */
export const percentText = (fraction: number) => `${Math.round(fraction * 100)}%`
