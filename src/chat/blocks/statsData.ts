// A `stats` block with data of its own (`from:` or `rows:`). Each number column is one
// value: the last row is what it is now, the rows before make its sparkline, and the
// change is against the row before (or the first). Pure, so it is tested without a page.

import { parseFence } from '../../../shared/data/query'
import { columnIndex, DataError, formatValue, noColumn } from '../../../shared/data/table'
import type { BlockData } from '../../plugins/api'
import { inUnit, optionLines, perColumn } from './chartModel'

export const STATS_OPTIONS = ['compare', 'good', 'unit', 'warn', 'danger']
export const MAX_TILES = 100

/** Is this the data format? The typed one has `|` between its parts. */
export const isDataStats = (source: string) => source.split('\n').some((line) => /^\s*from\s*:[^|]*$/.test(line) || /^\s*rows\s*:\s*$/.test(line))

export type Tone = 'ok' | 'warn' | 'danger'

export interface StatTile {
  label: string
  value: string
  /** The change against the comparison, with its arrow and, when `good:` says, a word. */
  change: { text: string; tone: Tone | null } | null
  /** A `warn:` or `danger:` limit it is past, in words. */
  limit: { state: 'warn' | 'danger'; text: string } | null
  state: Tone | null
  /** Every row's value, oldest first, for the sparkline. */
  values: (number | null)[]
  unit: string
}

export interface DataStats {
  tiles: StatTile[]
  /** What each row is called (the grouping), for the sparkline. */
  labels: string[]
  /** What the values are for, when the rows are a history. */
  current: string | null
}

interface Limit {
  column: number | null
  op: '>' | '>=' | '<' | '<='
  value: number
  state: 'warn' | 'danger'
}

function limits(lines: string[], state: 'warn' | 'danger', columns: { name: string }[]): Limit[] {
  return lines
    .flatMap((line) => line.split(','))
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const m = /^(.*?)\s*(>=|<=|>|<)\s*(-?\d+(?:\.\d+)?)$/.exec(part)
      if (!m) throw new DataError(`"${state}:" is like "Name > 3", not "${part}".`)
      const column = m[1] ? columnIndex(columns, m[1]) : null
      if (column !== null && column < 0) throw noColumn(m[1]!, columns)
      return { column, op: m[2] as Limit['op'], value: Number(m[3]), state }
    })
}

const past = (v: number, l: Limit) => (l.op === '>' ? v > l.value : l.op === '>=' ? v >= l.value : l.op === '<' ? v < l.value : v <= l.value)

/** The limit in words, after a mark, so it is never said by color alone. */
function limitText(l: Limit, unit: string) {
  const mark = l.state === 'danger' ? '✖' : '⚠'
  const name = l.state === 'danger' ? 'the critical limit' : 'the limit'
  const value = inUnit(formatValue(l.value), unit)
  if (l.op === '>') return `${mark} over ${name} of ${value}`
  if (l.op === '<') return `${mark} under ${name} of ${value}`
  return `${mark} at ${name} of ${value} or ${l.op === '>=' ? 'over' : 'under'}`
}

export function statsFromData(source: string, data: BlockData): DataStats {
  const { query } = parseFence(source, STATS_OPTIONS)
  const { columns, rows, options } = data
  if (!rows.length) throw new DataError('No rows are left to show.')
  if (query.group.length > 1) throw new DataError('A stats block takes one group: (the history of its values).')
  const along = query.group.length ? columnIndex(columns, query.group[0]!.name) : columns.findIndex((c) => c.type !== 'number')
  const shown = columns.flatMap((c, i) => (c.type === 'number' && i !== along ? [i] : []))
  if (!shown.length) throw new DataError('There is no number to show. Add value: (for example value: count() as Outages).')
  if (shown.length > MAX_TILES) throw new DataError(`There are ${shown.length} number columns; a stats block shows at most ${MAX_TILES}. Choose with columns:.`)

  const compare = (options.compare ?? 'previous').toLowerCase()
  if (compare !== 'previous' && compare !== 'first' && compare !== 'none') throw new DataError(`"compare:" is previous, first or none, not "${options.compare}".`)
  const names = shown.map((i) => columns[i]!.name)
  const units = perColumn(options.unit, names)
  const good = perColumn(options.good?.toLowerCase(), names.map((n) => n.toLowerCase()))
  const all = optionLines(source, ['warn', 'danger'])
  // Danger first, so it wins over a warning.
  const bounds = [...limits(all.danger ?? [], 'danger', columns), ...limits(all.warn ?? [], 'warn', columns)]
  const labels = rows.map((row, i) => (along >= 0 ? formatValue(row[along]!, columns[along]!.format) || '(none)' : `row ${i + 1}`))
  const last = rows.length - 1
  const base = compare === 'none' || last === 0 ? -1 : compare === 'first' ? 0 : last - 1

  const tiles = shown.map((column): StatTile => {
    const name = columns[column]!.name
    const unit = units(name)
    const values = rows.map((row) => (row[column] as number | null) ?? null)
    const format = columns[column]!.format
    // A format says everything about how a number looks, its unit included.
    const shownAs = (n: number) => (format ? formatValue(n, format) : inUnit(formatValue(n), unit))
    const now = values[last]!
    const direction = good(name.toLowerCase())
    if (direction && direction !== 'up' && direction !== 'down') throw new DataError(`"good:" is up or down, not "${direction}".`)

    let change: StatTile['change'] = null
    if (base >= 0 && now !== null) {
      const before = values[base]!
      const against = `vs ${along >= 0 ? labels[base] : compare === 'first' ? 'the first' : 'the one before'}`
      if (before === null) change = { text: `no value to compare ${against}`, tone: null }
      else if (now === before) change = { text: `no change ${against}`, tone: null }
      else {
        const up = now > before
        const better = direction ? up === (direction === 'up') : null
        const by = shownAs(Number(Math.abs(now - before).toPrecision(12)))
        change = {
          text: `${up ? '▲' : '▼'} ${by} ${against}${better === null ? '' : better ? ' · better' : ' · worse'}`,
          tone: better === null ? null : better ? 'ok' : 'danger',
        }
      }
    }

    const hit = now === null ? undefined : bounds.find((l) => (l.column === null || l.column === column) && past(now, l))
    const limit = hit ? { state: hit.state, text: limitText(hit, unit) } : null
    return { label: name, value: now === null ? '–' : shownAs(now), change, limit, state: limit?.state ?? change?.tone ?? null, values, unit }
  })

  return { tiles, labels, current: along >= 0 && rows.length > 1 ? labels[last]! : null }
}
