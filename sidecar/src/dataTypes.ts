// What the shared-memory and past-chat tools are given. The tools are defined in
// memory/tools.ts and chats/tools.ts; the gate that asks the user and hands out one-time
// approvals is in dataGate.ts.

import type { AgentId } from '../../shared/agents'
import type { ChatProjectContext, ChatProjectEntry } from '../../shared/chatProject'
import type { MemoryScope } from '../../shared/memory'
import type { Artifact } from '../../shared/protocol'

export interface SaveInput {
  title: string
  content: string
  description?: string
  /**
   * Where to put it. Left out: the project (the folder), or global in a chat without one.
   * "chat-project" only in a chat that is in one. With `id`, the memory keeps its scope.
   */
  scope?: MemoryScope
  /** Replace this memory. */
  id?: string
  /** With `id`: move the memory to this scope as well (the same id). `scope` alone never moves one. */
  moveTo?: MemoryScope
  /** Other memories folded into this one: they are deleted once it is saved. */
  mergeIds?: string[]
}

/** A memory folded into another, and what the user was shown of it (`versionOf`). */
export interface MergedMemory {
  id: string
  expected: string
}

export type DataToolName = 'memory_search' | 'memory_read' | 'memory_save' | 'memory_delete' | 'chats_search' | 'chats_read'

/**
 * A call as the gate checked it, kept under a one-time approval. A handler that needs one
 * runs exactly this, never the arguments it was called with. `expected` is the memory's
 * version (`versionOf` in memory/store.ts) when the user was asked: refuse if the file has changed since.
 */
export type DataAsk =
  | { tool: 'memory_save'; input: SaveInput; expected?: string; merged?: MergedMemory[] }
  | { tool: 'memory_delete'; id: string; expected: string }
  | { tool: 'chats_search' | 'chats_read'; input: Record<string, unknown> }

export interface DataContext {
  agent: AgentId
  /** The chat's folder; left out in a chat without one. */
  project?: string
  /** The chat project the chat is in, as checked by `checkChatProject`; left out = none. */
  chatProject?: ChatProjectContext
  /** Every chat project's name and chats, as the request gave them (checked); [] when it gave none. */
  projects?: ChatProjectEntry[]
  /** Tinkr's config folder (configDir.ts). */
  configDir: string
  /** The chat's session id, once there is one. */
  session: () => string | null
  /** Has this chat read content from outside the project? */
  outside: () => boolean
  /** Show a line or card in the chat. */
  show: (artifact: Artifact) => void
  approvals: { take(approval: string, tool: DataToolName): DataAsk | undefined }
}

/** The argument the gate fills in, for tool schemas (agents are told to leave it out). */
export const APPROVAL_ARG = 'Filled in by Tinkr. Leave it out.'
