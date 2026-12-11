// What a plugin with "memory:read" can look up of the shared memory notes. Read only, and
// only the notes an open chat could be told about anyway: the global ones and those of the
// open folder. Other projects' notes, and notes about what a chat read from outside, stay out.

import type { MemoryGroup } from '../stores/memory'
import type { MemoryNote } from './api'

const MAX_QUERY = 200

/**
 * The notes whose title, description or text has every word of `query` (any case), newest
 * first. With no query, the newest. `limit` is 1 to 30.
 */
export function searchMemory(groups: MemoryGroup[], query: string, limit = 10): MemoryNote[] {
  const words = String(query ?? '').slice(0, MAX_QUERY).toLowerCase().split(/\s+/).filter(Boolean)
  const cap = Math.min(30, Math.max(1, Math.floor(Number(limit)) || 10))
  const found: MemoryNote[] = []
  for (const g of groups) {
    if (g.kind === 'other') continue
    for (const e of g.entries) {
      if (e.outside) continue
      const hay = `${e.title}\n${e.description}\n${e.body}`.toLowerCase()
      if (words.every((w) => hay.includes(w))) {
        found.push({ id: e.id, scope: g.kind === 'global' ? 'global' : 'project', title: e.title, description: e.description, body: e.body.slice(0, 4000) })
      }
      if (found.length >= cap * 4) break
    }
  }
  return found.slice(0, cap)
}
