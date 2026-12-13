// What a `table` block shows of its rows: filtered, sorted, folded under headings, one
// page at a time, with totals. Pure; dataBlocks.ts draws it.

import { columnIndex, compareValues, formatValue, noColumn, DataError } from '../../../shared/data/table'
import type { BlockData } from '../../plugins/api'

export const PAGE_ROWS = 25
const MAX_HEADINGS = 100

export interface TableState {
  filter: string
  sort: { column: number; descending: boolean } | null
  page: number
  /** The column whose values the rows are folded under; absent or -1 for none. */
  group?: number
  /** Headings the user opened or closed, by their text. */
  open?: Map<string, boolean>
}

type Row = BlockData['rows'][number]

export interface Heading {
  /** The value the rows share, as text. */
  key: string
  count: number
  open: boolean
  totals: (number | null)[]
  /** Shown again at the top of a page that starts in the middle of its rows. */
  continued?: boolean
}

export type TableLine = { heading: Heading; row?: never } | { row: Row; heading?: never }

export interface TableView {
  /** The rows of this page. */
  rows: BlockData['rows']
  /** The page as it is drawn: the rows, with the headings when they are grouped. */
  lines: TableLine[]
  /** Every matching row in the order shown, on this page or not. */
  all: BlockData['rows']
  /** Headings there are, or 0 when not grouped. */
  groups: number
  page: number
  pages: number
  /** Rows that match the filter, and where this page starts among them (from 1). */
  matching: number
  first: number
  /** A total under each column asked for, of every matching row. */
  totals: (number | null)[] | null
}

/** The columns named on a `totals:` line. */
export function totalColumns(data: BlockData): number[] {
  const names = data.options.totals?.split(',').map((s) => s.trim()).filter(Boolean) ?? []
  return names.map((name) => {
    const i = columnIndex(data.columns, name)
    if (i < 0) throw noColumn(name, data.columns)
    if (data.columns[i]!.type !== 'number') throw new DataError(`"${name}" isn't a number column, so it has no total.`)
    return i
  })
}

export function pageSize(data: BlockData) {
  const asked = Number(data.options.page ?? PAGE_ROWS)
  return Number.isInteger(asked) && asked > 0 ? Math.min(asked, 200) : PAGE_ROWS
}

/** The columns worth grouping by: some values are shared, and there aren't too many. */
export function groupChoices(data: BlockData): number[] {
  return data.columns.flatMap((_, i) => {
    const values = new Set(data.rows.map((row) => formatValue(row[i]!)))
    return values.size > 1 && values.size < data.rows.length && values.size <= MAX_HEADINGS ? [i] : []
  })
}

/** The column named on a `rowgroups:` line, or -1. */
export function groupColumn(data: BlockData): number {
  const name = data.options.rowgroups?.trim()
  if (!name) return -1
  const i = columnIndex(data.columns, name)
  if (i < 0) throw noColumn(name, data.columns)
  return i
}

const sumOf = (rows: Row[], totals: number[], columns: number) =>
  Array.from({ length: columns }, (_, i) => (totals.includes(i) ? rows.reduce((total, row) => total + ((row[i] as number | null) ?? 0), 0) : null))

/** `size` is the rows of a page: the block's `page:` line unless given (tk-table gives its own). */
export function tableView(data: BlockData, state: TableState, totals: number[] = [], size = pageSize(data)): TableView {
  const wanted = state.filter.trim().toLowerCase()
  let rows = wanted ? data.rows.filter((row) => row.some((v) => formatValue(v).toLowerCase().includes(wanted))) : data.rows
  const sum = totals.length ? sumOf(rows, totals, data.columns.length) : null
  if (state.sort) {
    const { column, descending } = state.sort
    rows = [...rows].sort((a, b) => {
      const [x, y] = [a[column]!, b[column]!]
      // Missing values stay last in both directions.
      return x === null || y === null ? compareValues(x, y) : compareValues(x, y) * (descending ? -1 : 1)
    })
  }
  const group = state.group ?? -1
  let lines: TableLine[] = rows.map((row) => ({ row }))
  let all = rows
  let groups = 0
  if (group >= 0 && rows.length) {
    const made = new Map<string, { value: Row[number]; rows: Row[] }>()
    for (const row of rows) {
      const key = formatValue(row[group]!) || '(none)'
      let found = made.get(key)
      if (!found) made.set(key, (found = { value: row[group]!, rows: [] }))
      found.rows.push(row)
    }
    const entries = [...made].map(([key, g]) => ({ key, ...g, totals: sumOf(g.rows, totals, data.columns.length) }))
    // Sorted by a column that has a total, the headings go by their totals.
    const by = state.sort && totals.includes(state.sort.column) ? state.sort.column : null
    const down = state.sort && (by !== null || state.sort.column === group) && state.sort.descending ? -1 : 1
    entries.sort((a, b) => (by !== null ? (a.totals[by]! - b.totals[by]!) * down : a.value === null || b.value === null ? compareValues(a.value, b.value) : compareValues(a.value, b.value) * down))
    groups = entries.length
    all = entries.flatMap((g) => g.rows)
    // Everything open when it all fits (or is being searched); else just the first.
    const fits = rows.length + entries.length <= size || wanted !== ''
    lines = entries.flatMap((g, i) => {
      const open = state.open?.get(g.key) ?? (fits || i === 0)
      return [{ heading: { key: g.key, count: g.rows.length, open, totals: g.totals } }, ...(open ? g.rows.map((row) => ({ row })) : [])]
    })
  }
  const pages = Math.max(1, Math.ceil(lines.length / size))
  const page = Math.min(Math.max(0, state.page), pages - 1)
  let shown = lines.slice(page * size, (page + 1) * size)
  if (groups && shown[0]?.row) {
    const before = lines.slice(0, page * size).findLast((line) => line.heading)
    if (before?.heading) shown = [{ heading: { ...before.heading, continued: true } }, ...shown]
  }
  return {
    rows: shown.flatMap((line) => (line.row ? [line.row] : [])),
    lines: shown,
    all,
    groups,
    page,
    pages,
    matching: rows.length,
    first: rows.length ? page * size + 1 : 0,
    totals: sum,
  }
}

/** Room for a note to the agent (`MAX_CARD_NOTE`), less a closing remark. */
const NOTE_ROOM = 920

/** What "Tell the agent" says about the picked rows. Rows that don't fit are counted. */
export function pickedText(data: BlockData, rows: Row[]) {
  let text = `Picked ${rows.length === 1 ? '1 row' : `${rows.length} rows`}.`
  let listed = 0
  for (const row of rows) {
    const one = data.columns.map((c, i) => `${c.name}: ${formatValue(row[i]!) || '(none)'}`).join(', ')
    if (text.length + one.length + 3 > NOTE_ROOM) break
    text += `${listed ? ' |' : ''} ${one}`
    listed++
  }
  if (listed < rows.length) text += ` (${listed ? `${rows.length - listed} more picked rows` : 'the rows are'} too long to list here)`
  return text
}
