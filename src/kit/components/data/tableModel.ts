// tk-table's data, without a page: reading the columns and rows a consumer gives into the
// shape the reply table model (chat/blocks/tableView.ts) works on, number formats, sort
// steps, heat shares and when the table turns into cards. Tested in test/kitData.test.ts.

import { formatValue, typeOfValues, type Value } from '../../../../shared/data/table'
import type { BlockData } from '../../../plugins/api'

export type ColumnType = 'text' | 'number' | 'date' | 'bool'
export type Align = 'left' | 'right' | 'center'

export interface TableColumn {
  key: string
  label: string
  /** Given, or worked out from the values. */
  type: ColumnType
  align: Align
  /** A CSS length for the heading ("120px", "20%"). */
  width?: string
  format?: string
  bar?: { max?: number; tone?: string }
  heat?: { low?: number; high?: number }
  /** What the column's tk-delta badges are given besides the value (`delta: true` gives {}). */
  delta?: { format?: string; good?: string; precision?: number }
  help?: string
  sortable: boolean
  /** Whether `type` was given (an inferred one is worked out again when rows change). */
  typed: boolean
  /** Whether `align` was given (numbers are put on the right otherwise). */
  aligned: boolean
}

export interface SortSpec {
  key: string
  dir: 'asc' | 'desc'
}

/** The rows in the reply model's shape, and the way back to the consumer's rows. */
export interface TableData {
  data: BlockData
  /** Where each row array came from in the rows given. */
  index: Map<Value[], number>
  /** The largest size of a column's numbers (bars), and their range (heat), by column. */
  ranges: { min: number; max: number; abs: number }[]
}

const TYPES = new Set<ColumnType>(['text', 'number', 'date', 'bool'])
const ALIGNS = new Set<Align>(['left', 'right', 'center'])
const LENGTH = /^\d+(\.\d+)?(px|%|ch|em|rem)?$/

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Strings or { key, label?, ... } objects → columns. Bad entries and repeated keys are dropped. */
export function normalizeColumns(raw: unknown): TableColumn[] {
  if (!Array.isArray(raw)) return []
  const out: TableColumn[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    let c: Record<string, unknown>
    if (typeof item === 'string' || typeof item === 'number') c = { key: String(item) }
    else if (item && typeof item === 'object' && !Array.isArray(item) && (typeof (item as { key?: unknown }).key === 'string' || typeof (item as { key?: unknown }).key === 'number')) c = item as Record<string, unknown>
    else continue
    const key = String(c.key)
    if (seen.has(key)) continue
    seen.add(key)
    const typed = TYPES.has(c.type as ColumnType)
    const type = typed ? (c.type as ColumnType) : 'text'
    const aligned = ALIGNS.has(c.align as Align)
    let width: string | undefined
    if (finite(c.width) && c.width > 0) width = `${c.width}px`
    else if (typeof c.width === 'string' && LENGTH.test(c.width.trim())) width = c.width.trim()
    const bar = c.bar === true ? {} : c.bar && typeof c.bar === 'object' ? (c.bar as Record<string, unknown>) : null
    const heat = c.heat === true ? {} : c.heat && typeof c.heat === 'object' ? (c.heat as Record<string, unknown>) : null
    const delta = c.delta === true ? {} : c.delta && typeof c.delta === 'object' ? (c.delta as Record<string, unknown>) : null
    out.push({
      key,
      label: c.label === undefined || c.label === null ? key : String(c.label),
      type,
      typed,
      aligned,
      align: aligned ? (c.align as Align) : type === 'number' ? 'right' : 'left',
      width,
      format: typeof c.format === 'string' && c.format ? c.format : undefined,
      bar: bar ? { max: finite(bar.max) && bar.max > 0 ? bar.max : undefined, tone: typeof bar.tone === 'string' ? bar.tone : undefined } : undefined,
      heat: heat ? { low: finite(heat.low) ? heat.low : undefined, high: finite(heat.high) ? heat.high : undefined } : undefined,
      delta: delta ? readDelta(delta) : undefined,
      help: typeof c.help === 'string' && c.help ? c.help : undefined,
      sortable: c.sortable !== false,
    })
  }
  return out
}

const DELTA_FORMATS = new Set(['number', 'percent', 'points'])
const DELTA_GOOD = new Set(['up', 'down', 'none'])

/** The tk-delta props a column may set; anything else is left out rather than warned about per cell. */
function readDelta(d: Record<string, unknown>): { format?: string; good?: string; precision?: number } {
  const out: { format?: string; good?: string; precision?: number } = {}
  if (DELTA_FORMATS.has(d.format as string)) out.format = d.format as string
  if (DELTA_GOOD.has(d.good as string)) out.good = d.good as string
  if (finite(d.precision)) out.precision = d.precision
  return out
}

/** A cheap fingerprint of the columns, so new but equal column objects don't rebuild the table. */
export function columnsKey(columns: TableColumn[]): string {
  return JSON.stringify(columns)
}

/**
 * One cell as the model keeps it: numbers, dates and yes/no where the column says so. A value
 * that can't be read as the column's type is kept as it is, so it is still shown.
 */
export function toValue(raw: unknown, type: ColumnType): Value {
  if (raw === null || raw === undefined) return null
  if (type === 'number') {
    if (typeof raw === 'number') return raw
    if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) return Number(raw)
  }
  if (type === 'date') {
    if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw
    if (typeof raw === 'string' || typeof raw === 'number') {
      const date = new Date(raw)
      if (!Number.isNaN(date.getTime())) return date
    }
  }
  if (type === 'bool') {
    if (typeof raw === 'boolean') return raw
    if (raw === 'true' || raw === 'false') return raw === 'true'
  }
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean' || raw instanceof Date) return raw
  // Lists and objects: shown as text, never as markup.
  try {
    return JSON.stringify(raw).slice(0, 500)
  } catch {
    return String(raw)
  }
}

/** A row as given (an object by column key, or an array in the columns' order) → values. */
function readRow(row: unknown, columns: TableColumn[]): unknown[] {
  if (Array.isArray(row)) return columns.map((_, i) => row[i])
  if (row && typeof row === 'object') return columns.map((c) => (row as Record<string, unknown>)[c.key])
  return columns.map((_, i) => (i === 0 ? row : undefined))
}

/**
 * Columns and rows → the reply model's data. Columns without a `type` get one from their
 * values (`typeOfValues`), so numbers sort as numbers; the inferred type is set on the
 * column itself, which is why `columns` should be freshly normalized for new rows.
 */
export function toTableData(columns: TableColumn[], rows: unknown[]): TableData {
  const raw = rows.map((row) => readRow(row, columns))
  for (const [i, c] of columns.entries()) {
    if (c.typed) continue
    // Only plain values tell a type: strings stay text even if they read as numbers.
    const sample: Value[] = []
    for (const r of raw) {
      const v = r[i]
      if (typeof v === 'number' || typeof v === 'boolean' || v instanceof Date || typeof v === 'string') sample.push(v)
      if (sample.length >= 200) break
    }
    c.type = typeOfValues(sample)
    if (!c.aligned) c.align = c.type === 'number' ? 'right' : 'left'
  }
  const index = new Map<Value[], number>()
  const values = raw.map((r, n) => {
    const row = columns.map((c, i) => toValue(r[i], c.type))
    index.set(row, n)
    return row
  })
  const ranges = columns.map((_, i) => {
    let min = Infinity
    let max = -Infinity
    let abs = 0
    for (const row of values) {
      const v = row[i]
      if (!finite(v)) continue
      if (v < min) min = v
      if (v > max) max = v
      if (Math.abs(v) > abs) abs = Math.abs(v)
    }
    return min === Infinity ? { min: 0, max: 0, abs: 0 } : { min, max, abs }
  })
  return {
    data: { columns: columns.map((c) => ({ name: c.key, type: c.type })), rows: values, sourceRows: values.length, file: null, readAt: new Date(0), options: {} },
    index,
    ranges,
  }
}

// ---- numbers ----------------------------------------------------------------------

const formats = new Map<string, Intl.NumberFormat>()

/** Intl formats are slow to make and fast to use: one per format, for the window's life. */
function numberFormat(name: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  let f = formats.get(name)
  if (!f) {
    // en-US, as Tinkr's cards show numbers.
    f = new Intl.NumberFormat('en-US', options)
    formats.set(name, f)
  }
  return f
}

const digits = (text: string | undefined, fallback: number) => {
  const n = Number(text)
  return Number.isInteger(n) ? Math.min(10, Math.max(0, n)) : fallback
}

/**
 * A cell as text. Formats for numbers: `int` (1,235), `float:N` (N decimals), `percent:N`
 * (a fraction: 0.25 → 25%), `compact` (1.2K). Anything else is a reply table format
 * ("$0,0.00", "0 ms", "yyyy-MM-dd"); no format shows the value as reply tables do.
 */
export function formatCell(value: Value | undefined, format?: string): string {
  if (value === null || value === undefined) return ''
  if (format && finite(value)) {
    const [name, arg] = format.split(':')
    if (name === 'int') return numberFormat('int', { maximumFractionDigits: 0 }).format(value)
    if (name === 'float') {
      const n = digits(arg, 2)
      return numberFormat(`float:${n}`, { minimumFractionDigits: n, maximumFractionDigits: n }).format(value)
    }
    if (name === 'percent') {
      const n = digits(arg, 0)
      return numberFormat(`percent:${n}`, { style: 'percent', minimumFractionDigits: n, maximumFractionDigits: n }).format(value)
    }
    if (name === 'compact') return numberFormat('compact', { notation: 'compact', maximumFractionDigits: 1 }).format(value)
  }
  return formatValue(value, format)
}

// ---- sorting, heat, cards ---------------------------------------------------------

/** A `sort` prop → a sort on a known, sortable column, or null. */
export function readSort(raw: unknown, columns: TableColumn[]): SortSpec | null {
  if (!raw || typeof raw !== 'object') return null
  const { key, dir } = raw as { key?: unknown; dir?: unknown }
  const column = columns.find((c) => c.key === String(key))
  if (!column) return null
  return { key: column.key, dir: dir === 'desc' ? 'desc' : 'asc' }
}

export const sameSort = (a: SortSpec | null, b: SortSpec | null) => a === b || (!!a && !!b && a.key === b.key && a.dir === b.dir)

/** Pressing a heading: a new column sorts up, the same one turns round. */
export function nextSort(current: SortSpec | null, key: string): SortSpec {
  if (current?.key === key) return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
  return { key, dir: 'asc' }
}

/** Where `value` sits between `low` and `high`, from 0 to 1 (0 when there is no range). */
export function heatShare(value: number, low: number, high: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(low) || !Number.isFinite(high) || high <= low) return 0
  return Math.min(1, Math.max(0, (value - low) / (high - low)))
}

/** Rows become cards when the table is narrower than `below` (0 never). An unmeasured table (0 wide) stays a table. */
export const cardsMode = (width: number, below: number) => below > 0 && width > 0 && width < below

/** "26–50 of 60". */
export function rangeText(first: number, shown: number, matching: number): string {
  if (!matching) return '0 rows'
  const f = (n: number) => n.toLocaleString('en-US')
  return `${f(first)}–${f(first + shown - 1)} of ${f(matching)}`
}
