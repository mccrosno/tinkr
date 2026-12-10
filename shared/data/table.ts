// The data engine's table: named, typed columns and rows. Shared by the cards and the
// `query_data` tool. No dependencies and no access to files or the window, so it can be
// tested on its own and run in a worker.

export type ColumnType = 'text' | 'number' | 'date' | 'bool'

/** A cell. `null` is a missing value. A date without a time zone is kept as UTC. */
export type Value = string | number | boolean | Date | null

export interface Column {
  name: string
  type: ColumnType
}

export interface Table {
  columns: Column[]
  /** One array per row, in the columns' order. */
  rows: Value[][]
}

/** A mistake the card shows, or the agent reads. */
export class DataError extends Error {}

// A card that reaches one of these says so; nothing is ever cut off silently.
export const DATA_LIMITS = {
  fileBytes: 20 * 1024 * 1024,
  rows: 200_000,
  columns: 200,
  groups: 5_000,
  expressionDepth: 40,
  expressionChars: 1_000,
}

export function checkSize(columns: number, rows: number) {
  if (columns > DATA_LIMITS.columns) throw new DataError(`The data has ${columns} columns; at most ${DATA_LIMITS.columns} can be read.`)
  if (rows > DATA_LIMITS.rows) throw new DataError(`The data has more than ${DATA_LIMITS.rows.toLocaleString('en-US')} rows.`)
}

export function typeOfValues(values: Iterable<Value>): ColumnType {
  let type: ColumnType | undefined
  for (const v of values) {
    if (v === null) continue
    const own: ColumnType = typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'bool' : v instanceof Date ? 'date' : 'text'
    if (type && type !== own) return 'text'
    type = own
  }
  return type ?? 'text'
}

/** "2026-03-05", with " 14:30" when there is a time of day. */
export function formatDate(date: Date) {
  const iso = date.toISOString()
  return iso.slice(11, 19) === '00:00:00' ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)}`
}

/** A cell for the screen. Whole numbers under 10,000 have no separator, so years read as years. */
export function formatValue(value: Value): string {
  if (value === null) return ''
  if (value instanceof Date) return formatDate(value)
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (typeof value === 'string') return value
  if (!Number.isFinite(value)) return '–'
  if (Number.isInteger(value) && Math.abs(value) < 10_000) return String(value)
  return value.toLocaleString('en-US', { maximumFractionDigits: Math.abs(value) >= 100 ? 2 : 4 })
}

/** Order for sorting: missing values last, numbers and dates by size, text as a person reads it. */
export function compareValues(a: Value, b: Value): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  if (typeof a === 'string' || typeof b === 'string') return String(formatValue(a)).localeCompare(String(formatValue(b)), 'en', { numeric: true })
  return Number(a) - Number(b)
}

/** Find a column by name: as written, else the only one that differs just in capitals. */
export function columnIndex(columns: { name: string }[], name: string): number {
  const exact = columns.findIndex((c) => c.name === name)
  if (exact >= 0) return exact
  const lower = name.toLowerCase()
  const found = columns.flatMap((c, i) => (c.name.toLowerCase() === lower ? [i] : []))
  return found.length === 1 ? found[0]! : -1
}

export function noColumn(name: string, columns: { name: string }[]): DataError {
  const names = columns.map((c) => c.name)
  const shown = names.slice(0, 20).join(', ') + (names.length > 20 ? ', …' : '')
  return new DataError(`There is no column \`${name}\`. The columns are: ${shown}.`)
}
