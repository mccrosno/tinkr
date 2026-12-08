import { describe, expect, test } from 'bun:test'
import { groupGalleries } from '../src/chat/gallery'
import type { ChatMessage } from '../src/stores/chat'

let id = 0
const card = (group?: string): ChatMessage => ({ id: ++id, role: 'artifact', text: '', artifact: { id: `a${id}`, kind: 'image', title: 't', mediaType: 'image/png', data: '', ...(group ? { group } : {}) } })
const say = (role: 'user' | 'assistant' | 'tool', text = 'x'): ChatMessage => ({ id: ++id, role, text })

/** "g1,2" for a gallery, the id for anything else. */
const shape = (messages: ChatMessage[]) => groupGalleries(messages).map((r) => (r.kind === 'gallery' ? `g${r.cards.map((c) => c.id).join(',')}` : String(r.message.id)))

describe('galleries', () => {
  test('cards with only tool lines between share one, which goes below those lines', () => {
    const [t1, a, t2, b] = [say('tool'), card(), say('tool'), card()]
    expect(shape([t1, a, t2, b])).toEqual([`${t1.id}`, `${t2.id}`, `g${a.id},${b.id}`])
  })

  test('text from the agent or the user ends it, and one card stays a card', () => {
    const [a, text, b, user, c] = [card(), say('assistant'), card(), say('user'), card()]
    expect(shape([a, text, b, user, c])).toEqual([a, text, b, user, c].map((m) => `${m.id}`))
  })

  test('two names back to back make two', () => {
    const [a, b, c, d] = [card('one'), card('one'), card('two'), card('two')]
    expect(shape([a, b, c, d])).toEqual([`g${a.id},${b.id}`, `g${c.id},${d.id}`])
  })

  test('one name joins across text, standing where it began, but not across the user', () => {
    const [a, text, b, user, c] = [card('one'), say('assistant'), card('one'), say('user'), card('one')]
    expect(shape([a, text, b, user, c])).toEqual([`g${a.id},${b.id}`, `${text.id}`, `${user.id}`, `${c.id}`])
  })

  test('a named card ends an unnamed run', () => {
    const [a, b, c] = [card(), card('one'), card()]
    expect(shape([a, b, c])).toEqual([a, b, c].map((m) => `${m.id}`))
  })
})
