// The steps that reshape a card's rows beyond filtering and totals: extra typed rows, a
// second file matched in, values and columns renamed, a column spread into columns, and
// running totals, ranks and differences. All pure; query.ts says when each runs.

import { checkSize, columnIndex, compareValues, DataError, DATA_LIMITS, formatValue, noColumn, typeOfValues, type Column, type Table, type Value } from './table'

export interface Join {
  file: string
  /** The column to match here, and in the other file. */
  left: string
  right: string
}

export interface Pair {
  from: string
  to: string
}

export interface Running {
  kind: 'running' | 'rank' | 'change'
  column: string
  name: string
  /** A rank counts from the highest unless this says otherwise. */
  ascending: boolean
}

const MAX_PIVOT = 50

const at = (columns: Column[], name: string) => {
  const i = columnIndex(columns, name)
  if (i < 0) throw noColumn(name, columns)
  return i
}

/** Typed text as a cell of a column of this type; text that doesn't fit stays text. */
function cell(text: string, type: Column['type']): Value {
  if (text === '') return null
  if (type === 'number' && Number.isFinite(Number(text))) return Number(text)
  if (type === 'date' && /^\d{4}-\d{2}-\d{2}/.test(text)) {
    const date = new Date(text.length > 10 ? `${text.replace(' ', 'T')}Z` : text)
    if (!Number.isNaN(date.getTime())) return date
  }
  if (type === 'bool' && /^(yes|no|true|false)$/i.test(text)) return /^(yes|true)$/i.test(text)
  return text
}

/** Types again, after values were put in or changed. */
const retyped = (columns: Column[], rows: Value[][]) => columns.map((c, i) => ({ ...c, type: typeOfValues(rows.map((r) => r[i]!)) }))

export function addRows(table: Table, added: Pair[][]): Table {
  if (!added.length) return table
  const made = added.map((pairs) => {
    const row: Value[] = table.columns.map(() => null)
    for (const { from, to } of pairs) {
      const i = at(table.columns, from)
      row[i] = cell(to, table.columns[i]!.type)
    }
    return row
  })
  const rows = [...table.rows, ...made]
  checkSize(table.columns.length, rows.length)
  return { columns: retyped(table.columns, rows), rows }
}

/** Every row here, with the matching rows of the other table beside it. */
export function joinTable(table: Table, other: Table, { file, left, right }: Join): Table {
  const mine = at(table.columns, left)
  const theirs = at(other.columns, right)
  const byKey = new Map<string, Value[][]>()
  for (const row of other.rows) {
    const key = formatValue(row[theirs]!)
    const found = byKey.get(key)
    if (found) found.push(row)
    else byKey.set(key, [row])
  }
  const keep = other.columns.map((_, i) => i).filter((i) => i !== theirs)
  const stem = file.replace(/^.*[\\/]/, '').replace(/\.[a-z]+$/i, '')
  const columns = [
    ...table.columns,
    ...keep.map((i) => {
      const c = other.columns[i]!
      return columnIndex(table.columns, c.name) < 0 ? c : { ...c, name: `${stem} ${c.name}` }
    }),
  ]
  const none: Value[] = keep.map(() => null)
  const rows: Value[][] = []
  for (const row of table.rows) {
    const matches = row[mine] === null ? undefined : byKey.get(formatValue(row[mine]!))
    if (!matches) rows.push([...row, ...none])
    else for (const match of matches) rows.push([...row, ...keep.map((i) => match[i]!)])
    if (rows.length > DATA_LIMITS.rows) break
  }
  checkSize(columns.length, rows.length)
  return { columns, rows }
}

export function replaceValues(table: Table, replace: { column: string; pairs: Pair[] }[]): Table {
  let { columns, rows } = table
  for (const { column, pairs } of replace) {
    const i = at(columns, column)
    const to = new Map(pairs.map((p) => [p.from, p.to]))
    rows = rows.map((row) => {
      const next = to.get(formatValue(row[i]!))
      return next === undefined ? row : row.map((v, c) => (c === i ? cell(next, columns[i]!.type) : v))
    })
    columns = retyped(columns, rows)
  }
  return { columns, rows }
}

/**
 * Spread the column at `keys - 1` of a grouped table into columns: its first `keys - 1`
 * columns name the rows, and the totals after it fill the cells.
 */
export function pivotTable(table: Table, keys: number): Table {
  const spread = keys - 1
  const totals = table.columns.slice(keys)
  const seen = new Map<string, Value>()
  for (const row of table.rows) seen.set(formatValue(row[spread]!) || '(none)', row[spread]!)
  if (seen.size > MAX_PIVOT) throw new DataError(`"pivot:" would make ${seen.size} columns; at most ${MAX_PIVOT}.`)
  const across = [...seen].sort(([, a], [, b]) => compareValues(a, b)).map(([name]) => name)
  const names = [...table.columns.slice(0, spread).map((c) => c.name), ...across.flatMap((v) => totals.map((t) => (totals.length > 1 ? `${v} ${t.name}` : v)))]
  const twice = names.find((n, i) => names.indexOf(n) !== i)
  if (twice !== undefined) throw new DataError(`"pivot:" would make two columns called "${twice}".`)
  const made = new Map<string, Value[]>()
  for (const row of table.rows) {
    const head = row.slice(0, spread)
    const id = JSON.stringify(head)
    let out = made.get(id)
    if (!out) made.set(id, (out = [...head, ...Array<Value>(across.length * totals.length).fill(null)]))
    const start = spread + across.indexOf(formatValue(row[spread]!) || '(none)') * totals.length
    totals.forEach((_, t) => (out![start + t] = row[keys + t]!))
  }
  const rows = [...made.values()]
  checkSize(names.length, rows.length)
  return { columns: retyped(names.map((name) => ({ name, type: 'text' as const })), rows), rows }
}

/** A running total, rank or difference, added as a column, reading the rows as they are ordered. */
export function addRunning(table: Table, step: Running): Table {
  const i = at(table.columns, step.column)
  if (step.kind !== 'rank' && table.columns[i]!.type !== 'number') throw new DataError(`"${step.kind}:" needs numbers, and \`${table.columns[i]!.name}\` isn't a number column.`)
  if (columnIndex(table.columns, step.name) >= 0) throw new DataError(`There is already a column called "${step.name}". Name this one with "as".`)
  let values: Value[]
  if (step.kind === 'rank') {
    const sorted = table.rows.map((r) => r[i]!).filter((v) => v !== null)
    sorted.sort((a, b) => compareValues(a, b) * (step.ascending ? 1 : -1))
    // Equal values share a rank.
    const place = new Map<string, number>()
    sorted.forEach((v, n) => {
      if (!place.has(formatValue(v))) place.set(formatValue(v), n + 1)
    })
    values = table.rows.map((r) => (r[i] === null ? null : place.get(formatValue(r[i]!))!))
  } else {
    let sum = 0
    let before: number | null = null
    // Adding decimals leaves crumbs (0.30000000000000004), which twelve digits drop.
    const tidy = (n: number) => Number(n.toPrecision(12))
    values = table.rows.map((r) => {
      const v = r[i] as number | null
      if (step.kind === 'running') return v === null ? tidy(sum) : tidy((sum += v))
      const change = v === null || before === null ? null : tidy(v - before)
      before = v
      return change
    })
  }
  const columns: Column[] = [...table.columns, { name: step.name, type: 'number' }]
  checkSize(columns.length, table.rows.length)
  return { columns, rows: table.rows.map((r, n) => [...r, values[n]!]) }
}

export function renameColumns(columns: Column[], rename: Pair[]): Column[] {
  const out = [...columns]
  for (const { from, to } of rename) {
    const i = at(columns, from)
    out[i] = { ...out[i]!, name: to }
  }
  const names = out.map((c) => c.name)
  const twice = names.find((n, i) => names.indexOf(n) !== i)
  if (twice !== undefined) throw new DataError(`Two columns would be called "${twice}".`)
  return out
}

export function formatColumns(columns: Column[], format: Pair[]): Column[] {
  const out = [...columns]
  for (const { from, to } of format) {
    const i = at(columns, from)
    out[i] = { ...out[i]!, format: to }
  }
  return out
}
