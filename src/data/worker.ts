// Parsing and querying a large file away from the window's thread (see load.ts).

import { readData, type DataFormat } from '../../shared/data/read'
import { runQuery, type Query } from '../../shared/data/query'

self.onmessage = (e: MessageEvent<{ text: string; format: DataFormat; query: Query }>) => {
  const { text, format, query } = e.data
  try {
    self.postMessage({ result: runQuery(readData(text, format), query) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
