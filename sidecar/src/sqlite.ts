// One read-only query on a SQLite file, for the user's database connections. It runs in a
// process of its own (this program started again with SQLITE_FLAG), because a slow query
// would otherwise stop the sidecar, and can't be stopped from inside it.

import { Database } from 'bun:sqlite'
import { existsSync } from 'node:fs'
import { queryProblem } from '../../shared/data/sources'

export const SQLITE_FLAG = '--tk-sqlite'
const MAX_CHARS = 10 * 1024 * 1024

export interface SqliteJob {
  file: string
  sql: string
  maxRows: number
}

export interface SqliteResult {
  columns: string[]
  rows: (string | number | null)[][]
}

/** Run the query here and now. */
export function querySqlite({ file, sql, maxRows }: SqliteJob): SqliteResult {
  const problem = queryProblem('sqlite', sql)
  if (problem) throw new Error(problem)
  if (!existsSync(file)) throw new Error(`There is no file ${file}.`)
  const db = new Database(file, { readonly: true })
  try {
    // A read-only connection can still attach another file and write to that one.
    db.run('PRAGMA query_only = ON')
    const statement = db.prepare(sql)
    // Finalized before closing, or the file stays open.
    try {
      const rows = statement.values()
      if (rows.length > maxRows) throw new Error(`The query gives more than ${maxRows.toLocaleString('en-US')} rows. Narrow it, or total in the query.`)
      return {
        columns: [...statement.columnNames],
        rows: rows.map((row) => row.map((v) => (v === null || typeof v === 'number' || typeof v === 'string' ? v : typeof v === 'bigint' ? String(v) : typeof v === 'boolean' ? Number(v) : '(binary)'))),
      }
    } finally {
      statement.finalize()
    }
  } finally {
    db.close()
  }
}

/** The command that starts this program again to run one query. */
export function sqliteCommand(execPath = process.execPath, main = Bun.main): string[] {
  // A compiled sidecar is its own program; from source it's `bun` and the entry file.
  return /\$bunfs|~BUN/.test(main) ? [execPath, SQLITE_FLAG] : [execPath, main, SQLITE_FLAG]
}

/** Run the query in a child process, stopped if it takes too long. */
export async function runSqlite(job: SqliteJob, command = sqliteCommand(), timeoutMs = 30_000): Promise<SqliteResult> {
  const child = Bun.spawn(command, { stdin: new TextEncoder().encode(JSON.stringify(job)), stdout: 'pipe', stderr: 'ignore' })
  let late = false
  const timer = setTimeout(() => {
    late = true
    child.kill()
  }, timeoutMs)
  try {
    const text = await new Response(child.stdout).text()
    await child.exited
    if (late) throw new Error(`The query took more than ${timeoutMs / 1000} seconds and was stopped.`)
    let answer: { result?: SqliteResult; error?: string }
    try {
      answer = JSON.parse(text)
    } catch {
      throw new Error("Couldn't read the database.")
    }
    if (!answer.result) throw new Error(answer.error ?? "Couldn't read the database.")
    return answer.result
  } finally {
    clearTimeout(timer)
  }
}

/** The child's side: the job on stdin, the answer on stdout. */
export async function sqliteChild(): Promise<void> {
  let answer: { result?: SqliteResult; error?: string }
  try {
    answer = { result: querySqlite(JSON.parse(await Bun.stdin.text())) }
    if (JSON.stringify(answer).length > MAX_CHARS) answer = { error: 'The result is too large. Narrow the query, or total in it.' }
  } catch (e) {
    answer = { error: e instanceof Error ? e.message : String(e) }
  }
  await Bun.write(Bun.stdout, JSON.stringify(answer))
}
