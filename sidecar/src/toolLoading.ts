// Which of Tinkr's own tools Claude is given in full up front, and which it finds through tool
// search. Every tool's full definition costs tokens in every turn of every chat, so only the ones
// the system prompt tells an agent to call by name are always loaded; the rest are listed by name
// and loaded when the agent needs them.

import type { SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk'

/** Always loaded: the prompt says to call these directly ("call tinkr_help", "read (memory_read)"), and they're cheap. */
export const ALWAYS_LOADED_TOOLS: readonly string[] = ['tinkr_help', 'card_help', 'memory_search', 'memory_read']

const KEY = 'anthropic/alwaysLoad'

/** The same tools, each marked to be loaded up front or left to tool search. */
export function deferTools<T extends SdkMcpToolDefinition<any>>(tools: T[]): T[] {
  return tools.map((t) => {
    const { [KEY]: _, ...meta } = (t._meta ?? {}) as Record<string, unknown>
    return { ...t, _meta: ALWAYS_LOADED_TOOLS.includes(t.name) ? { ...meta, [KEY]: true } : meta }
  })
}

/** Whether a tool is marked to be loaded up front. */
export const isAlwaysLoaded = (t: SdkMcpToolDefinition<any>) => (t._meta as Record<string, unknown> | undefined)?.[KEY] === true
