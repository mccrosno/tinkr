// Expressions in a card's `where`, `derive`, `group` and `value` lines. They come from a
// reply, so they are parsed and walked here: nothing from a fence is ever run as code.
//
// Numbers, "text", true, false, null, column names ([like this] if they have spaces),
// + - * / % ^, = != < <= > >=, and/or/not, `in (a, b)`, if() and the functions below.

import { parseDate } from './read'
import { columnIndex, compareValues, DataError, DATA_LIMITS, noColumn, type Value } from './table'

export type RowFunction = (...args: Value[]) => Value

function num(v: Value, what: string): number | null {
  if (v === null) return null
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  throw new DataError(`${what} needs a number, not ${v instanceof Date ? 'a date' : `"${String(v).slice(0, 40)}"`}.`)
}

function date(v: Value, what: string): Date | null {
  if (v === null) return null
  if (v instanceof Date) return v
  const read = typeof v === 'string' ? parseDate(v) : null
  if (!read) throw new DataError(`${what} needs a date, not "${String(v).slice(0, 40)}".`)
  return read
}

const text = (v: Value) => (v === null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v))
const truth = (v: Value) => v !== null && v !== false && v !== 0 && v !== ''

/** A function of numbers: missing in, missing out. */
const math = (name: string, fn: (...args: number[]) => number): RowFunction => {
  return (...args) => {
    const numbers = args.map((a) => num(a, `${name}()`))
    if (numbers.some((n) => n === null)) return null
    const result = fn(...(numbers as number[]))
    return Number.isFinite(result) ? result : null
  }
}

const dated = (name: string, fn: (d: Date) => Value): RowFunction => (v = null) => {
  const d = date(v, `${name}()`)
  return d === null ? null : fn(d)
}

const texts = (fn: (...args: string[]) => Value): RowFunction => (...args) => {
  const parts = args.map(text)
  return parts.some((p) => p === null) ? null : fn(...(parts as string[]))
}

const two = (n: number) => String(n).padStart(2, '0')

/** The week a date is in, as ISO counts them: Monday first, week 1 holds the first Thursday. */
function isoWeek(d: Date) {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7))
  const week = Math.ceil(((day.getTime() - Date.UTC(day.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7)
  return `${day.getUTCFullYear()}-W${two(week)}`
}

/** Months, quarters and weeks keep their year, so they sort and never merge two years. */
export const FUNCTIONS: Record<string, RowFunction> = {
  abs: math('abs', Math.abs),
  ceil: math('ceil', Math.ceil),
  floor: math('floor', Math.floor),
  round: math('round', (n, places = 0) => Math.round(n * 10 ** places) / 10 ** places),
  sqrt: math('sqrt', Math.sqrt),
  log: math('log', Math.log),
  log10: math('log10', Math.log10),
  exp: math('exp', Math.exp),
  pow: math('pow', Math.pow),
  min: math('min', Math.min),
  max: math('max', Math.max),
  year: dated('year', (d) => d.getUTCFullYear()),
  quarter: dated('quarter', (d) => `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`),
  month: dated('month', (d) => `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}`),
  week: dated('week', isoWeek),
  day: dated('day', (d) => d.toISOString().slice(0, 10)),
  weekday: dated('weekday', (d) => d.getUTCDay() || 7),
  hour: dated('hour', (d) => d.getUTCHours()),
  date: dated('date', (d) => d),
  days: (from = null, to = null) => {
    const [a, b] = [date(from, 'days()'), date(to, 'days()')]
    return a === null || b === null ? null : (b.getTime() - a.getTime()) / 86_400_000
  },
  lower: texts((s) => s.toLowerCase()),
  upper: texts((s) => s.toUpperCase()),
  trim: texts((s) => s.trim()),
  length: texts((s) => s.length),
  // These three ignore capitals, as a person searching would.
  contains: texts((s, part = '') => s.toLowerCase().includes(part.toLowerCase())),
  startswith: texts((s, part = '') => s.toLowerCase().startsWith(part.toLowerCase())),
  endswith: texts((s, part = '') => s.toLowerCase().endsWith(part.toLowerCase())),
  concat: (...args) => args.map((a) => text(a) ?? '').join(''),
  coalesce: (...args) => args.find((a) => a !== null) ?? null,
  empty: (v = null) => v === null || v === '',
}

/** What a group's values add up to. Missing values don't count. */
export type Aggregate = (values: Value[], extra: Value) => Value

const numbers = (values: Value[], name: string) => values.filter((v) => v !== null).map((v) => num(v, `${name}()`)!)

function percentileOf(sorted: number[], p: number) {
  if (!sorted.length) return null
  const at = (sorted.length - 1) * (p / 100)
  const low = Math.floor(at)
  return sorted[low]! + (sorted[Math.ceil(at)]! - sorted[low]!) * (at - low)
}

const extreme = (direction: 1 | -1): Aggregate => (values) =>
  values.reduce<Value>((best, v) => (v === null || (best !== null && compareValues(v, best) * direction >= 0) ? best : v), null)

export const AGGREGATES: Record<string, Aggregate> = {
  count: (values) => values.filter((v) => v !== null).length,
  distinct: (values) => new Set(values.filter((v) => v !== null).map(text)).size,
  sum: (values) => numbers(values, 'sum').reduce((a, b) => a + b, 0),
  avg: (values) => {
    const n = numbers(values, 'avg')
    return n.length ? n.reduce((a, b) => a + b, 0) / n.length : null
  },
  // Numbers, dates or text.
  min: extreme(1),
  max: extreme(-1),
  median: (values) => percentileOf(numbers(values, 'median').sort((a, b) => a - b), 50),
  percentile: (values, p) => {
    const at = num(p, 'percentile()')
    if (at === null || at < 0 || at > 100) throw new DataError('percentile() takes a column and a number from 0 to 100.')
    return percentileOf(numbers(values, 'percentile').sort((a, b) => a - b), at)
  },
}

type Token = { kind: 'number' | 'string' | 'name' | 'column' | 'op'; text: string }

const TOKEN = /\s*(?:(\d+(?:\.\d+)?)|"([^"]*)"|'([^']*)'|\[([^\]]*)\]|`([^`]*)`|([\p{L}_][\p{L}\p{N}_]*)|(<=|>=|!=|<>|==|[-+*/%^(),<>=]))/uy

function tokens(source: string): Token[] {
  if (source.length > DATA_LIMITS.expressionChars) throw new DataError('An expression is too long.')
  const out: Token[] = []
  const trimmed = source.trim()
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < trimmed.length) {
    const at = TOKEN.lastIndex
    const m = TOKEN.exec(trimmed)
    if (!m) throw new DataError(`"${source}" has something that can't be read at "${trimmed.slice(at).trim().slice(0, 20)}".`)
    if (m[1] !== undefined) out.push({ kind: 'number', text: m[1] })
    else if (m[2] !== undefined || m[3] !== undefined) out.push({ kind: 'string', text: m[2] ?? m[3]! })
    else if (m[4] !== undefined || m[5] !== undefined) out.push({ kind: 'column', text: m[4] ?? m[5]! })
    else if (m[6] !== undefined) out.push({ kind: 'name', text: m[6] })
    else out.push({ kind: 'op', text: m[7]! })
  }
  return out
}

/** The row an expression is worked out for; for totals, the rows of the group. */
interface Scope {
  row: Value[]
  group: Value[][]
}
type Node = (scope: Scope) => Value

export interface Compiled {
  /** The value for one row. */
  row(row: Value[]): Value
  /** The value for a group of rows (only for an expression compiled for totals). */
  group(rows: Value[][]): Value
}

export interface CompileOptions {
  /** The expression is a `value:` line: columns are read inside sum(), count() and so on. */
  totals?: boolean
}

export function compile(source: string, columns: { name: string }[], options: CompileOptions = {}): Compiled {
  const list = tokens(source)
  let at = 0
  let depth = 0
  let inside = false
  const fail = (why: string): never => {
    throw new DataError(`"${source}" ${why}.`)
  }
  const peek = () => list[at]
  const isOp = (...ops: string[]) => peek()?.kind === 'op' && ops.includes(peek()!.text)
  const isWord = (word: string) => peek()?.kind === 'name' && peek()!.text.toLowerCase() === word
  const expect = (op: string) => (isOp(op) ? void at++ : fail(`is missing "${op}"`))
  const deeper = <T>(read: () => T): T => {
    if (++depth > DATA_LIMITS.expressionDepth) fail('is nested too deeply')
    const result = read()
    depth--
    return result
  }

  function or(): Node {
    return deeper(() => {
      let left = and()
      while (isWord('or')) {
        at++
        const [a, b] = [left, and()]
        left = (s) => truth(a(s)) || truth(b(s))
      }
      return left
    })
  }
  function and(): Node {
    let left = not()
    while (isWord('and')) {
      at++
      const [a, b] = [left, not()]
      left = (s) => truth(a(s)) && truth(b(s))
    }
    return left
  }
  function not(): Node {
    if (!isWord('not')) return comparison()
    at++
    const inner = deeper(not)
    return (s) => !truth(inner(s))
  }
  function equal(a: Value, b: Value) {
    if (a === null || b === null) return a === b
    // A date against "2026-01-01" compares as dates.
    if (a instanceof Date) return a.getTime() === date(b, 'A date')!.getTime()
    if (b instanceof Date) return b.getTime() === date(a, 'A date')!.getTime()
    return a === b
  }
  function order(a: Value, b: Value): number {
    if (a instanceof Date) return a.getTime() - date(b, 'A date')!.getTime()
    if (b instanceof Date) return date(a, 'A date')!.getTime() - b.getTime()
    if (typeof a === 'string' && typeof b === 'string') return compareValues(a, b)
    return num(a, 'A comparison')! - num(b, 'A comparison')!
  }
  function comparison(): Node {
    const left = sum()
    const negated = isWord('not') && list[at + 1]?.text.toLowerCase() === 'in'
    if (negated) at++
    if (isWord('in')) {
      at++
      expect('(')
      const choices = [sum()]
      while (isOp(',')) {
        at++
        choices.push(sum())
      }
      expect(')')
      return (s) => {
        const v = left(s)
        return choices.some((c) => equal(v, c(s))) !== negated
      }
    }
    if (!isOp('=', '==', '!=', '<>', '<', '<=', '>', '>=')) return left
    const op = list[at++]!.text
    const right = sum()
    if (op === '=' || op === '==') return (s) => equal(left(s), right(s))
    if (op === '!=' || op === '<>') return (s) => !equal(left(s), right(s))
    return (s) => {
      const [a, b] = [left(s), right(s)]
      // Nothing is less or more than a missing value.
      if (a === null || b === null) return false
      const d = order(a, b)
      return op === '<' ? d < 0 : op === '<=' ? d <= 0 : op === '>' ? d > 0 : d >= 0
    }
  }
  const arithmetic = (op: string, a: Node, b: Node): Node => (s) => {
    const [x, y] = [num(a(s), `"${op}"`), num(b(s), `"${op}"`)]
    if (x === null || y === null) return null
    const result = op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === '/' ? x / y : op === '%' ? x % y : x ** y
    return Number.isFinite(result) ? result : null
  }
  function sum(): Node {
    let left = product()
    while (isOp('+', '-')) left = arithmetic(list[at++]!.text, left, product())
    return left
  }
  function product(): Node {
    let left = signed()
    while (isOp('*', '/', '%')) left = arithmetic(list[at++]!.text, left, signed())
    return left
  }
  // A minus applies to the whole power: -2^2 is -4.
  function signed(): Node {
    if (!isOp('-')) return power()
    at++
    const inner = deeper(signed)
    return (s) => {
      const v = num(inner(s), '"-"')
      return v === null ? null : -v
    }
  }
  function power(): Node {
    const base = atom()
    if (!isOp('^')) return base
    at++
    return arithmetic('^', base, deeper(signed))
  }
  function column(name: string): Node {
    const i = columnIndex(columns, name)
    if (i < 0) throw noColumn(name, columns)
    if (options.totals && !inside) fail(`needs a total of \`${name}\`, such as sum(${name}) or avg(${name})`)
    return (s) => s.row[i] ?? null
  }
  function args(): Node[] {
    const found: Node[] = []
    if (!isOp(')')) {
      found.push(or())
      while (isOp(',')) {
        at++
        found.push(or())
      }
    }
    expect(')')
    return found
  }
  function call(name: string): Node {
    const key = name.toLowerCase()
    at++ // "("
    if (key === 'if') {
      const [test, yes, no, ...more] = args()
      if (!test || !yes || more.length) return fail('needs if(test, then, otherwise)')
      return (s) => (truth(test(s)) ? yes(s) : (no?.(s) ?? null))
    }
    // min() and max() of one thing are totals; of several, the smallest of those.
    const maybeTotal = options.totals && !inside && Object.hasOwn(AGGREGATES, key)
    const start = at
    if (maybeTotal) inside = true
    const found = args()
    if (maybeTotal) inside = false
    const total = maybeTotal && !((key === 'min' || key === 'max') && found.length > 1)
    if (total) {
      const [of, extra] = found
      if (!of) {
        if (key !== 'count') return fail(`needs a column in ${key}()`)
        return (s) => s.group.length
      }
      const aggregate = AGGREGATES[key]!
      return (s) => aggregate(s.group.map((row) => of({ row, group: s.group })), extra?.(s) ?? null)
    }
    // Several arguments to min() or max() were read as if inside a total: read them again.
    if (maybeTotal) {
      at = start
      return plain(name, key, args())
    }
    return plain(name, key, found)
  }
  function plain(name: string, key: string, found: Node[]): Node {
    if (!Object.hasOwn(FUNCTIONS, key)) {
      return fail(Object.hasOwn(AGGREGATES, key) ? `uses ${name}(), which only works in a value: line` : `uses ${name}(), which isn't a function here`)
    }
    if ((key === 'min' || key === 'max') && found.length < 2) fail(`uses ${name}() of one value, which only works in a value: line`)
    const fn = FUNCTIONS[key]!
    return (s) => fn(...found.map((a) => a(s)))
  }
  function atom(): Node {
    const token = list[at++]
    if (!token) return fail('ends too soon')
    if (token.kind === 'number') {
      const n = Number(token.text)
      return () => n
    }
    if (token.kind === 'string') return () => token.text
    if (token.kind === 'column') return column(token.text)
    if (token.kind === 'op') {
      if (token.text !== '(') return fail(`has "${token.text}" where a value should be`)
      const inner = or()
      expect(')')
      return inner
    }
    if (isOp('(')) return call(token.text)
    const word = token.text.toLowerCase()
    if ((word === 'true' || word === 'false') && columnIndex(columns, token.text) < 0) return () => word === 'true'
    if (word === 'null' && columnIndex(columns, token.text) < 0) return () => null
    return column(token.text)
  }

  const root = or()
  if (at < list.length) fail(`has "${list[at]!.text}" where it should have ended`)
  return {
    row: (row) => root({ row, group: [row] }),
    group: (rows) => root({ row: rows[0] ?? [], group: rows }),
  }
}
