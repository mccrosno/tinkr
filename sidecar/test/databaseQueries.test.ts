import { Database } from 'bun:sqlite'
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Grants } from '../src/grants'
import { toolReadsOutside } from '../src/outsideContent'
import { QUERY_DATA_TOOL } from '../src/pluginTools'
import { querySqlite, runSqlite, SQLITE_FLAG } from '../src/sqlite'
import { gateTinkrTool, ToolApprovals, type ToolGate } from '../src/tinkrGate'
import { decide } from '../src/tools'

const QUERY = 'from: db:ops\nquery: select 1'

function gate(over: Partial<ToolGate> = {}, answer: 'allow' | 'deny' = 'allow') {
  const cards: { summary: string; detail: string }[] = []
  const it: ToolGate = {
    turnId: 't',
    who: 'Claude',
    askApp: async () => ({ text: '', isError: false }),
    askUser: async (card) => (cards.push({ summary: card.summary, detail: card.detail }), answer),
    approvals: new ToolApprovals(),
    grants: new Grants(),
    session: () => 's',
    planning: false,
    ...over,
  }
  return { it, cards, run: (query: string, extra = {}) => gateTinkrTool(QUERY_DATA_TOOL, { query, ...extra }, it) }
}

describe('query_data on a database', () => {
  test('a file or typed rows are not asked about, and carry no approval', async () => {
    const g = gate()
    expect(await g.run('from: data.csv', { approval: 'made-up' })).toEqual({ input: { query: 'from: data.csv' } })
    expect(g.cards).toEqual([])
  })

  test('asked every time, bypass and auto included, with the query shown', async () => {
    const g = gate({ bypass: true, auto: true })
    const first = await g.run(QUERY)
    await g.run(QUERY)
    expect(g.cards).toEqual([{ summary: 'ops', detail: QUERY }, { summary: 'ops', detail: QUERY }])
    const { approval } = (first as { input: { approval: string } }).input
    expect(g.it.approvals.takeQuery('other-turn', approval)).toBeUndefined()
    expect(g.it.approvals.takeQuery('t', approval)).toBe(QUERY)
    expect(g.it.approvals.takeQuery('t', approval)).toBeUndefined()
  })

  test('refused when declined or while planning', async () => {
    expect(await gate({}, 'deny').run(QUERY)).toHaveProperty('refused')
    const planning = gate({ planning: true, bypass: true })
    expect(await planning.run(QUERY)).toHaveProperty('refused')
    expect(planning.cards).toEqual([])
  })

  test('its answer counts as content from outside', () => {
    expect(toolReadsOutside(QUERY_DATA_TOOL, { query: QUERY }, '/project')).toBe(true)
  })

  test("an agent can't write the connections file", () => {
    const plugins = join(tmpdir(), 'tk', 'plugins')
    const policy = decide('Write', { file_path: join(tmpdir(), 'tk', 'data-connections.json') }, undefined, plugins)
    expect(policy.kind).toBe('deny')
  })
})

describe('SQLite', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tk-sqlite-'))
  const file = join(dir, 'a.db')
  const made = new Database(file)
  made.run('create table sales (region text, total integer)')
  made.run("insert into sales values ('north', 3), ('south', null)")
  made.close()
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  test('reads columns and rows', () => {
    expect(querySqlite({ file, sql: 'select region, total from sales', maxRows: 10 })).toEqual({ columns: ['region', 'total'], rows: [['north', 3], ['south', null]] })
    expect(() => querySqlite({ file, sql: 'select * from sales', maxRows: 1 })).toThrow('more than 1')
  })

  test("can't change the database or make another", () => {
    const other = join(dir, 'other.db')
    const attempts = ['with x as (select 1) delete from sales', `select 1; delete from sales`, `select 1; attach database '${other}' as o; create table o.t (a)`]
    for (const sql of attempts) {
      try {
        querySqlite({ file, sql, maxRows: 10 })
      } catch {
        // Refusing is fine; so is running only the first statement.
      }
    }
    expect(querySqlite({ file, sql: 'select count(*) as n from sales', maxRows: 10 }).rows).toEqual([[2]])
    expect(existsSync(other)).toBe(false)
  })

  test('runs in a process of its own, which is stopped when too slow', async () => {
    const command = [process.execPath, join(import.meta.dir, '..', 'src', 'main.ts'), SQLITE_FLAG]
    expect((await runSqlite({ file, sql: 'select region from sales limit 1', maxRows: 10 }, command)).rows).toEqual([['north']])
    const forever = 'with recursive n(i) as (select 1 union all select i + 1 from n) select count(*) from n'
    await expect(runSqlite({ file, sql: forever, maxRows: 10 }, command, 500)).rejects.toThrow('stopped')
  }, 20_000)
})
