// STUB: reading and writing memory files.
import type { Memory, MemoryScope } from '../../../shared/memory'

/** A memory the chat may reach (global, or its project's), or null. */
export async function findMemory(_configDir: string, _project: string | undefined, _id: string): Promise<(Memory & { scope: MemoryScope }) | null> {
  return null
}

/** The index an agent is given when a chat starts; '' with nothing saved. */
export async function memoryIndex(_configDir: string, _project: string | undefined): Promise<string> {
  return ''
}
