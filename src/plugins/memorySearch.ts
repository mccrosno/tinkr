// What a plugin with "memory:read" can look up of the shared memory notes. Read only, and
// only the notes an open chat could be told about anyway: the global ones and those of the
// open folder. Other projects' notes, and notes about what a chat read from outside, stay out.
// A plugin that also holds "memory:project:<id>" may name that one chat project (since 3.2.0) and
// is given its notes too; the host checks the permission, this only matches.

import { MEMORY_LIMITS } from '@shared/memory'
import type { MemoryEntry, MemoryGroup } from '../stores/memory'
import type { MemoryNote } from './api'

const MAX_QUERY = 200

/**
 * The notes whose title, description or text has every word of `query` (any case), newest
 * first. With no query, the newest. `limit` is 1 to 30.
 */
export function searchMemory(groups: MemoryGroup[], query: string, limit = 10, chatProject: readonly MemoryEntry[] = []): MemoryNote[] {
  const words = String(query ?? '').slice(0, MAX_QUERY).toLowerCase().split(/\s+/).filter(Boolean)
  const cap = Math.min(30, Math.max(1, Math.floor(Number(limit)) || 10))
  const found: MemoryNote[] = []
  const lists: { scope: MemoryNote['scope']; entries: readonly MemoryEntry[] }[] = [
    ...groups.filter((g) => g.kind !== 'other').map((g) => ({ scope: (g.kind === 'global' ? 'global' : 'project') as MemoryNote['scope'], entries: g.entries })),
    { scope: 'chat-project', entries: chatProject },
  ]
  for (const { scope, entries } of lists) {
    for (const e of entries) {
      if (e.outside) continue
      const hay = `${e.title}\n${e.description}\n${e.body}`.toLowerCase()
      if (words.every((w) => hay.includes(w))) {
        found.push({ id: e.id, scope, title: e.title, description: e.description, body: e.body.slice(0, MEMORY_LIMITS.body) })
      }
      if (found.length >= cap * 4) break
    }
  }
  return found.slice(0, cap)
}
