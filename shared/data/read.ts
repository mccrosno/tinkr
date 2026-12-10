// Text to table: CSV, TSV, a JSON array of objects, and JSON Lines. Column types are
// worked out from the values: a column is a number (date, yes/no) only if every value that
// isn't missing reads as one.

import { checkSize, DataError, DATA_LIMITS, typeOfValues, type Column, type Table, type Value } from './table'

export type DataFormat = 'csv' | 'tsv' | 'json' | 'jsonl'

/** The format a file's name says it is, or null for a file that isn't a data file. */
export function formatOf(path: string): DataFormat | null {
  const ending = /\.(csv|tsv|json|jsonl|ndjson)$/i.exec(path)?.[1]?.toLowerCase()
  return ending === undefined ? null : ending === 'ndjson' ? 'jsonl' : (ending as DataFormat)
}

const MISSING = /^(|na|n\/a|null|nan)$/i
// A leading zero ("007", a postcode) keeps a value as text.
const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$|^-?\.\d+$/
const GROUPED = /^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/
const BOOL = /^(true|false|yes|no)$/i
// Year first only: "03/04/2026" means different days to different people.
const DATE = /^(\d{4})([-/])(\d{2})\2(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/

export function parseDate(text: string): Date | null {
  const m = DATE.exec(text.trim())
  if (!m) return null
  const [year, month, day, hour, minute, second] = [m[1], m[3], m[4], m[5] ?? 0, m[6] ?? 0, m[7] ?? 0].map(Number) as [number, number, number, number, number, number]
  const ms = Number((m[8] ?? '0').slice(0, 3).padEnd(3, '0'))
  let time = Date.UTC(year, month - 1, day, hour, minute, second, ms)
  // "2026-02-31" would otherwise become a day in March.
  const check = new Date(time)
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || hour > 23 || minute > 59) return null
  const zone = m[9]
  if (zone && zone !== 'Z') {
    const [h, min] = [Number(zone.slice(1, 3)), Number(zone.slice(-2))]
    time -= (zone[0] === '-' ? -1 : 1) * (h * 60 + min) * 60_000
  }
  return new Date(time)
}

/** Turn a column of raw text into one type. */
function typed(raw: (string | null)[]): { type: Column['type']; values: Value[] } {
  const given = raw.map((v) => (v === null || MISSING.test(v.trim()) ? null : v))
  const present = given.filter((v): v is string => v !== null).map((v) => v.trim())
  const all = (test: (v: string) => boolean) => present.length > 0 && present.every(test)
  if (all((v) => NUMBER.test(v) || GROUPED.test(v))) return { type: 'number', values: given.map((v) => (v === null ? null : Number(v.trim().replaceAll(',', '')))) }
  if (all((v) => BOOL.test(v))) return { type: 'bool', values: given.map((v) => (v === null ? null : /^(true|yes)$/i.test(v.trim()))) }
  if (all((v) => parseDate(v) !== null)) return { type: 'date', values: given.map((v) => (v === null ? null : parseDate(v))) }
  return { type: 'text', values: given }
}

/** Names that are all there and all different. */
function columnNames(header: string[]) {
  const seen = new Set<string>()
  return header.map((h, i) => {
    const base = h.trim() || `column_${i + 1}`
    let name = base
    for (let n = 2; seen.has(name); n++) name = `${base}_${n}`
    seen.add(name)
    return name
  })
}

/** Rows of cells, with quotes as spreadsheets write them. */
function cells(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const endRow = () => {
    row.push(cell)
    cell = ''
    // A blank line isn't a row.
    if (row.length > 1 || row[0] !== '') rows.push(row)
    row = []
    if (rows.length > DATA_LIMITS.rows + 1) checkSize(rows[0]!.length, rows.length - 1)
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') cell += text[++i]
      else quoted = false
    } else if (c === '"' && cell === '') quoted = true
    else if (c === delimiter) {
      row.push(cell)
      cell = ''
    } else if (c === '\n') endRow()
    else if (c !== '\r' || text[i + 1] !== '\n') cell += c
  }
  if (quoted) throw new DataError('A quoted value is never closed.')
  if (cell !== '' || row.length) endRow()
  return rows
}

function build(header: string[], rows: (string | null)[][]): Table {
  checkSize(header.length, rows.length)
  const columns = header.map((name, i) => ({ name, ...typed(rows.map((r) => r[i] ?? null)) }))
  return {
    columns: columns.map(({ name, type }) => ({ name, type })),
    rows: rows.map((_, r) => columns.map((c) => c.values[r]!)),
  }
}

/** A table from text cells, such as a database program's output, typed as a CSV's would be. */
export function tableFrom(header: string[], rows: (string | null)[][]): Table {
  return build(columnNames(header), rows)
}

export function readDelimited(text: string, delimiter: ',' | '\t' | ';' | 'auto'): Table {
  const clean = text.replace(/^﻿/, '')
  let by: string = delimiter
  if (delimiter === 'auto') {
    const first = clean.slice(0, clean.indexOf('\n') + 1 || clean.length)
    by = !first.includes(',') && first.includes(';') ? ';' : !first.includes(',') && first.includes('\t') ? '\t' : ','
  }
  const [header, ...rows] = cells(clean, by)
  if (!header) throw new DataError('There is no data.')
  const names = columnNames(header)
  const long = rows.findIndex((r) => r.length > names.length)
  if (long >= 0) throw new DataError(`Row ${long + 2} has ${rows[long]!.length} values for ${names.length} columns.`)
  return build(names, rows)
}

/** A list of objects, one per row. Columns are every key any of them has, in order of appearance. */
function fromObjects(items: unknown[]): Table {
  checkSize(0, items.length)
  const keys = new Set<string>()
  for (const [i, item] of items.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new DataError(`Row ${i + 1} isn't an object like {"name": value}.`)
    for (const key of Object.keys(item)) keys.add(key)
    if (keys.size > DATA_LIMITS.columns) checkSize(keys.size, items.length)
  }
  const columns: Column[] = []
  const values = [...keys].map((key) => {
    const raw = items.map((item) => (Object.hasOwn(item as object, key) ? (item as Record<string, unknown>)[key] : null))
    // Text is read like a CSV's (dates, numbers written as text); anything else keeps its type.
    if (raw.every((v) => v === null || v === undefined || typeof v === 'string')) {
      const column = typed(raw.map((v) => (typeof v === 'string' ? v : null)))
      columns.push({ name: key, type: column.type })
      return column.values
    }
    const plain = raw.map((v): Value => (v === null || v === undefined ? null : typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string' ? v : JSON.stringify(v)))
    const type = typeOfValues(plain)
    columns.push({ name: key, type })
    return type === 'text' ? plain.map((v) => (v === null ? null : String(v))) : plain
  })
  return { columns, rows: items.map((_, r) => values.map((v) => v[r]!)) }
}

export function readData(text: string, format: DataFormat): Table {
  if (text.length > DATA_LIMITS.fileBytes) throw new DataError('The file is larger than 20 MB.')
  if (format === 'csv') return readDelimited(text, 'auto')
  if (format === 'tsv') return readDelimited(text, '\t')
  const clean = text.replace(/^﻿/, '')
  const json = (part: string, what: string): unknown => {
    try {
      return JSON.parse(part)
    } catch {
      throw new DataError(`${what} isn't valid JSON.`)
    }
  }
  if (format === 'jsonl') {
    const lines = clean.split('\n').filter((l) => l.trim())
    checkSize(0, lines.length)
    return fromObjects(lines.map((l, i) => json(l, `Line ${i + 1}`)))
  }
  const all = json(clean, 'The file')
  if (!Array.isArray(all)) throw new DataError('The file needs to be a list of objects: [ {…}, {…} ].')
  return fromObjects(all)
}
