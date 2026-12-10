// What `api.agent` shows plugins of a chat: its rows, to-do list and the Chats list.
// Plain functions over the store's data, tested without a page (test/pluginChats.test.ts).
//
// Questions, permission cards and their answers are never part of it. Anything new in the
// chat stays out until it is added here.

import type { AgentName, AgentTodo, ChatEntry, ChatListing } from '../plugins/api'
import type { Artifact, ChatSummary, TodoItem } from '../agent/types'
import type { ChatMessage } from '../stores/chat'

/** Tools whose line in the chat is part of a question or a plan put to the user. */
const ASKING = new Set(['AskUserQuestion', 'ExitPlanMode'])
export const toolSummary = (name: string, summary: string) => (ASKING.has(name) ? '' : summary)

const dataUrl = (mediaType: string, data: string) => (data ? { src: `data:${mediaType};base64,${data}` } : {})

function shown(a: Artifact): ChatEntry['artifact'] | null {
  const title = a.title ? { title: a.title } : {}
  if (a.kind === 'image' || a.kind === 'audio') return { kind: a.kind, ...title, ...dataUrl(a.mediaType, a.data) }
  if (a.kind === 'html') return { kind: 'page', ...title, html: a.html }
  return null
}

/** One message as a plugin sees it, or null for what it doesn't see. */
function entry(m: ChatMessage): ChatEntry | null {
  const key = String(m.id)
  switch (m.role) {
    case 'user':
      return {
        key,
        role: 'user',
        text: m.text,
        ...(m.attachments ? { attachments: m.attachments.map(({ name, mediaType, data }) => ({ name, mediaType, ...(data ? { data } : {}) })) } : {}),
      }
    case 'assistant':
      // The empty row that only carries a turn's summary line isn't a message.
      return m.text ? { key, role: 'assistant', text: m.text } : null
    case 'error':
    case 'notice':
      return { key, role: m.role, text: m.text }
    case 'tool':
      return m.tool ? { key, role: 'tool', text: '', tool: { name: m.tool.name, summary: toolSummary(m.tool.name, m.tool.summary), status: m.tool.status } } : null
    case 'artifact': {
      const artifact = m.artifact && shown(m.artifact)
      return artifact ? { key, role: 'artifact', text: '', artifact } : null
    }
    default:
      return null // permission and question cards, started chats, slash command output
  }
}

export const chatEntries = (messages: ChatMessage[]): ChatEntry[] => messages.flatMap((m) => entry(m) ?? [])

/**
 * Changes when a row a plugin can see is added, goes or changes. Cheaper than building
 * the rows: no text or picture is copied.
 */
export function entriesSignature(messages: ChatMessage[]): string {
  let out = ''
  for (const m of messages) {
    if (m.role === 'permission' || m.role === 'spawn' || m.role === 'local' || (m.role === 'assistant' && !m.text)) continue
    const data = m.artifact && 'data' in m.artifact ? m.artifact.data.length : ''
    out += `${m.id}:${m.text.length}:${m.tool?.status ?? ''}:${data};`
  }
  return out
}

export const agentTodos = (items: TodoItem[]): AgentTodo[] => items.map(({ text, status }) => ({ text, status }))

/** An open chat, as far as the list needs it. */
export interface OpenChat {
  id: string
  sessionId: string | null
  title: string
  folder: string | null
  agent: AgentName
  status: ChatListing['status']
  onScreen: boolean
  /** Nothing has been said in it yet. */
  empty: boolean
}

/** The saved chats, with the open ones that aren't among them first. */
export function chatListings(saved: ChatSummary[], open: OpenChat[]): ChatListing[] {
  const bySession = new Map(open.flatMap((c) => (c.sessionId ? [[c.sessionId, c] as const] : [])))
  const seen = new Set<string>()
  const listed: ChatListing[] = []
  for (const c of saved) {
    if (seen.has(c.sessionId)) continue
    seen.add(c.sessionId)
    const live = bySession.get(c.sessionId)
    listed.push({
      id: live?.id ?? null,
      sessionId: c.sessionId,
      title: c.title,
      folder: c.folder,
      agent: c.agent ?? 'claude',
      status: live?.status ?? 'idle',
      onScreen: live?.onScreen ?? false,
    })
  }
  const unlisted = open.filter((c) => (c.sessionId ? !seen.has(c.sessionId) : !c.empty))
  return [...unlisted.map(({ empty: _, ...c }) => c), ...listed]
}
