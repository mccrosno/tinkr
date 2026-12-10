import { describe, expect, test } from 'bun:test'
import { compile } from '../shared/data/expression'
import { formatOf, parseDate, readData, readDelimited } from '../shared/data/read'
import { parseFence, runQuery, splitList, typedRows } from '../shared/data/query'
import { DATA_LIMITS, formatValue } from '../shared/data/table'

const OUTAGES = `opened,region,status,minutes
2026-01-05,North,closed,30
2026-01-20,South,open,
2026-02-02,North,closed,90
2026-02-10,North,closed,60
2026-02-11,South,closed,15`

const run = (steps: string, csv = OUTAGES) => {
  const { query } = parseFence(`${steps}\nrows:\n${csv}`)
  const result = runQuery(typedRows(query), query)
  return { names: result.columns.map((c) => c.name), rows: result.rows.map((r) => r.map((v) => formatValue(v))) }
}

describe('reading', () => {
  test('types are worked out per column', () => {
    const table = readDelimited('id,zip,total,ok,when,name\n1,007,"1,200",yes,2026-03-01,"a, ""b"""\n2,010,3.5,no,,N/A', ',')
    expect(table.columns.map((c) => c.type)).toEqual(['number', 'text', 'number', 'bool', 'date', 'text'])
    expect(table.rows[0]!.map((v) => formatValue(v))).toEqual(['1', '007', '1200', 'yes', '2026-03-01', 'a, "b"'])
    expect(table.rows[1]!.slice(4)).toEqual([null, null])
  })

  test('semicolons, a byte order mark, CRLF and a value over two lines', () => {
    const table = readData('﻿a;b\r\n1;"x\ny"\r\n\r\n', 'csv')
    expect(table.columns.map((c) => c.name)).toEqual(['a', 'b'])
    expect(table.rows).toEqual([[1, 'x\ny']])
  })

  test('JSON and JSON Lines', () => {
    const table = readData('[{"n":1,"o":{"x":1}},{"n":null,"extra":"2026-01-01"}]', 'json')
    expect(table.columns).toEqual([{ name: 'n', type: 'number' }, { name: 'o', type: 'text' }, { name: 'extra', type: 'date' }])
    expect(readData('{"a":1}\n{"a":2}\n', 'jsonl').rows).toEqual([[1], [2]])
    expect(() => readData('{"a":1}', 'json')).toThrow('list of objects')
    expect(() => readData('[1]', 'json')).toThrow("isn't an object")
  })

  test('mistakes are said, not guessed around', () => {
    expect(() => readDelimited('a,b\n1,2,3', ',')).toThrow('Row 2 has 3 values')
    expect(() => readDelimited('a\n"x', ',')).toThrow('never closed')
    expect(parseDate('2026-02-31')).toBeNull()
    expect(parseDate('03/04/2026')).toBeNull()
    expect(parseDate('2026-03-04T10:00:00+02:00')!.toISOString()).toBe('2026-03-04T08:00:00.000Z')
    expect(formatOf('a/B.CSV')).toBe('csv')
    expect(formatOf('x.ndjson')).toBe('jsonl')
    expect(formatOf('.env')).toBeNull()
  })

  test('limits', () => {
    expect(() => readDelimited(`${Array.from({ length: DATA_LIMITS.columns + 1 }, (_, i) => `c${i}`)}\n1`, ',')).toThrow('columns')
    expect(() => readDelimited(`a\n${'1\n'.repeat(DATA_LIMITS.rows + 5)}`, ',')).toThrow('rows')
  })
})

describe('expressions', () => {
  const columns = [{ name: 'a' }, { name: 'Total Cost' }, { name: 'when' }]
  const value = (source: string) => compile(source, columns).row([4, 'Big Deal', new Date(Date.UTC(2026, 2, 5))])

  test('arithmetic, comparisons and words', () => {
    expect(value('-2^2 + a * 3')).toBe(8)
    expect(value('a > 3 and not (a = 5 or a != 4)')).toBe(true)
    expect(value('a in (1, 4)')).toBe(true)
    expect(value('a not in (1, 4)')).toBe(false)
    expect(value('contains([Total Cost], "big")')).toBe(true)
    expect(value('if(a > 10, "high", "low")')).toBe('low')
    expect(value('a / 0')).toBeNull()
    expect(value('null + 1')).toBeNull()
    expect(value('null > 1')).toBe(false)
    expect(value('empty(null)')).toBe(true)
    expect(value('min(a, 2)')).toBe(2)
  })

  test('dates', () => {
    expect(value('month(when)')).toBe('2026-03')
    expect(value('quarter(when)')).toBe('2026-Q1')
    expect(value('week(when)')).toBe('2026-W10')
    expect(value('weekday(when)')).toBe(4)
    expect(value('when >= "2026-03-01"')).toBe(true)
    expect(value('days("2026-03-01", when)')).toBe(4)
  })

  test('it is a parser: nothing else gets through', () => {
    expect(() => value('constructor("x")')).toThrow("isn't a function")
    expect(() => value('__proto__')).toThrow('no column')
    expect(() => value('a.b')).toThrow("can't be read")
    expect(() => value('sum(a)')).toThrow('only works in a value: line')
    expect(() => value(`${'('.repeat(60)}1${')'.repeat(60)}`)).toThrow('too deeply')
    expect(() => value(`${'-'.repeat(60)}1`)).toThrow('too deeply')
    expect(() => value('1 +')).toThrow('ends too soon')
    expect(() => value('regon')).toThrow('no column `regon`. The columns are: a, Total Cost, when.')
    expect(() => value('[Total Cost] * 2')).toThrow('needs a number')
  })
})

describe('queries', () => {
  test('the outage example', () => {
    expect(run('value: count() as outages\ngroup: month(opened) as month, region\nwhere: status = "closed"')).toEqual({
      names: ['month', 'region', 'outages'],
      rows: [['2026-01', 'North', '1'], ['2026-02', 'North', '2'], ['2026-02', 'South', '1']],
    })
  })

  test('totals without groups, and several of them', () => {
    expect(run('value: count(), count(minutes), sum(minutes), avg(minutes) as "Average minutes", median(minutes), percentile(minutes, 100) as top, distinct(region), max(opened), sum(minutes) / count() as each')).toEqual({
      names: ['count()', 'count(minutes)', 'sum(minutes)', 'Average minutes', 'median(minutes)', 'top', 'distinct(region)', 'max(opened)', 'each'],
      rows: [['5', '4', '195', '48.75', '45', '90', '2', '2026-02-11', '39']],
    })
    expect(run('where: region = "West"\nvalue: count()').rows).toEqual([['0']])
  })

  test('derive, sort, limit and columns run in order', () => {
    expect(run('columns: region, hours\nlimit: 2\nsort: hours desc\nderive: hours = minutes / 60')).toEqual({
      names: ['region', 'hours'],
      rows: [['North', '1.5'], ['North', '1']],
    })
    // Missing values are last either way.
    expect(run('sort: minutes\ncolumns: minutes').rows.at(-1)).toEqual([''])
    expect(run('sort: minutes desc\ncolumns: minutes').rows.at(-1)).toEqual([''])
  })

  test('group alone counts', () => {
    expect(run('group: region').rows).toEqual([['North', '3'], ['South', '2']])
  })

  test('mistakes', () => {
    expect(() => parseFence('limit: 3')).toThrow('Say where the data is')
    expect(() => parseFence('from: a.csv\nwhre: x')).toThrow("isn't something this block takes")
    expect(() => parseFence('from: a.csv\nlimit: lots')).toThrow('whole number')
    expect(() => run('group: region\nvalue: minutes')).toThrow('needs a total')
    expect(() => run('sort: nope')).toThrow('no column `nope`')
    expect(() => run('group: region\nvalue: count() as region')).toThrow('called "region"')
  })

  test('the list splitter leaves brackets and quotes alone', () => {
    expect(splitList('percentile(a, 95), "x, y", [b, c]')).toEqual(['percentile(a, 95)', '"x, y"', '[b, c]'])
  })
})
