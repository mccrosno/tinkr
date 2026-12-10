import { describe, expect, test } from 'bun:test'
import { parseFence } from '../shared/data/query'
import { gatedFrom, gatedSource, queryProblem } from '../shared/data/sources'
import { queryDataTool } from '../src/app/queryDataTool'
import { parseDashboard, sectionSource, sharedSource } from '../src/chat/blocks/dashboard'
import { connectionProblem, readConnections, saveConnections } from '../src/data/connections'
import { psqlRequest, readSqlcmd, runSql, sqlcmdRequest } from '../src/data/database'
import { addSource, forgetResults, NeedsApproval, setRunners } from '../src/data/gated'
import { loadData } from '../src/data/load'

const ops = { name: 'ops', kind: 'sqlserver', server: 'localhost', database: 'Ops' } as const
const pg = { name: 'pg', kind: 'postgres', host: 'db', port: 5432, database: 'app', user: 'reader' } as const

let runs: string[] = []
setRunners({
  programs: async (request) => {
    runs.push(request.program)
    return { code: 0, stdout: 'region,total\nnorth,3\nsouth,4\n', stderr: '', truncated: false }
  },
})

const source = 'from: db:pg\nvalue: sum(total) as total\nquery:\nSELECT region, total\nFROM sales'
const query = () => parseFence(source.replace('value: sum(total) as total\n', '')).query

describe('which sources run something', () => {
  test('a connection or a plugin source, never a file', () => {
    expect(gatedSource('db:ops')).toEqual({ kind: 'db', rest: 'ops' })
    expect(gatedSource('tickets:open')).toEqual({ kind: 'tickets', rest: 'open' })
    for (const file of ['data.csv', 'C:\\data.csv', 'C:/data.csv', 'https://example.com/a.csv', null]) expect(gatedSource(file)).toBeNull()
  })

  test('found however the from line is written', () => {
    for (const line of ['from: db:ops', '  FROM : "db:ops"', "from: 'db:ops'", 'from: [db:ops]', 'from: `db:ops`']) {
      expect(gatedFrom(`${line}\nquery: select 1`)).toBe('db:ops')
      expect(parseFence(`${line}\nquery: select 1`).query.from).toBe('db:ops')
    }
    expect(gatedFrom('from: a.csv\nfrom: db:ops')).toBe('db:ops')
    expect(gatedFrom('rows:\nfrom: db:ops')).toBeNull()
  })

  test('commands of the database programs are refused', () => {
    for (const sql of ['select 1\n\\! calc', ':!!calc', '  !! calc', 'select 1\n:r other.sql']) {
      expect(queryProblem('postgres', sql)).not.toBeNull()
      expect(queryProblem('sqlserver', sql)).not.toBeNull()
    }
    expect(queryProblem('sqlite', 'delete from t')).not.toBeNull()
    expect(queryProblem('sqlite', "vacuum into 'x'")).not.toBeNull()
    expect(queryProblem('sqlite', '-- totals\nwith a as (select 1) select * from a')).toBeNull()
  })
})

describe('connections', () => {
  test('checked before they are used', () => {
    expect(connectionProblem(ops)).toBeNull()
    expect(connectionProblem({ ...ops, server: '-Q' })).not.toBeNull()
    expect(connectionProblem({ ...pg, database: 'host=elsewhere' })).not.toBeNull()
    expect(connectionProblem(ops, ['OPS'])).not.toBeNull()
    expect(readConnections(JSON.stringify([ops, { name: 'bad' }, ops]))).toEqual([ops])
    expect(readConnections('nonsense')).toEqual([])
  })

  test('the programs sign in as the user and take no password', () => {
    expect(sqlcmdRequest(ops, 'select 1').args).toContain('-E')
    expect(psqlRequest(pg, 'select 1').args).toContain('-w')
    expect(psqlRequest(pg, 'select 1').env?.PGOPTIONS).toContain('read_only')
  })

  test("sqlcmd's output becomes a table, and a broken line is an error", () => {
    const table = readSqlcmd('name\u001fcount\n----\u001f-----\na\u001f1\nb\u001fNULL\n')
    expect(table.columns.map((c) => c.type)).toEqual(['text', 'number'])
    expect(table.rows).toEqual([['a', 1], ['b', null]])
    expect(() => readSqlcmd('a\u001fb\n-\u001f-\nonly\n')).toThrow('line break')
  })

  test('a refused query never reaches the program', async () => {
    runs = []
    await expect(runSql(pg, '\\! calc', async () => ({ code: 0, stdout: '', stderr: '', truncated: false }), async () => ({ columns: [], rows: [] }))).rejects.toThrow()
    expect(runs).toEqual([])
  })
})

describe('nothing runs until the user says so', () => {
  test('drawing asks, running keeps the answer', async () => {
    saveConnections([pg])
    forgetResults()
    runs = []
    const need = await loadData(query(), null).catch((e) => e)
    expect(need).toBeInstanceOf(NeedsApproval)
    expect(need.text).toBe('SELECT region, total\nFROM sales')
    expect(runs).toEqual([])
    await need.run()
    const data = await loadData(query(), null)
    expect(data.rows.length).toBe(2)
    expect(data.ran).toBeDefined()
    expect(runs).toEqual(['psql'])
  })

  test("the agent's call needs its own approval, even for a result a card already has", async () => {
    const refused = await queryDataTool(source, null)
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain("didn't approve")
    runs = []
    const allowed = await queryDataTool(source, null, undefined, true)
    expect(allowed.isError).toBe(false)
    expect(runs).toEqual(['psql'])
  })

  test('an unknown connection is an error, and query: belongs to a database', async () => {
    await expect(loadData(parseFence('from: db:nope\nquery: select 1').query, null)).rejects.toThrow('no database connection')
    await expect(loadData(parseFence('from: a.csv\nquery: select 1').query, null)).rejects.toThrow('is for a database')
  })

  test("a plugin's source is gated too, and goes when it is removed", async () => {
    let loads = 0
    const remove = addSource('tickets', { plugin: 'p', load: async () => (loads++, { columns: ['n'], rows: [[1]] }) })
    const q = parseFence('from: tickets:open').query
    const need = await loadData(q, null).catch((e) => e)
    expect(need).toBeInstanceOf(NeedsApproval)
    expect(loads).toBe(0)
    await need.run()
    expect((await loadData(q, null)).rows).toEqual([[1]])
    remove()
    await expect(loadData(q, null)).rejects.toThrow('no data source')
    expect(() => addSource('db', { plugin: 'p', load: async () => ({ columns: [], rows: [] }) })).toThrow()
  })
})

describe('a dashboard over a database', () => {
  test('sections share the query, and one may have its own', () => {
    const dash = parseDashboard('from: db:pg\nfilter: region\nquery:\nSELECT *\nFROM sales\n=== table All\n=== table Other\nquery: SELECT 1')
    const [all, other] = dash.sections
    expect(sharedSource(dash)).toBe('from: db:pg\nquery:\nSELECT *\nFROM sales')
    expect(parseFence(sectionSource(dash, all!, ['where: region = "n"'])).query).toMatchObject({ from: 'db:pg', where: ['region = "n"'], query: 'SELECT *\nFROM sales' })
    expect(parseFence(sectionSource(dash, other!)).query).toMatchObject({ from: 'db:pg', query: 'SELECT 1' })
  })
})
