// The names of the shared-memory and past-chat tools. A leaf file, so the permission
// policy (tools.ts) can use them without importing the tools themselves.

import type { SharedAccess } from '../../shared/protocol'
import type { DataToolName } from './dataTypes'

export const MEMORY_TOOL_NAMES: readonly DataToolName[] = ['memory_search', 'memory_read', 'memory_save', 'memory_delete']
export const CHAT_TOOL_NAMES: readonly DataToolName[] = ['chats_search', 'chats_read']

const full = (name: DataToolName) => `mcp__tinkr__${name}`

/** The tools that never ask, whatever the mode. */
export const FREE_DATA_TOOLS = new Set<string>((['memory_search', 'memory_read'] as const).map(full))
/** The tools whose every call goes through the data gate (dataGate.ts), asked about or not. */
export const GATED_DATA_TOOLS = new Set<string>((['memory_save', 'memory_delete', 'chats_search', 'chats_read'] as const).map(full))
export const DATA_TOOLS = new Set<string>([...FREE_DATA_TOOLS, ...GATED_DATA_TOOLS])
/** The two that put a line in the chat when they've run. */
export const SHOWING_DATA_TOOLS = new Set<string>((['memory_save', 'memory_delete'] as const).map(full))

/** `name` for "mcp__tinkr__<name>" if it is a data tool, else null. */
export const dataToolName = (toolName: string): DataToolName | null =>
  DATA_TOOLS.has(toolName) ? (toolName.slice('mcp__tinkr__'.length) as DataToolName) : null

/** Whether the user's switches offer this tool. Anything but a clear "on" is off. */
export const switchedOn = (name: DataToolName, shared: SharedAccess | undefined) =>
  (MEMORY_TOOL_NAMES.includes(name) ? shared?.memory : shared?.chatSearch) === true
