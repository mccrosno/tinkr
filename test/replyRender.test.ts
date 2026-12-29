// `api.chat.render`: what a card in a plugin's element may do and whom it tells. The
// drawing itself is the chat's own and needs a browser.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { blockContext } from '../src/chat/blocks/context'
import { createApi } from '../src/plugins/host'
import type { ReplyEvent } from '../src/plugins/api'
import { setReplyMounter, type ReplyView } from '../src/plugins/replyRender'
import { useChat } from '../src/stores/chat'
import { FakeFs } from './fakeFs'

let views: ReplyView[] = []
let gone = 0
const el = () => ({ appendChild() {}, contains: () => false }) as unknown as HTMLElement
const api = (permissions: ('ui' | 'fs')[] = ['ui'], name = 'reports') =>
  createApi({ name, manifest: { name, permissions }, dir: null, builtIn: false }, new FakeFs({})).api

beforeEach(() => {
  setActivePinia(createPinia())
  views = []
  gone = 0
  setReplyMounter((_el, view) => {
    views.push(view)
    return () => void gone++
  })
})
afterEach(() => setReplyMounter(null))

/** A card's context as ReplyBlock makes it in the drawn reply. */
const card = (name: string, source: string, view = views.at(-1)!) => {
  const cleanups: (() => void)[] = []
  return blockContext(name, 'Title', source, { surface: view.surface, onCleanup: (c) => cleanups.push(c), fail: () => {}, offerData: () => {} })
}

describe('api.chat.render', () => {
  test('needs "ui", and draws what it is given until disposed', () => {
    expect(() => api([]).chat.render(el(), 'hi')).toThrow('needs "ui"')
    const drawn = api().chat.render(el(), 'hi', { streaming: true })
    expect([views[0]!.text(), views[0]!.streaming()]).toEqual(['hi', true])
    drawn.update('bye', { streaming: false })
    expect([views[0]!.text(), views[0]!.streaming()]).toEqual(['bye', false])
    drawn.dispose()
    drawn.dispose()
    expect(gone).toBe(1)
  })

  test('drawing into the same element again replaces the drawing', () => {
    const host = el()
    const plugin = api()
    plugin.chat.render(host, 'one')
    plugin.chat.render(host, 'two')
    expect(gone).toBe(1)
  })

  test('answers go to the plugin, never to the chat', async () => {
    const heard: ReplyEvent[] = []
    api().chat.render(el(), 'x', { onEvent: (e) => void heard.push(e) })
    const next = card('next', 'Yes.\nNo.')
    expect(await next.reply('Yes.')).toBe(true)
    next.tell('Picked "B".')
    card('checklist', '[ ] a').state.set([true])
    card('tree', 'a').state.set({ a: false }) // folding a tree answers nothing
    await Promise.resolve()
    expect(heard.map((e) => [e.type, e.card.name, e.type === 'change' ? e.value : e.text])).toEqual([
      ['reply', 'next', 'Yes.'],
      ['note', 'next', 'Picked "B".'],
      ['change', 'checklist', [true]],
    ])
    expect(useChat().messages).toEqual([])
    expect(useChat().draftRefs).toEqual([])
  })

  test('a reply not taken is not marked sent', async () => {
    const answers = [undefined, false]
    const plugin = api()
    plugin.chat.render(el(), 'x', { onEvent: () => answers.shift() })
    expect(await card('next', 'a').reply('a')).toBe(true)
    expect(await card('next', 'a').reply('a')).toBe(false)
    plugin.chat.render(el(), 'x', { onEvent: () => Promise.reject(new Error('no')) })
    expect(await card('next', 'a').reply('a')).toBe(false)
    plugin.chat.render(el(), 'x')
    expect(await card('next', 'a').reply('a')).toBe(false)
  })

  test('what was picked is kept by key, apart from the chat’s', () => {
    const plugin = api()
    const drawn = plugin.chat.render(el(), 'x', { key: 'q1' })
    const source = `[ ] ${Math.random()}`
    card('checklist', source).state.set([true])
    expect(card('checklist', source).state.get()).toEqual([true])
    const chats = blockContext('checklist', '', source, { onCleanup: () => {}, fail: () => {}, offerData: () => {} })
    expect(chats.state.get()).toBeNull()
    drawn.update('x', { key: 'q2' })
    expect(card('checklist', source).state.get()).toBeNull()
  })

  test('a card reads files only if the plugin may', async () => {
    api().chat.render(el(), 'x')
    await expect(card('table', 'from: secret.csv').data([])).rejects.toThrow('lacks "fs"')
    expect((await card('table', 'rows:\na\n1').data([])).rows).toHaveLength(1)
  })
})
