// Parsing and querying a large file away from the window's thread (see load.ts).

import { readData, type DataFormat } from '../../shared/data/read'
import { runQuery, type Query } from '../../shared/data/query'
import type { Table } from '../../shared/data/table'

self.onmessage = (e: MessageEvent<{ text: string; format: DataFormat; query: Query; others: Record<string, Table> }>) => {
  const { text, format, query, others } = e.data
  try {
    self.postMessage({ result: runQuery(readData(text, format), query, others) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
