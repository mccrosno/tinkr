// Databases and plugins' sources. Reading one runs something, and the query may be a
// model's, so nothing runs because a card is drawn: the loader says what would run
// (`NeedsApproval`), the user presses Run, and the answer is kept until Tinkr closes.

import { gatedSource, type GatedSource } from '../../shared/data/sources'
import { checkSize, DataError, type Table } from '../../shared/data/table'
import { tableFrom } from '../../shared/data/read'
import { tauriRunner, type ProgramRunner } from '../plugins/programs'
import { connectionNamed, KIND_LABELS, type Connection } from './connections'
import { QUERY_MS, runSql, type SqliteRunner } from './database'

export interface Fetched {
  table: Table
  at: Date
  ms: number
}

/** Something that has to be run, and hasn't been. */
export class NeedsApproval extends DataError {
  constructor(
    readonly key: string,
    /** What it runs on, such as "ops-db · SQL Server". */
    readonly title: string,
    /** The query, or the source's own text, shown before running. */
    readonly text: string,
    readonly run: () => Promise<Fetched>,
  ) {
    super(`This reads ${title}, which only runs when you press Run.`)
  }
}

export interface PluginSource {
  plugin: string
  load(rest: string): Promise<{ columns: string[]; rows: unknown[][] }>
}

const sources = new Map<string, PluginSource>()
const kept = new Map<string, Fetched>()
const running = new Map<string, Promise<Fetched>>()
const listeners = new Map<string, Set<() => void>>()

let programs: ProgramRunner = tauriRunner
let sqlite: SqliteRunner = async () => {
  throw new DataError('SQLite files are read by the agent\'s process, which isn\'t running.')
}

/** Set at startup (and by tests). */
export function setRunners(runners: { programs?: ProgramRunner; sqlite?: SqliteRunner }) {
  programs = runners.programs ?? programs
  sqlite = runners.sqlite ?? sqlite
}

/** The Test button: whether a connection answers. Throws why not. */
export async function testConnection(connection: Connection): Promise<void> {
  await runSql(connection, 'SELECT 1 AS ok', programs, sqlite)
}

/** Add a plugin's source. Returns how to remove it. */
export function addSource(name: string, source: PluginSource): () => void {
  if (!/^[a-z][a-z0-9-]+$/.test(name) || name === 'db') throw new Error(`"${name}" can't name a data source: use two or more small letters, digits and "-" (not "db").`)
  if (sources.has(name)) throw new Error(`There is already a data source called "${name}".`)
  sources.set(name, source)
  return () => {
    if (sources.get(name) !== source) return
    sources.delete(name)
    forgetResults()
  }
}

export const sourceNames = () => [...sources.keys()].sort()

/** Forget what was read, so the next look asks again: a connection or a source changed. */
export function forgetResults() {
  kept.clear()
}

/** Hear when the user's run of `key` has finished. Returns how to stop. */
export function onFetched(key: string, listener: () => void): () => void {
  const set = listeners.get(key) ?? new Set()
  listeners.set(key, set.add(listener))
  return () => {
    set.delete(listener)
    if (!set.size) listeners.delete(key)
  }
}

export const sourceKey = (from: string, query: string | undefined) => JSON.stringify([from, query ?? ''])

/** What a source is called in a card's header and in questions to the user. */
export function sourceTitle(from: string): string {
  const source = gatedSource(from)
  if (!source) return from
  if (source.kind !== 'db') return from
  const connection = connectionNamed(source.rest)
  return connection ? `${connection.name} · ${KIND_LABELS[connection.kind]}` : source.rest
}

/** The function that reads a source, after checking it can be. */
function reader(source: GatedSource, query: string | undefined): () => Promise<Table> {
  if (source.kind === 'db') {
    const connection = connectionNamed(source.rest)
    if (!connection) throw new DataError(`There is no database connection called "${source.rest}". The user adds them in Settings > Data connections.`)
    if (!query) throw new DataError('A database needs "query:" followed by the SQL.')
    return () => runSql(connection, query, programs, sqlite)
  }
  const plugin = sources.get(source.kind)
  if (!plugin) throw new DataError(`There is no data source called "${source.kind}:". Data comes from a file in the chat's folder, rows typed in the block, or a database connection.`)
  return async () => fromPlugin(await withTimeout(plugin.load(query ? `${source.rest}\n${query}`.trim() : source.rest), source.kind))
}

function withTimeout<T>(work: Promise<T>, name: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new DataError(`The "${name}:" source took more than ${QUERY_MS / 1000} seconds.`)), QUERY_MS)))
  return Promise.race([Promise.resolve(work), late]).finally(() => clearTimeout(timer))
}

/** A plugin's answer, checked and typed like any other table. */
function fromPlugin(result: { columns: string[]; rows: unknown[][] }): Table {
  if (!result || !Array.isArray(result.columns) || !Array.isArray(result.rows)) throw new DataError('The source didn\'t answer with columns and rows.')
  checkSize(result.columns.length, result.rows.length)
  const text = (v: unknown) => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v))
  return tableFrom(result.columns.map(String), result.rows.map((row) => result.columns.map((_, i) => text(Array.isArray(row) ? row[i] : null))))
}

/** Run now, whatever was kept: only for something the user said yes to. */
export function fetchSource(from: string, query: string | undefined): Promise<Fetched> {
  const source = gatedSource(from)!
  const key = sourceKey(from, query)
  let work = running.get(key)
  if (work) return work
  const read = reader(source, query)
  const started = Date.now()
  work = read()
    .then((table) => {
      const fetched = { table, at: new Date(), ms: Date.now() - started }
      kept.set(key, fetched)
      // A listener may redraw a card and so remove others: those are skipped.
      const waiting = listeners.get(key)
      for (const listener of [...(waiting ?? [])]) if (waiting!.has(listener)) listener()
      return fetched
    })
    .finally(() => running.delete(key))
  running.set(key, work)
  return work
}

/** What was read before, or `NeedsApproval`. */
export function gatedData(from: string, query: string | undefined): Fetched {
  const key = sourceKey(from, query)
  const fetched = kept.get(key)
  if (fetched) return fetched
  // Check first, so a connection that doesn't exist is an error and not a Run button.
  reader(gatedSource(from)!, query)
  throw new NeedsApproval(key, sourceTitle(from), query ?? from, () => fetchSource(from, query))
}
