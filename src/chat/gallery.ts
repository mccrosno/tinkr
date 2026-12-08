// Which of a chat's cards share one gallery. Cards shown one after another (tool lines may
// come between) make one, until the agent writes text or the user speaks. Cards the agent
// gave the same `group` name make one even with text between, up to the user's next message.

import type { ChatMessage } from '../stores/chat'

/** Messages that can sit between two cards of one gallery. */
const passes = (m: ChatMessage) => m.role === 'tool' || m.role === 'permission' || (m.role === 'assistant' && !m.text.trim()) || m.artifact?.kind === 'memory'

const isCard = (m: ChatMessage) => m.role === 'artifact' && !!m.artifact && m.artifact.kind !== 'memory'

export type GalleryRow = { kind: 'message'; message: ChatMessage } | { kind: 'gallery'; id: number; cards: ChatMessage[] }

/**
 * The messages with each set of two or more cards made one row. The row stands where the
 * last card of its first unbroken stretch was, so the tool lines of that stretch end up
 * together above it.
 */
export function groupGalleries(messages: ChatMessage[]): GalleryRow[] {
  interface Set_ {
    cards: ChatMessage[]
    /** Index of the message the gallery stands at. */
    at: number
    /** No text since its first card. */
    unbroken: boolean
  }
  const sets: Set_[] = []
  let named = new Map<string, Set_>()
  /** The unnamed set the next card would join. */
  let run: Set_ | null = null

  messages.forEach((m, i) => {
    if (!isCard(m)) {
      if (passes(m)) return
      run = null
      for (const set of sets) set.unbroken = false
      if (m.role === 'user') named = new Map()
      return
    }
    const name = m.artifact!.kind === 'memory' ? undefined : m.artifact!.group
    let set = name ? named.get(name) : run
    if (!set) {
      set = { cards: [], at: i, unbroken: true }
      sets.push(set)
      if (name) named.set(name, set)
    }
    run = name ? null : set
    set.cards.push(m)
    if (set.unbroken) set.at = i
  })

  const at = new Map<number, Set_>()
  const inGallery = new Set<ChatMessage>()
  for (const set of sets) {
    if (set.cards.length < 2) continue
    at.set(set.at, set)
    for (const card of set.cards) inGallery.add(card)
  }
  return messages.flatMap((message, i): GalleryRow[] => {
    const set = at.get(i)
    if (set) return [{ kind: 'gallery', id: set.cards[0]!.id, cards: set.cards }]
    return inGallery.has(message) ? [] : [{ kind: 'message', message }]
  })
}
