// What a reply's cards add to an exported chat: what the user changed in them, and for a
// card that reads a file, the numbers it shows, since the file itself isn't in the zip.
// A database or a plugin's source is never run for an export.

import type MarkdownIt from 'markdown-it'
import { parseFence } from '../../shared/data/query'
import { gatedFrom } from '../../shared/data/sources'
import { toCsv } from '../chat/blocks/csv'
import { parseDashboard, sharedSource } from '../chat/blocks/dashboard'
import { splitReply, type BlockPart } from '../chat/blocks/split'
import { blockState } from '../chat/blocks/state'
import { loadData, type ReadDataFile } from '../data/load'

export interface ExportCard {
  name: string
  title: string
  /** What the user ticked, picked or filtered; null if nothing. */
  state: unknown
  /** The card's data as CSV, for one that reads a file. */
  csv: string | null
}

/** The lines that say what data there is, without the card's own looks. */
function dataLines(source: string): string | null {
  if (gatedFrom(source)) return null
  const lines = source.split('\n').filter((l) => /^\s*(from|add|join|replace|where|derive|group|value|pivot|sort|running|rank|change|limit|columns|rename|format)\s*:/i.test(l))
  return lines.some((l) => /^\s*from\s*:/i.test(l)) ? lines.join('\n') : null
}

async function csvOf(block: BlockPart, folder: string | null, read?: ReadDataFile): Promise<string | null> {
  try {
    const source = block.name === 'dashboard' ? sharedSource(parseDashboard(block.source)) : block.source
    const lines = ['chart', 'table', 'stats', 'dashboard'].includes(block.name) ? dataLines(source) : null
    if (lines === null) return null
    const data = await loadData(parseFence(lines).query, folder, read)
    return toCsv({ columns: data.columns.map((c) => c.name), rows: data.rows })
  } catch {
    // The file is gone or the card was wrong: the card's own text is still in the chat.
    return null
  }
}

export async function cardsIn(md: MarkdownIt, text: string, isCard: (name: string) => boolean, folder: string | null, read?: ReadDataFile): Promise<ExportCard[]> {
  const blocks = splitReply(md, text, isCard).filter((p): p is BlockPart => p.kind === 'block' && p.closed)
  const cards = await Promise.all(
    blocks.map(async (b) => ({ name: b.name, title: b.title, state: blockState(b.name, b.source).get(), csv: await csvOf(b, folder, read) })),
  )
  return cards.filter((c) => c.state !== null || c.csv !== null)
}
