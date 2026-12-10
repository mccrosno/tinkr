// The steps of a data card: where the rows come from and what to do with them. The steps
// always run in the same order, whatever order they're written in:
// where, derive, group and value, sort, limit, columns.

import { compile } from './expression'
import { readDelimited } from './read'
import { unquote } from './sources'
import { checkSize, columnIndex, compareValues, DataError, DATA_LIMITS, noColumn, typeOfValues, type Table, type Value } from './table'

export interface Named {
  expression: string
  name: string
}

export interface Query {
  /** A file in the chat's folder, or null for rows typed in the fence. */
  from: string | null
  /** The typed rows (CSV with a header line), when there is no file. */
  rows: string | null
  /** The SQL for a database connection (`from: db:<name>`), as written. */
  query?: string
  where: string[]
  derive: Named[]
  group: Named[]
  value: Named[]
  sort: { column: string; descending: boolean }[]
  limit: number | null
  columns: string[]
}

const STEPS = ['from', 'rows', 'query', 'where', 'derive', 'group', 'value', 'sort', 'limit', 'columns']

/** Split at commas that aren't inside brackets or quotes. */
export function splitList(text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote = ''
  let part = ''
  for (const c of text) {
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'" || c === '`') quote = c
    else if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (c === ',' && depth === 0) {
      parts.push(part.trim())
      part = ''
      continue
    }
    part += c
  }
  parts.push(part.trim())
  return parts.filter(Boolean)
}

/** `expression as name`; without a name the expression is the name. */
function named(item: string): Named {
  const m = /^(.*\S)\s+as\s+("[^"]*"|'[^']*'|`[^`]*`|\[[^\]]*\]|[^\s"'`()]+)$/i.exec(item)
  return m ? { expression: m[1]!, name: unquote(m[2]!) } : { expression: item, name: unquote(item) }
}

export interface Fence {
  query: Query
  /** The card's own lines, such as `type:` in a chart. */
  options: Record<string, string>
}

/**
 * Read a card's text: `name: value` lines, with `options` the names this card has besides
 * the steps. `rows:` on its own line takes everything after it as CSV.
 */
export function parseFence(source: string, options: string[] = []): Fence {
  const query: Query = { from: null, rows: null, where: [], derive: [], group: [], value: [], sort: [], limit: null, columns: [] }
  const own: Record<string, string> = {}
  const all = source.split('\n')
  for (let i = 0; i < all.length; i++) {
    const line = all[i]!.trim()
    if (!line) continue
    const m = /^([a-z]+)\s*:\s*(.*)$/i.exec(line)
    if (!m) throw new DataError(`"${line}" isn't "name: value".`)
    const key = m[1]!.toLowerCase()
    const rest = m[2]!.trim()
    if (options.includes(key)) {
      own[key] = rest
      continue
    }
    if (!STEPS.includes(key)) throw new DataError(`"${key}:" isn't something this block takes. It takes: ${[...STEPS, ...options].join(', ')}.`)
    if (key === 'rows') {
      if (rest) throw new DataError('Put the rows on the lines after "rows:", with the column names first.')
      query.rows = all.slice(i + 1).join('\n').trim()
      break
    }
    // SQL runs over several lines, so like the rows it takes the rest of the block.
    if (key === 'query') {
      query.query = [rest, ...all.slice(i + 1)].join('\n').trim()
      if (!query.query) throw new DataError('Put the SQL after "query:".')
      break
    }
    if (!rest) throw new DataError(`"${key}:" has nothing after it.`)
    if (key === 'from') query.from = unquote(rest)
    else if (key === 'where') query.where.push(rest)
    else if (key === 'derive') {
      for (const item of splitList(rest)) {
        const d = /^([^=<>!]+?)\s*=(?!=)\s*(.+)$/.exec(item)
        if (!d) throw new DataError(`"derive:" is "name = expression", not "${item}".`)
        query.derive.push({ name: unquote(d[1]!), expression: d[2]! })
      }
    } else if (key === 'group') query.group.push(...splitList(rest).map(named))
    else if (key === 'value') query.value.push(...splitList(rest).map(named))
    else if (key === 'sort') {
      for (const item of splitList(rest)) {
        const s = /^(.*?)(?:\s+(asc|desc))?$/i.exec(item)!
        query.sort.push({ column: unquote(s[1]!), descending: s[2]?.toLowerCase() === 'desc' })
      }
    } else if (key === 'limit') {
      const n = Number(rest)
      if (!Number.isInteger(n) || n < 1) throw new DataError(`"limit:" takes a whole number above zero, not "${rest}".`)
      query.limit = n
    } else query.columns.push(...splitList(rest).map(unquote))
  }
  if (query.from !== null && query.rows !== null) throw new DataError('Use "from:" or "rows:", not both.')
  if (query.from === null && query.rows === null) throw new DataError('Say where the data is: "from: file.csv", or "rows:" followed by CSV.')
  return { query, options: own }
}

/** The table typed into a fence. */
export function typedRows(query: Query): Table {
  if (!query.rows) throw new DataError('There are no rows after "rows:".')
  return readDelimited(query.rows, 'auto')
}

export interface Result extends Table {
  /** Rows in the source, before any step. */
  sourceRows: number
}

export function runQuery(source: Table, query: Query): Result {
  let columns = [...source.columns]
  let rows = source.rows

  if (query.where.length) {
    const tests = query.where.map((w) => compile(w, columns))
    rows = rows.filter((row) => tests.every((t) => {
      const v = t.row(row)
      return v !== null && v !== false && v !== 0 && v !== ''
    }))
  }

  for (const { name, expression } of query.derive) {
    const work = compile(expression, columns)
    const values = rows.map((row) => work.row(row))
    const at = columnIndex(columns, name)
    const column = { name, type: typeOfValues(values) }
    if (at >= 0) {
      columns = columns.map((c, i) => (i === at ? column : c))
      rows = rows.map((row, r) => row.map((v, i) => (i === at ? values[r]! : v)))
    } else {
      columns = [...columns, column]
      rows = rows.map((row, r) => [...row, values[r]!])
    }
    checkSize(columns.length, rows.length)
  }

  if (query.group.length || query.value.length) {
    const keys = query.group.map((g) => compile(g.expression, columns))
    const totals = (query.value.length ? query.value : [{ expression: 'count()', name: 'count' }]).map((v) => ({ name: v.name, work: compile(v.expression, columns, { totals: true }) }))
    const groups = new Map<string, { key: Value[]; rows: Value[][] }>()
    for (const row of rows) {
      const key = keys.map((k) => k.row(row))
      const id = JSON.stringify(key)
      let group = groups.get(id)
      if (!group) {
        if (groups.size >= DATA_LIMITS.groups) throw new DataError(`Grouping makes more than ${DATA_LIMITS.groups} groups. Group by something with fewer values.`)
        groups.set(id, (group = { key, rows: [] }))
      }
      group.rows.push(row)
    }
    // Totals of nothing are still totals: a count of 0.
    if (!groups.size && !keys.length) groups.set('[]', { key: [], rows: [] })
    const made = [...groups.values()]
    // In the groups' own order, so months come out as months.
    made.sort((a, b) => a.key.reduce<number>((d, v, i) => d || compareValues(v, b.key[i]!), 0))
    rows = made.map((g) => [...g.key, ...totals.map((t) => t.work.group(g.rows))])
    const names = [...query.group.map((g) => g.name), ...totals.map((t) => t.name)]
    const twice = names.find((n, i) => names.indexOf(n) !== i)
    if (twice) throw new DataError(`Two result columns are called "${twice}". Name one with "as".`)
    columns = names.map((name, i) => ({ name, type: typeOfValues(rows.map((r) => r[i]!)) }))
  }

  const indexOf = (name: string) => {
    const i = columnIndex(columns, name)
    if (i < 0) throw noColumn(name, columns)
    return i
  }
  if (query.sort.length) {
    const by = query.sort.map((s) => ({ at: indexOf(s.column), down: s.descending }))
    rows = [...rows].sort((a, b) => {
      for (const { at, down } of by) {
        const [x, y] = [a[at]!, b[at]!]
        // Missing values stay last in both directions.
        const d = x === null || y === null ? compareValues(x, y) : compareValues(x, y) * (down ? -1 : 1)
        if (d) return d
      }
      return 0
    })
  }
  if (query.limit !== null) rows = rows.slice(0, query.limit)
  if (query.columns.length) {
    const keep = query.columns.map(indexOf)
    columns = keep.map((i) => columns[i]!)
    rows = rows.map((row) => keep.map((i) => row[i]!))
  }
  return { columns, rows, sourceRows: source.rows.length }
}
