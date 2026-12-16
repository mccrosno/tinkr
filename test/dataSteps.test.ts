import { describe, expect, test } from 'bun:test'
import { parseFence, pipeTableAsCsv, runQuery, typedRows } from '../shared/data/query'
import { readDelimited } from '../shared/data/read'
import { formatValue, type Table } from '../shared/data/table'
import { loadData } from '../src/data/load'

const CSV = 'region,month,sales\nNorth,2,10\nSouth,1,30\nNorth,1,20\nSouth,2,5'

function run(steps: string, csv = CSV, others: Record<string, Table> = {}) {
  const { query } = parseFence(`${steps}\nrows:\n${csv}`)
  const result = runQuery(typedRows(query), query, others)
  return { names: result.columns.map((c) => c.name), rows: result.rows.map((r) => r.map((v, i) => formatValue(v, result.columns[i]!.format))) }
}

describe('reshaping rows', () => {
  test('typed rows are added before anything else sees the data', () => {
    expect(run('add: region = East, sales = 100\nwhere: sales > 25').rows).toEqual([['South', '1', '30'], ['East', '', '100']])
  })

  test('values are replaced before filtering', () => {
    expect(run('replace: region: North = Up, South = Down\nwhere: region = "Up"\ncolumns: region').rows).toEqual([['Up'], ['Up']])
  })

  test('another file is matched in, keeping rows with no match', () => {
    const others = { 'info/regions.csv': readDelimited('name,manager,sales\nNorth,Ana,1', ',') }
    const got = run('join: info/regions.csv on region = name', CSV, others)
    expect(got.names).toEqual(['region', 'month', 'sales', 'manager', 'regions sales'])
    expect(got.rows[0]).toEqual(['North', '2', '10', 'Ana', '1'])
    expect(got.rows[1]).toEqual(['South', '1', '30', '', ''])
  })

  test("a column's values become columns", () => {
    const got = run('group: region\nvalue: sum(sales)\npivot: month')
    expect(got.names).toEqual(['region', '1', '2'])
    expect(got.rows).toEqual([['North', '20', '10'], ['South', '30', '5']])
    expect(run('value: sum(sales) as sold, count() as n\npivot: region').names).toEqual(['North sold', 'North n', 'South sold', 'South n'])
  })

  test('running totals and differences follow the sorted order', () => {
    const got = run('sort: sales\nrunning: sales as so far\nchange: sales')
    expect(got.names).toEqual(['region', 'month', 'sales', 'so far', 'change in sales'])
    expect(got.rows.map((r) => r.slice(2))).toEqual([['5', '5', ''], ['10', '15', '5'], ['20', '35', '10'], ['30', '65', '10']])
  })

  test('ranks count from the highest, and can be sorted by', () => {
    const got = run('rank: sales\nsort: rank\nlimit: 2\ncolumns: sales, rank')
    expect(got.rows).toEqual([['30', '1'], ['20', '2']])
    expect(run('rank: sales asc\nsort: rank\nlimit: 1\ncolumns: sales').rows).toEqual([['5']])
  })

  test('columns are renamed last, and shown as asked', () => {
    const got = run('rename: sales = Money in, region = Where\nformat: Money in = $0,0.00\nlimit: 1', 'region,sales\nNorth,12500.5')
    expect(got.names).toEqual(['Where', 'Money in'])
    expect(got.rows).toEqual([['North', '$12,500.50']])
  })

  test('mistakes say what is wrong', () => {
    expect(() => run('rename: nope = x')).toThrow('There is no column')
    expect(() => run('running: region')).toThrow("isn't a number column")
    expect(() => run('join: a.csv column')).toThrow('"join:" is')
    expect(() => run('join: a.csv on region')).toThrow("wasn't read")
    expect(() => run('replace: North = South')).toThrow('"replace:" is')
  })
})

describe('formats', () => {
  test('numbers and dates', () => {
    expect(formatValue(1234567, '0,0')).toBe('1,234,567')
    expect(formatValue(1234567, '0a')).toBe('1M')
    expect(formatValue(0.256, '0.0%')).toBe('25.6%')
    expect(formatValue(-4.5, '$0.00')).toBe('-$4.50')
    expect(formatValue(12, '0 ms')).toBe('12 ms')
    expect(formatValue(new Date('2026-03-05T14:07:00Z'), 'd MMM yyyy HH:mm')).toBe('5 Mar 2026 14:07')
    // A pattern for the other kind of value leaves it as it was.
    expect(formatValue(new Date('2026-03-05'), '0,0')).toBe('2026-03-05')
    expect(formatValue(7, 'yyyy')).toBe('7')
    expect(formatValue('text', '0.00')).toBe('text')
  })
})

describe('reading the joined file', () => {
  const files: Record<string, string> = { 'a.csv': 'k,v\n1,2', 'b.csv': 'k,w\n1,3' }
  const read = async (_folder: string, file: string) => new TextEncoder().encode(files[file] ?? '')

  test('it is read from the folder like the source', async () => {
    const data = await loadData(parseFence('from: a.csv\njoin: b.csv on k').query, '/folder', read)
    expect(data.rows).toEqual([[1, 2, 3]])
  })

  test("a web address or a database can't be joined, and a folderless chat can't join", async () => {
    await expect(loadData(parseFence('from: a.csv\njoin: https://example.com/b.csv on k').query, '/folder', read)).rejects.toThrow("isn't a file")
    await expect(loadData(parseFence('from: a.csv\njoin: db:main on k').query, '/folder', read)).rejects.toThrow()
    await expect(loadData(parseFence('join: b.csv on k\nrows:\nk\n1').query, null, read)).rejects.toThrow('no folder')
  })
})

describe('a pipe table written straight into a data block', () => {
  test('is read as its rows, with or without outer pipes and a divider line', () => {
    const plain = parseFence('Framework | Bundle (KB) | Jobs\nReact | 45 | High\nVue | 34 | Medium').query
    expect(plain.rows).toBe('Framework,Bundle (KB),Jobs\nReact,45,High\nVue,34,Medium')
    const markdown = parseFence('| Framework | Jobs |\n|---|:---:|\n| React | High, steady |\n| Vue | Medium |').query
    expect(markdown.rows).toBe('Framework,Jobs\nReact,"High, steady"\nVue,Medium')
  })

  test('is left alone when it is not a table, so real mistakes still say what is wrong', () => {
    expect(pipeTableAsCsv('from: a.csv')).toBeNull()
    expect(pipeTableAsCsv('a | b\nc')).toBeNull()
    expect(pipeTableAsCsv('a | b\nc | d | e')).toBeNull()
    expect(() => parseFence('just some words')).toThrow("isn't \"name: value\"")
    expect(parseFence('rows:\nx | y').query.rows).toBe('x | y')
  })
})
