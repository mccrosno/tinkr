// Running one query on a connection. SQL Server and PostgreSQL go through their own
// command-line programs (`sqlcmd`, `psql`), started without a shell and signing in as the
// user already can; SQLite is read by the sidecar, read-only.

import { readData, tableFrom } from '../../shared/data/read'
import { queryProblem } from '../../shared/data/sources'
import { checkSize, DataError, type Table, type Value } from '../../shared/data/table'
import type { ProgramRequest, ProgramRunner } from '../plugins/programs'
import type { Connection } from './connections'

export const QUERY_ROWS = 10_000
export const QUERY_MS = 30_000

/** What the sidecar answers for a SQLite file: values as JSON has them. */
export type SqliteRunner = (file: string, sql: string, maxRows: number) => Promise<{ columns: string[]; rows: (string | number | null)[][] }>

/** Between sqlcmd's columns: a character data doesn't have. */
const UNIT = '\u001f'

export function sqlcmdRequest(c: Extract<Connection, { kind: 'sqlserver' }>, query: string): ProgramRequest {
  return {
    program: 'sqlcmd',
    // -E: the Windows sign-in. -X1 and -x: no commands of sqlcmd's own and no variables.
    args: ['-S', c.server, '-d', c.database, '-E', '-X1', '-x', '-b', '-W', '-w', '65535', '-f', '65001', '-s', UNIT, '-Q', `SET NOCOUNT ON;\n${query}`],
    cwd: null,
    input: null,
    timeoutMs: QUERY_MS,
  }
}

export function psqlRequest(c: Extract<Connection, { kind: 'postgres' }>, query: string): ProgramRequest {
  return {
    program: 'psql',
    // -w: never ask for a password (there is nobody to type it). -X: no startup file.
    args: ['-h', c.host, '-p', String(c.port), '-d', c.database, '-U', c.user, '-w', '-X', '-v', 'ON_ERROR_STOP=1', '--csv', '-c', query],
    cwd: null,
    input: null,
    timeoutMs: QUERY_MS,
    env: { PGOPTIONS: '-c default_transaction_read_only=on', PGCONNECT_TIMEOUT: '10', PGCLIENTENCODING: 'UTF8' },
  }
}

/** sqlcmd's text: the names, a line of dashes, then the rows. */
export function readSqlcmd(output: string): Table {
  const lines = output.split(/\r?\n/)
  const start = lines.findIndex((line, i) => i > 0 && /^[-\u001f]+$/.test(line) && line.includes('-'))
  if (start < 1) throw new DataError(output.trim() ? output.trim().slice(0, 500) : 'The query gave no result. Use a SELECT.')
  const header = lines[start - 1]!.split(UNIT)
  const rows: (string | null)[][] = []
  for (const line of lines.slice(start + 1)) {
    if (!line) break
    const row = line.split(UNIT)
    if (row.length !== header.length) throw new DataError('A value in the result has a line break in it, which sqlcmd can\'t pass on. Remove it in the query (REPLACE).')
    rows.push(row.map((v) => (v === 'NULL' ? null : v)))
    if (rows.length > QUERY_ROWS) throw tooManyRows()
  }
  return tableFrom(header, rows)
}

const tooManyRows = () => new DataError(`The query gives more than ${QUERY_ROWS.toLocaleString('en-US')} rows. Narrow it, or total in the query.`)

async function program(request: ProgramRequest, run: ProgramRunner): Promise<string> {
  let result
  try {
    result = await run(request)
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e)
    throw new DataError(`Couldn't run ${request.program}: ${why}. It needs to be installed and on the PATH.`)
  }
  if (result.code !== 0) throw new DataError((result.stderr.trim() || result.stdout.trim() || `${request.program} failed.`).slice(0, 500))
  // Output that was cut short would be a wrong answer, not a shorter one.
  if (result.truncated) throw new DataError('The result is too large. Narrow the query, or total in it.')
  return result.stdout
}

export async function runSql(c: Connection, query: string, run: ProgramRunner, sqlite: SqliteRunner): Promise<Table> {
  const problem = queryProblem(c.kind, query)
  if (problem) throw new DataError(problem)
  if (c.kind === 'sqlserver') return readSqlcmd(await program(sqlcmdRequest(c, query), run))
  if (c.kind === 'postgres') {
    const table = readData(await program(psqlRequest(c, query), run), 'csv')
    if (table.rows.length > QUERY_ROWS) throw tooManyRows()
    return table
  }
  const { columns, rows } = await sqlite(c.file, query, QUERY_ROWS)
  checkSize(columns.length, rows.length)
  // Text is typed as a CSV's is (a date is stored as text); numbers stay numbers.
  const asText = tableFrom(columns, rows.map((row) => row.map((v) => (v === null ? null : String(v)))))
  return {
    columns: asText.columns.map((column, i) => (rows.every((r) => r[i] === null || typeof r[i] === 'number') && column.type === 'text' ? { ...column, type: 'number' } : column)),
    rows: asText.rows.map((row, r) => row.map((v, i): Value => (typeof rows[r]![i] === 'number' && asText.columns[i]!.type !== 'bool' ? (rows[r]![i] as number) : v))),
  }
}
