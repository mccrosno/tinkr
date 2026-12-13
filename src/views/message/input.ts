// The chat log's rows: pure helpers (docs/design/skins-3.1.0.md §5 and §6.3). A row's VM is
// built from a small plain input (`rowInput`), and kept while that input is unchanged
// (`createRowMemo`), so a message that didn't change keeps its VM, and drawing it again is a
// no-op: streaming a reply's text touches no row's VM, because the reply's text isn't in one.
// No Vue or stores, so they are tested without a page (test/skinChat.test.ts); ChatView.vue
// wires them up.

import { parseHelperReplies } from '../../chat/helperReply'
import type { GalleryRow } from '../../chat/gallery'
import { summarizeTools } from '../../chat/progress'
import { messageVM, type MessageActions, type MessageInput, type MessageKind, type MessageVM, type ToolGroupState } from '../../kit/skin/targets/message'
import type { ChatMessage } from '../../stores/chat'

/** A row of the log: a message, a gallery of cards, or a folded run of tool calls. */
export type LogRow = GalleryRow | { kind: 'tools'; id: number; tools: ChatMessage[] }

/** What a row's input needs besides the message: state of the chat and Settings. */
export interface RowContext {
  /** The reply that is still arriving. */
  streamingId: number | null
  /** Replies that have a Copy button. */
  replies: { has(id: number): boolean }
  /** The tool groups the user unfolded (by their first call's id). */
  opened: { has(id: number): boolean }
  /** The chat has a saved session, so a message can be forked or rewound. */
  hasSession: boolean
  busy: boolean
  branching: boolean
  /** The Rewind card is open. */
  rewindAsking: boolean
  agentId: string
  /** "stopped · Opus 4.5 · 12 s": a finished reply's line. */
  formatMeta(done: NonNullable<ChatMessage['done']>): string
}

/** The key a row has in the list (what the v-for keys on). */
export const rowKey = (row: LogRow): string => (row.kind === 'message' ? String(row.message.id) : `${row.kind}-${row.id}`)

/** What a group's head shows: running if any call runs, else error if any failed. */
export function groupState(tools: readonly ChatMessage[]): ToolGroupState {
  if (tools.some((t) => t.tool?.status === 'running')) return 'running'
  return tools.some((t) => t.tool?.status === 'error') ? 'error' : 'done'
}

/** Which kind a message is drawn as: the same choices, in the same order, as ChatView's rows. */
export function kindOf(m: ChatMessage): MessageKind {
  if (m.role === 'user' || m.role === 'assistant') return m.role
  if (m.role === 'tool' && m.tool) return 'tool'
  if (m.role === 'permission' && m.permission) return 'permission'
  if (m.role === 'spawn' && m.spawn) return 'spawn'
  if (m.role === 'notice') return 'notice'
  if (m.role === 'artifact' && m.artifact) return 'artifact'
  if (m.role === 'local') return 'local'
  return 'error'
}

const REWIND_TITLE_CLAUDE = 'Rewind: drop this message and everything after it, and choose whether to put back the files Claude changed'
const REWIND_TITLE = 'Rewind: drop this message and everything after it (files stay as they are)'

const BLANK: MessageInput = {
  id: 0,
  kind: 'error',
  role: null,
  streaming: false,
  outcome: null,
  requestId: null,
  bubble: false,
  text: '',
  command: '',
  thinking: false,
  meta: '',
  footer: false,
  count: 0,
  group: null,
  fork: null,
  rewind: null,
  signIn: false,
}

/** One row as the plain values its VM is built from. Reads no message's text unless a skin draws it. */
export function rowInput(row: LogRow, ctx: RowContext): MessageInput {
  if (row.kind === 'tools') {
    return { ...BLANK, id: row.id, kind: 'tools', group: { summary: summarizeTools(row.tools.map((t) => t.tool!.name)), state: groupState(row.tools), open: ctx.opened.has(row.id), count: row.tools.length } }
  }
  if (row.kind === 'gallery') return { ...BLANK, id: row.id, kind: 'artifact', role: 'artifact', count: row.cards.length }
  const m = row.message
  const kind = kindOf(m)
  const input: MessageInput = { ...BLANK, id: m.id, kind, role: m.role, requestId: m.permission?.requestId ?? null }
  switch (kind) {
    case 'user': {
      // A message made of helper chats' replies is shown as folds, with nothing under it.
      if (parseHelperReplies(m.text).length) break
      input.bubble = !!m.text
      input.footer = true
      if (m.messageId && ctx.hasSession) {
        input.fork = { disabled: ctx.branching }
        if (!ctx.busy) input.rewind = { disabled: ctx.branching || ctx.rewindAsking, title: ctx.agentId === 'claude' ? REWIND_TITLE_CLAUDE : REWIND_TITLE }
      }
      break
    }
    case 'assistant':
      input.streaming = m.id === ctx.streamingId
      input.outcome = m.done?.outcome ?? null
      input.footer = !!(m.done || ctx.replies.has(m.id))
      input.meta = m.done ? ctx.formatMeta(m.done) : ''
      break
    case 'notice':
      input.text = m.text
      break
    case 'local':
      input.command = m.command ?? ''
      input.thinking = !m.text && !!m.pending
      break
    case 'error':
      input.text = m.text
      input.signIn = !!m.signIn
      break
  }
  return input
}

const sameFlat = (a: object | null, b: object | null): boolean => {
  if (a === b) return true
  if (!a || !b) return false
  const ak = Object.keys(a)
  return ak.length === Object.keys(b).length && ak.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k])
}

/** Two inputs that would give equal VMs. */
export function sameInput(a: MessageInput, b: MessageInput): boolean {
  for (const k of Object.keys(a) as (keyof MessageInput)[]) {
    const x = a[k]
    const y = b[k]
    if (x === y) continue
    if (x && y && typeof x === 'object' && typeof y === 'object' && sameFlat(x, y)) continue
    return false
  }
  return true
}

export interface RowMemo {
  /** The VM for `key`: the last one if `input` is unchanged, else a new one that shares what didn't change. */
  vm(key: string, input: MessageInput, act: MessageActions): MessageVM
  /** Forget every row but these (messages that are gone). */
  retain(keys: ReadonlySet<string>): void
  readonly size: number
}

export function createRowMemo(): RowMemo {
  const cache = new Map<string, { input: MessageInput; vm: MessageVM }>()
  return {
    vm(key, input, act) {
      const hit = cache.get(key)
      if (hit && sameInput(hit.input, input)) return hit.vm
      const vm = messageVM(input, act, hit?.vm)
      cache.set(key, { input, vm })
      return vm
    },
    retain(keys) {
      for (const k of cache.keys()) if (!keys.has(k)) cache.delete(k)
    },
    get size() {
      return cache.size
    },
  }
}

export interface RowItem {
  key: string
  row: LogRow
  vm: MessageVM
}

/** The log's rows with their VMs, in order. A row whose input didn't change keeps its VM. */
export function rowItems(rows: readonly LogRow[], ctx: RowContext, act: MessageActions, memo: RowMemo): RowItem[] {
  const items = rows.map((row) => {
    const key = rowKey(row)
    return { key, row, vm: memo.vm(key, rowInput(row, ctx), act) }
  })
  memo.retain(new Set(items.map((i) => i.key)))
  return items
}
