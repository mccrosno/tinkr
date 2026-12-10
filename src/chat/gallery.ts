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

/**
 * Cards a reply starts with join the gallery of the cards a tool made just before it, as
 * "cards with nothing between them" says. `take` splits a reply's leading cards off it.
 * Returns the rows, the reply cards of each gallery (by its id) and what is left of the
 * replies that gave theirs away (by message id).
 */
export function joinReplyCards<B>(rows: GalleryRow[], take: (text: string) => { blocks: B[]; rest: string }) {
  const replies = new Map<number, B[]>()
  const rest = new Map<number, string>()
  const out = [...rows]
  /** Where the last tool card or gallery is, with only tool lines since. */
  let last = -1
  rows.forEach((row, i) => {
    if (row.kind === 'gallery' || isCard(row.message)) {
      last = i
      return
    }
    const m = row.message
    if (m.role === 'assistant' && m.text.trim() && last >= 0) {
      const taken = take(m.text)
      if (taken.blocks.length) {
        const before = out[last]!
        const gallery: Extract<GalleryRow, { kind: 'gallery' }> = before.kind === 'gallery' ? before : { kind: 'gallery', id: before.message.id, cards: [before.message] }
        out[last] = gallery
        replies.set(gallery.id, taken.blocks)
        rest.set(m.id, taken.rest)
      }
      last = -1
    } else if (!passes(m)) last = -1
  })
  return { rows: out, replies, rest }
}
