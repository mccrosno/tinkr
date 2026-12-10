// The text of a past chat: only what the user and the assistant said. Pure, so it's
// tested without any files.
//
// Tool calls and tool results are always dropped. Results matter most: a search's own
// results are tool results, and keeping them would make every search match itself.

import type { HistoryItem } from '../../../shared/protocol'
import { isBookkeeping } from '../history'

export interface ChatMessage {
  role: 'user' | 'assistant'
  text: string
}

/** Blocks that Claude Code and Tinkr add to a message; nobody in the chat wrote them. */
const INJECTED = ['system-reminder', 'selection', 'card','tinkr-memory', 'ide_opened_file', 'ide_selection']
const CLOSED = new RegExp(`<(${INJECTED.join('|')})(?=[\\s>])[^>]*>[\\s\\S]*?</\\1>`, 'g')
const UNCLOSED = new RegExp(`<(${INJECTED.join('|')})(?=[\\s>]|$)[\\s\\S]*$`)

/** A message's text without injected blocks and inline base64, with plain line ends. */
export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(CLOSED, '')
    .replace(/data:[\w.+/-]*;base64,[A-Za-z0-9+/=]+/g, '[data]')
    .trim()
}

/** For titles, which are cut short and so may hold a block that never closes. */
export const cleanTitle = (text: string) => cleanText(text).replace(UNCLOSED, '').trim()

/** What a user's text block says, or '' if Claude Code wrote it. */
function userText(raw: string) {
  const text = cleanText(raw)
  // `<bash-…>` is a "!" command run in the CLI, and its output.
  return isBookkeeping(text) || text.startsWith('<bash-') ? '' : text
}

/** The text blocks of a message; images, documents, thinking and tool blocks are not text. */
function textBlocks(content: unknown): string[] {
  if (typeof content === 'string') return [content]
  if (!Array.isArray(content)) return []
  return content.flatMap((b) => (b?.type === 'text' && typeof b.text === 'string' ? [b.text as string] : []))
}

/**
 * The messages of a Claude Code transcript (JSON lines), in file order. Every branch in
 * the file is read, so parts the user rewound away from are included; compaction keeps
 * the earlier messages in the file, and its summary is left out.
 */
export function fromTranscript(jsonl: string): ChatMessage[] {
  const messages: ChatMessage[] = []
  const seen = new Set<string>()
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue
    let e: any
    try {
      e = JSON.parse(line)
    } catch {
      continue // a line cut off when the app or the CLI was killed
    }
    if (e?.type !== 'user' && e?.type !== 'assistant') continue
    if (e.isSidechain || e.isMeta || e.isCompactSummary || e.isVisibleInTranscriptOnly || e.parent_tool_use_id) continue
    if (e.message?.model === '<synthetic>') continue
    if (typeof e.uuid === 'string') {
      if (seen.has(e.uuid)) continue
      seen.add(e.uuid)
    }
    const blocks = textBlocks(e.message?.content)
    const text = blocks
      .map(e.type === 'user' ? userText : cleanText)
      .filter(Boolean)
      .join('\n\n')
    if (text) messages.push({ role: e.type, text })
  }
  return messages
}

/** The messages of Tinkr's copy of another agent's chat. */
export function fromItems(items: HistoryItem[]): ChatMessage[] {
  return items.flatMap((item): ChatMessage[] => {
    if (item?.kind !== 'user' && item?.kind !== 'assistant') return []
    if (typeof item.text !== 'string') return []
    const text = item.kind === 'user' ? userText(item.text) : cleanText(item.text)
    return text ? [{ role: item.kind, text }] : []
  })
}
