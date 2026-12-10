// The one place data is loaded from: data cards, plugins' cards (`block.data()`) and the
// agent's `query_data` all come through here, so the rules about which files may be read
// are in one place. The check that follows links is Rust's `read_data_file`.

import { invoke } from '@tauri-apps/api/core'
import { formatOf, readData, type DataFormat } from '../../shared/data/read'
import { runQuery, typedRows, type Query, type Result } from '../../shared/data/query'
import { gatedSource } from '../../shared/data/sources'
import { DataError, type Table } from '../../shared/data/table'
import { fetchSource, gatedData } from './gated'

export interface Loaded extends Result {
  /** The file (or source) as the card named it, or null for typed rows. */
  file: string | null
  readAt: Date
  /** Set for a database or a plugin's source. */
  ran?: { ms: number }
}

export type ReadDataFile = (folder: string, file: string) => Promise<Uint8Array>

const readFromDisk: ReadDataFile = async (folder, file) => new Uint8Array(await invoke<ArrayBuffer>('read_data_file', { folder, file }))

/** Above this, parsing happens in a worker so the window doesn't stall. */
const WORKER_BYTES = 1024 * 1024

function inWorker(text: string, format: DataFormat, query: Query, others: Record<string, Table>): Promise<Result> {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  return new Promise<Result>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<{ result?: Result; error?: string }>) =>
      e.data.result ? resolve(e.data.result) : reject(new DataError(e.data.error ?? "Couldn't read the data."))
    worker.onerror = (e) => reject(new DataError(e.message || "Couldn't read the data."))
    worker.postMessage({ text, format, query, others })
  }).finally(() => worker.terminate())
}

/**
 * Run a query. `folder` is the chat's, or null for a chat without one, which can use
 * typed rows only. A database or a plugin's source throws `NeedsApproval` unless it was
 * run before, or `approved` says the user has just said yes (the agent's `query_data`).
 */
export async function loadData(query: Query, folder: string | null, read: ReadDataFile = readFromDisk, approved = false): Promise<Loaded> {
  const readAt = new Date()
  const gated = gatedSource(query.from)
  if (query.query !== undefined && !gated) throw new DataError('"query:" is for a database: "from: db:<connection>".')
  // The files matched in are read by the same rules as the source, before anything runs.
  const others: Record<string, Table> = {}
  for (const { file } of query.join ?? []) {
    const { text, format } = await readFile(file, folder, read)
    others[file] = readData(text, format)
  }
  if (query.from === null) return { ...runQuery(typedRows(query), query, others), file: null, readAt }
  const file = query.from
  if (gated) {
    const fetched = approved ? await fetchSource(file, query.query) : gatedData(file, query.query)
    return { ...runQuery(fetched.table, query, others), file, readAt: fetched.at, ran: { ms: fetched.ms } }
  }
  const { text, format, bytes } = await readFile(file, folder, read)
  const result = bytes > WORKER_BYTES && typeof Worker !== 'undefined' ? await inWorker(text, format, query, others) : runQuery(readData(text, format), query, others)
  return { ...result, file, readAt }
}

async function readFile(file: string, folder: string | null, read: ReadDataFile) {
  if (/^[a-z][a-z0-9+.-]+:\//i.test(file)) throw new DataError(`"${file}" isn't a file. Data comes from a file in the chat's folder, or from rows typed in the block.`)
  if (!folder) throw new DataError('This chat has no folder, so it can only use rows typed in the block ("rows:").')
  const format = formatOf(file)
  if (!format) throw new DataError(`"${file}" isn't a .csv, .tsv, .json or .jsonl file.`)
  let bytes: Uint8Array
  try {
    bytes = await read(folder, file)
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e)
    throw new DataError(`${why.charAt(0).toUpperCase()}${why.slice(1)}.`)
  }
  return { text: new TextDecoder().decode(bytes), format, bytes: bytes.length }
}
