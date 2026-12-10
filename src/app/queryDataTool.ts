// The agent's query_data: run a card's data lines and say what comes out, so it can look at
// a file and check a number before writing the card. It reads through the same loader as
// the cards, so it can reach exactly what a card can.

import { parseFence } from '../../shared/data/query'
import { gatedSource } from '../../shared/data/sources'
import { formatValue } from '../../shared/data/table'
import { CHART_OPTIONS } from '../chat/blocks/dataChart'
import { STATS_OPTIONS } from '../chat/blocks/statsData'
import { loadData, type ReadDataFile } from '../data/load'

const MAX_ROWS = 50
const MAX_CHARS = 8_000

/** A cell on one line, in quotes if it holds a comma or a quote. */
const cell = (text: string) => {
  const flat = text.replace(/\s*\n\s*/g, ' ').slice(0, 200)
  return /[",]/.test(flat) ? `"${flat.replaceAll('"', '""')}"` : flat
}

export async function queryDataTool(source: string, folder: string | null, read?: ReadDataFile, approved = false): Promise<{ text: string; isError: boolean }> {
  try {
    // A card's text can be given as it is: its drawing lines are ignored here.
    const { query } = parseFence(source, [...CHART_OPTIONS, ...STATS_OPTIONS, 'totals', 'page', 'rowgroups'])
    // An agent's call never uses what a card was given leave to run: it is asked itself.
    if (gatedSource(query.from) && !approved) throw new Error("Not run: Tinkr didn't approve this call.")
    const data = await loadData(query, folder, read, approved)
    const head = [
      `${data.file ?? 'The typed rows'}: ${data.sourceRows} rows. Result: ${data.rows.length} rows.`,
      `Columns: ${data.columns.map((c) => `${c.name} (${c.type})`).join(', ')}`,
      '',
      data.columns.map((c) => cell(c.name)).join(','),
    ]
    const lines: string[] = []
    let used = head.join('\n').length
    for (const row of data.rows.slice(0, MAX_ROWS)) {
      const line = row.map((v) => cell(formatValue(v))).join(',')
      used += line.length + 1
      if (used > MAX_CHARS) break
      lines.push(line)
    }
    if (lines.length < data.rows.length) lines.push(`(only the first ${lines.length} rows are shown here; use where:, group: or limit: to see others)`)
    return { text: [...head, ...lines].join('\n').slice(0, MAX_CHARS), isError: false }
  } catch (e) {
    return { text: e instanceof Error ? e.message : String(e), isError: true }
  }
}
