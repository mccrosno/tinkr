// Searching and reading past chats. Every call is bounded in time, bytes read and size of
// answer; a search that stops early says how far it got and gives a cursor to go on.

import type { AgentId } from '../../../shared/agents'
import type { ChatProjectEntry } from '../../../shared/chatProject'
import type { ChatMessage } from './extract'
import { allChats, folderLabel, loadMessages, newestFirst, projectTest, type PastChat } from './sources'

/** The bounds of one call. (An object so tests can lower them.) */
export const LIMITS = {
  timeMs: 10_000,
  bytes: 200_000_000,
  results: 8,
  /** The most one call may ask for (a project of 70 chats can be listed in one go). */
  maxResults: 100,
  snippets: 3,
  snippetChars: 240,
  readMessages: 20,
  messageChars: 2000,
  totalChars: 12_000,
}

export interface SearchRequest {
  query?: string
  allProjects?: boolean
  agent?: AgentId
  limit?: number
  cursor?: string
  project?: string
  /** The chat doing the searching, which is left out. */
  exclude?: string | null
  /** Chats of the chat's chat project: searched along with this project's, whatever their folder. */
  projectChats?: readonly string[]
  /** Every chat project, to name each result's. */
  projects?: readonly ChatProjectEntry[]
  /**
   * Only the chats of this chat project, in any folder. The caller has already checked that
   * the chat may reach it: this is a narrowing of what was allowed, or what the user approved.
   */
  inChatProject?: ChatProjectEntry
}

export interface Snippet {
  message: number
  text: string
}

export interface SearchResult {
  chat_id: string
  title: string
  agent: AgentId
  folder: string
  /** The chat project it is in; left out for a chat in none. */
  project?: string
  date: string
  snippets: Snippet[]
  /** The matching text is word for word that of this result above (a forked chat). */
  same_as?: string
}

const dateOf = (ms: number) => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : 'unknown')

/** Where the last call stopped: the last chat it looked at. It holds no scope of its own. */
const encodeCursor = (c: PastChat) => Buffer.from(JSON.stringify([c.date, c.id])).toString('base64url')

function decodeCursor(cursor: string) {
  try {
    const [date, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (typeof date === 'number' && typeof id === 'string') return { date, id }
  } catch {
    // reported below
  }
  throw new Error('That cursor is not one chats_search gave. Search again without it.')
}

const escape = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')

/** A piece of `text` of at most `snippetChars`, around the position `at`. */
function around(text: string, at: number) {
  const room = LIMITS.snippetChars - 2 // for the two "…"
  const start = Math.max(0, Math.min(at - Math.floor(room / 3), text.length - room))
  const piece = text.slice(start, start + room).replace(/\s+/g, ' ').trim()
  return `${start > 0 ? '…' : ''}${piece}${start + room < text.length ? '…' : ''}`
}

/**
 * Does the chat hold every term (in any message, or its title)? If so, up to three
 * snippets, from the messages with the most terms; those not already in `shown` first.
 */
export function match(title: string, messages: ChatMessage[], terms: RegExp[], shown: ReadonlyMap<string, string>) {
  const inTitle = terms.map((t) => t.test(title))
  const found = [...inTitle]
  const hits: { message: number; count: number; at: number }[] = []
  messages.forEach((m, message) => {
    let count = 0
    let at = -1
    terms.forEach((term, i) => {
      const hit = term.exec(m.text)
      if (!hit) return
      found[i] = true
      count++
      if (at < 0 || hit.index < at) at = hit.index
    })
    if (count) hits.push({ message, count, at })
  })
  if (!found.every(Boolean)) return null
  hits.sort((a, b) => b.count - a.count || a.message - b.message)

  const snippets: Snippet[] = []
  const own = new Set<string>()
  let sameAs: string | undefined
  for (const hit of hits) {
    if (snippets.length >= LIMITS.snippets) break
    const text = around(messages[hit.message]!.text, hit.at)
    const earlier = shown.get(text)
    if (earlier !== undefined) sameAs ??= earlier
    else if (!own.has(text)) {
      own.add(text)
      snippets.push({ message: hit.message, text })
    }
  }
  snippets.sort((a, b) => a.message - b.message)
  return { snippets, sameAs: snippets.length ? undefined : sameAs }
}

export async function searchChats(request: SearchRequest) {
  const started = Date.now()
  const terms = (request.query ?? '').split(/\s+/).filter(Boolean).map((t) => new RegExp(escape(t), 'iu'))
  const limit = request.limit ?? LIMITS.results
  const after = request.cursor ? decodeCursor(request.cursor) : null
  const inProject = await projectTest(request.project)
  const also = new Set(request.projectChats ?? [])
  const only = request.inChatProject ? new Set(request.inChatProject.chats) : null
  const projectOf = new Map<string, string>()
  for (const p of request.projects ?? []) for (const id of p.chats) projectOf.set(id, p.name)
  const chats = (await allChats()).filter(
    (c) =>
      c.id !== request.exclude &&
      (only ? only.has(c.id) : request.allProjects || inProject(c) || also.has(c.id)) &&
      (!request.agent || c.agent === request.agent),
  )
  const left = after ? chats.filter((c) => newestFirst(after, c) < 0) : chats

  const results: SearchResult[] = []
  /** Snippet text -> the chat it was first shown for. */
  const shown = new Map<string, string>()
  let looked = 0
  let bytes = 0
  for (const chat of left) {
    // At least one chat per call, so a cursor always moves on.
    if (results.length >= limit || (looked > 0 && (Date.now() - started >= LIMITS.timeMs || bytes >= LIMITS.bytes))) break
    looked++
    let found: ReturnType<typeof match> = { snippets: [], sameAs: undefined }
    if (terms.length) {
      const loaded = await loadMessages(chat)
      if (!loaded) continue
      bytes += loaded.bytes
      found = match(chat.title, loaded.messages, terms, shown)
    }
    if (!found) continue
    for (const s of found.snippets) shown.set(s.text, chat.id)
    results.push({
      chat_id: chat.id,
      title: chat.title,
      agent: chat.agent,
      folder: folderLabel(chat),
      ...(projectOf.has(chat.id) ? { project: projectOf.get(chat.id) } : {}),
      date: dateOf(chat.date),
      snippets: found.snippets,
      ...(found.sameAs ? { same_as: found.sameAs } : {}),
    })
  }
  const next = looked < left.length ? encodeCursor(left[looked - 1]!) : undefined
  return {
    results,
    searched: `searched ${chats.length - left.length + looked} of ${chats.length}`,
    ...(next ? { next_cursor: next } : {}),
  }
}

/** Messages of one chat from `from` on. `chat` must be one that was listed. */
export async function readChat(chat: PastChat, from = 0, limit = LIMITS.readMessages) {
  const loaded = await loadMessages(chat)
  if (!loaded) throw new Error("That chat's file can't be read.")
  const { messages } = loaded
  const out: { index: number; role: ChatMessage['role']; text: string; cut?: string }[] = []
  let total = 0
  let index = from
  for (; index < messages.length && out.length < limit; index++) {
    const m = messages[index]!
    const text = m.text.slice(0, LIMITS.messageChars)
    if (total + text.length > LIMITS.totalChars) break
    total += text.length
    const rest = m.text.length - text.length
    out.push({ index, role: m.role, text, ...(rest ? { cut: `${rest} more characters not shown` } : {}) })
  }
  return {
    chat_id: chat.id,
    title: chat.title,
    agent: chat.agent,
    folder: folderLabel(chat),
    date: dateOf(chat.date),
    total_messages: messages.length,
    messages: out,
    ...(index < messages.length ? { continue_from: index } : {}),
  }
}
