// Floating panels and chats' own layouts, against the real dock.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { pushLayoutPick } from '../src/app/layoutPicks'
import { changeLayout, checkLayoutChat, listPanels, setChatNames } from '../src/app/panels'
import { ChatRecords, MAX_RECORDS, panelsInSaved } from '../src/layout/chatRecords'
import { Dock } from '../src/layout/dock'
import { FLOAT_HEADER, MIN_FLOAT, floatBox, movedBox, newFloat, placeAt, readFloats, resizedBox } from '../src/layout/floats'
import type { PanelLocation } from '../src/plugins/api'
import { useLayout, type ChatRef } from '../src/stores/layout'
import { usePlugins } from '../src/stores/plugins'

const area = { width: 800, height: 600 }

describe('where a float is', () => {
  const float = newFloat('files', area, 0, 1, { width: 300, height: 200 })

  test('starts in the top right', () => {
    expect(floatBox(float, area)).toEqual({ x: 488, y: 12, width: 300, height: 200 })
  })

  test('keeps its corner as the area changes, and its size when the area is too small', () => {
    expect(floatBox(float, { width: 1000, height: 600 }).x).toBe(688)
    expect(floatBox(float, { width: 220, height: 150 })).toEqual({ x: 0, y: 0, width: 220, height: 150 })
    expect(floatBox(float, area).width).toBe(300)
  })

  test('is measured from the corner it is dragged to', () => {
    const box = movedBox(floatBox(float, area), -900, 900, area)
    expect(box).toEqual({ x: 0, y: 400, width: 300, height: 200 })
    expect(placeAt(box, area)).toEqual({ right: false, bottom: true, x: 0, y: 0, width: 300, height: 200 })
  })

  test('is sized by an edge, within the area and no smaller than a float may be', () => {
    const box = { x: 100, y: 100, width: 300, height: 200 }
    expect(resizedBox(box, { left: true }, 500, 0, area)).toEqual({ x: 400 - MIN_FLOAT.width, y: 100, width: MIN_FLOAT.width, height: 200 })
    expect(resizedBox(box, { right: true, bottom: true }, 5000, 5000, area)).toEqual({ x: 100, y: 100, width: 700, height: 500 })
  })

  test('rolled up it shows only its title bar', () => {
    expect(floatBox({ ...float, collapsed: true }, area).height).toBe(FLOAT_HEADER)
  })

  test('ignores what cannot be one, the chat included', () => {
    expect(readFloats([{ panel: 'chat' }, { panel: 'a', width: -1 }, { panel: 'a' }, null, 'x'])).toEqual([
      { panel: 'a', right: false, bottom: false, x: 0, y: 0, width: 420, height: 360, z: 0 },
    ])
  })
})

const memory = () => {
  const map = new Map<string, string>()
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) }
}

describe('what a chat keeps', () => {
  const draft: ChatRef = { key: 'chat-1', sessionId: null }
  const layout = { preset: 'agent', state: { tinkrLayout: 1, root: { direction: 'row', children: [{ tabs: ['chat'] }, { tabs: ['files'] }] } } }

  test('a new chat’s waits in memory until it has a session id', () => {
    const store = memory()
    const records = new ChatRecords(store)
    records.update(draft, (r) => (r.layout = layout))
    expect(store.map.size).toBe(0)
    records.started('chat-1', 's1')
    expect(new ChatRecords(store).get({ key: 'x', sessionId: 's1' })?.layout?.preset).toBe('agent')
  })

  test('copies, forgets, and drops the empty and the oldest', () => {
    const records = new ChatRecords(memory())
    const a = { key: 'a', sessionId: 'a' }
    records.update(a, (r) => (r.layout = layout))
    records.copy(a, { key: '', sessionId: 'b' })
    records.forget('a')
    expect(records.get(a)).toBeUndefined()
    expect(records.get({ key: '', sessionId: 'b' })?.layout?.preset).toBe('agent')
    records.update({ key: '', sessionId: 'b' }, (r) => (r.layout = undefined))
    expect(records.all()).toEqual([])
    for (let i = 0; i < MAX_RECORDS + 5; i++) records.update({ key: '', sessionId: `s${i}` }, (r) => (r.layout = layout))
    expect(records.all().length).toBe(MAX_RECORDS)
  })

  test('knows which panels a saved arrangement holds', () => {
    expect([...panelsInSaved(layout.state)]).toEqual(['chat', 'files'])
  })
})

const PANELS: Record<string, PanelLocation> = { chat: 'center', chats: 'left', files: 'left', editor: 'right', terminal: 'bottom', studio: 'right' }

let dock: Dock
let store: ReturnType<typeof memory>
const A: ChatRef = { key: 'chat-1', sessionId: 'a' }
const B: ChatRef = { key: 'chat-2', sessionId: 'b' }

function start() {
  setActivePinia(createPinia())
  const plugins = usePlugins()
  for (const [id, location] of Object.entries(PANELS)) {
    plugins.panels.set(id, { id, title: id, location, plugin: 'core', mount: () => () => {} } as never)
  }
  const layout = useLayout()
  layout.useStorage(store)
  dock = new Dock((id) => (PANELS[id] ? { location: PANELS[id] } : undefined), () => 0)
  dock.setArea(1200, 800)
  layout.attach(dock)
  layout.setChat(A)
  return layout
}
beforeEach(() => {
  store = memory()
})

const cardOf = (panel: string) => dock.view().cards.find((c) => c.tabs.includes(panel))
const floating = () => useLayout().floats.map((f) => f.panel)

describe('floating in a chat', () => {
  test('is there with its chat only', () => {
    const layout = start()
    expect(layout.float('studio')).toBe(true)
    expect(layout.state('studio')).toBe('open')
    expect(cardOf('studio')).toBeUndefined()
    layout.setChat(B)
    expect(floating()).toEqual([])
    expect(layout.state('studio')).toBe('closed')
    layout.setChat(A)
    expect(floating()).toEqual(['studio'])
    expect(layout.state('studio')).toBe('open')
  })

  test('leaves the dock’s arrangement as it was', () => {
    const layout = start()
    const before = cardOf('chats')!.box
    layout.float('files')
    expect(cardOf('chats')!.tabs).toEqual(['chats'])
    expect(JSON.stringify(layout.snapshot())).toContain('files')
    layout.dock('files')
    expect(cardOf('files')!.tabs).toEqual(['chats', 'files'])
    expect(cardOf('chats')!.box).toEqual(before)
  })

  test('a card with nothing left on it gives up its room, and takes it back', () => {
    const layout = start()
    const chat = cardOf('chat')!.box
    layout.float('chats')
    layout.float('files')
    expect(cardOf('chat')!.box.width).toBeGreaterThan(chat.width)
    layout.setChat(B)
    expect(cardOf('chat')!.box).toEqual(chat)
  })

  test('hides with the chat behind another tab', () => {
    const layout = start()
    layout.float('studio')
    layout.move('files', { beside: 'chat', side: 'tab' })
    layout.show('files')
    expect(layout.state('studio')).toBe('hidden')
    layout.show('studio')
    expect(layout.state('studio')).toBe('open')
    expect(layout.shown.chat).toBe(true)
  })

  test('hide, show, toggle and roll up', () => {
    const layout = start()
    layout.float('studio')
    layout.toggle('studio')
    expect(layout.state('studio')).toBe('hidden')
    layout.toggle('studio')
    expect(layout.shown.studio).toBe(true)
    layout.toggleCollapsed('studio')
    expect(layout.shown.studio).toBe(false)
    expect(layout.visible.studio).toBe(true)
    layout.show('studio')
    expect(layout.floatOf('studio')!.collapsed).toBeUndefined()
  })

  test('closing it leaves the shared layout alone', () => {
    const layout = start()
    layout.float('files')
    layout.close('files')
    expect(floating()).toEqual([])
    expect(cardOf('files')).toBeDefined()
  })

  test('the chat cannot float', () => {
    expect(start().float('chat')).toBe(false)
  })

  test('is remembered, and goes with the chat when it is deleted', () => {
    start().float('studio')
    const layout = start()
    expect(floating()).toEqual(['studio'])
    layout.chatForgotten('a')
    expect(floating()).toEqual([])
  })

  test('a new chat keeps its float once it has started', () => {
    const layout = start()
    layout.setChat({ key: 'chat-9', sessionId: null })
    layout.float('studio')
    layout.chatStarted('chat-9', 'z')
    layout.setChat({ key: 'chat-9', sessionId: 'z' })
    expect(floating()).toEqual(['studio'])
    expect(store.map.get('tinkr.layout.chats')).toContain('studio')
  })

  test('a fork gets the same', () => {
    const layout = start()
    layout.float('studio')
    layout.chatCopied(A, { key: '', sessionId: 'fork' })
    layout.setChat({ key: 'chat-3', sessionId: 'fork' })
    expect(floating()).toEqual(['studio'])
  })
})

describe('floating everywhere', () => {
  test('is there in every chat, and closing it closes the panel', () => {
    const layout = start()
    layout.float('files', 'window')
    layout.setChat(B)
    expect(floating()).toEqual(['files'])
    layout.close('files')
    expect(cardOf('files')).toBeUndefined()
    expect(layout.state('files')).toBe('closed')
  })

  test('switches between everywhere and one chat', () => {
    const layout = start()
    layout.float('studio', 'window')
    layout.float('studio', 'chat')
    expect(layout.floatOf('studio')!.scope).toBe('chat')
    layout.setChat(B)
    expect(floating()).toEqual([])
    layout.setChat(A)
    layout.float('studio', 'window')
    layout.setChat(B)
    expect(layout.floatOf('studio')!.scope).toBe('window')
  })
})

describe('a chat’s own layout', () => {
  test('is kept for that chat and leaves the others’ alone', () => {
    const layout = start()
    layout.setOwnLayout(true)
    layout.close('files')
    layout.toEdge('chats', 'right')
    layout.setChat(B)
    expect(layout.hasOwnLayout).toBe(false)
    expect(cardOf('files')!.tabs).toEqual(['chats', 'files'])
    layout.close('terminal')
    layout.setChat(A)
    expect(layout.hasOwnLayout).toBe(true)
    expect(cardOf('files')).toBeUndefined()
    layout.setChat(B)
    expect(cardOf('files')).toBeDefined()
  })

  test('survives a restart, and turning it off goes back to the shared one', () => {
    const first = start()
    first.setOwnLayout(true)
    first.close('files')
    first.saveNow()
    const layout = start()
    expect(cardOf('files')).toBeUndefined()
    layout.setOwnLayout(false)
    expect(cardOf('files')).toBeDefined()
  })

  test('a preset chosen there is only that chat’s', () => {
    const layout = start()
    layout.setOwnLayout(true)
    layout.switchTo('editor')
    expect(layout.activeId).toBe('editor')
    layout.setChat(B)
    expect(layout.activeId).toBe('agent')
    layout.setChat(A)
    expect(layout.activeId).toBe('editor')
  })

  test('cards holding the same panels keep their ids, so they are not drawn again', () => {
    const layout = start()
    const id = cardOf('chat')!.id
    layout.setOwnLayout(true)
    layout.setChat(B)
    layout.setChat(A)
    expect(cardOf('chat')!.id).toBe(id)
  })

  test('always has the chat in it', () => {
    const layout = start()
    layout.setOwnLayout(true)
    layout.close('chat')
    layout.setChat(B)
    layout.setChat(A)
    expect(cardOf('chat')).toBeDefined()
  })
})

describe('change_layout', () => {
  test('floats in the chat that asks, even one not on screen', () => {
    start()
    const report = changeLayout({ op: 'float', panel: 'studio' }, B)
    expect(report.isError).toBe(false)
    expect(report.text).toContain("isn't on screen")
    expect(floating()).toEqual([])
    useLayout().setChat(B)
    expect(listPanels().text).toContain('floating in this chat: studio')
  })

  test('docks, refuses the chat, and gives a chat its own layout', () => {
    start()
    expect(changeLayout({ op: 'float', panel: 'chat' }, A).isError).toBe(true)
    changeLayout({ op: 'float', panel: 'studio', scope: 'window' }, A)
    expect(changeLayout({ op: 'dock', panel: 'studio' }, A).text).toContain('Docked')
    expect(cardOf('studio')).toBeDefined()
    changeLayout({ op: 'chat_layout', on: true }, A)
    expect(useLayout().hasOwnLayout).toBe(true)
  })
})

describe('change_layout from a chat that is not on screen', () => {
  const arrangement = () => JSON.stringify(dock.snapshot())

  test('changes only that chat, which is given a layout of its own first', () => {
    const layout = start()
    const before = arrangement()
    const report = changeLayout({ op: 'close', panel: 'terminal' }, B)
    expect(report.isError).toBe(false)
    expect(report.text).toContain("isn't on screen")
    expect(report.text).toContain('now keeps one')
    // The chat on screen is exactly as it was.
    expect(arrangement()).toBe(before)
    expect(layout.state('terminal')).toBe('open')
    expect(layout.hasOwnLayout).toBe(false)
    expect(layout.hasLayoutOf(B)).toBe(true)
    // The other chat has it when the user opens that chat, and A is as it was when they go back.
    layout.setChat(B)
    expect(layout.state('terminal')).toBe('closed')
    layout.setChat(A)
    expect(layout.state('terminal')).toBe('open')
    expect(arrangement()).toBe(before)
  })

  test('closing and moving happen in its own layout too', () => {
    const layout = start()
    changeLayout({ op: 'close', panel: 'terminal' }, B)
    const before = arrangement()
    expect(changeLayout({ op: 'close', panel: 'files' }, B).isError).toBe(false)
    expect(changeLayout({ op: 'move', panel: 'editor', side: 'bottom' }, B).isError).toBe(false)
    expect(arrangement()).toBe(before)
    expect(layout.state('files')).not.toBe('closed')
    layout.setChat(B)
    expect(layout.state('files')).toBe('closed')
  })

  test('reads its own view, and says which chat it is', () => {
    const layout = start()
    changeLayout({ op: 'close', panel: 'terminal' }, B)
    const text = listPanels(B).text
    expect(text).toContain('Closed: terminal')
    expect(text).toContain('This chat keeps its own layout.')
    expect(text).toContain("isn't on screen")
    // The chat on screen is told about itself.
    const mine = listPanels(A).text
    expect(mine).toContain('This chat uses the shared layout')
    expect(mine).not.toContain("isn't on screen")
    expect(layout.state('terminal')).toBe('open')
  })

  test('uses a layout preset for itself only', () => {
    const layout = start()
    const report = changeLayout({ op: 'use_layout', layout: 'editor' }, B)
    expect(report.isError).toBe(false)
    expect(layout.activeId).toBe('agent')
    layout.setChat(B)
    expect(layout.activeId).toBe('editor')
    expect(layout.state('chat')).toBe('open')
    layout.setChat(A)
    expect(layout.activeId).toBe('agent')
  })

  test('floats in its own chat, and over every chat only when the user allowed it', () => {
    const layout = start()
    // Nothing allowed: "window" stays in this chat.
    expect(changeLayout({ op: 'float', panel: 'studio', scope: 'window' }, B).isError).toBe(false)
    expect(floating()).toEqual([])
    expect(layout.floatOf('studio')).toBeUndefined()
    expect(changeLayout({ op: 'float', panel: 'studio' }, B).isError).toBe(false)
    expect(floating()).toEqual([])
    // A float of its own is changed without giving it a layout.
    expect(changeLayout({ op: 'hide', panel: 'studio' }, B).isError).toBe(false)
    expect(layout.hasLayoutOf(B)).toBe(false)
    layout.setChat(B)
    expect(layout.floatOf('studio')?.hidden).toBe(true)
  })

  test('leaves a panel floating over every chat to the chat on screen', () => {
    const layout = start()
    pushLayoutPick(A.key, false) // the user let it reach every chat
    changeLayout({ op: 'float', panel: 'studio', scope: 'window' }, A)
    const report = changeLayout({ op: 'close', panel: 'studio' }, B)
    expect(report.isError).toBe(true)
    expect(report.text).toContain('over every chat')
    expect(layout.floatOf('studio')?.scope).toBe('window')
    expect(layout.floatOf('studio')?.hidden).toBeUndefined()
  })

  test('the chat on screen is still changed live, in a layout of its own', () => {
    const layout = start()
    const report = changeLayout({ op: 'close', panel: 'terminal' }, A)
    expect(report.isError).toBe(false)
    expect(report.text).toContain('now keeps one')
    expect(layout.state('terminal')).toBe('closed')
    expect(layout.hasLayoutOf(A)).toBe(true)
    // The shared layout, which the other chats use, kept it.
    layout.setChat(B)
    expect(layout.state('terminal')).toBe('open')
  })
})

describe('what an agent does stays in its chat unless the user lets it reach every chat', () => {
  const arrangement = () => JSON.stringify(dock.snapshot())

  test('a change asked for every chat is kept to this chat when the box is left ticked (or never answered)', () => {
    const layout = start()
    const report = changeLayout({ op: 'close', panel: 'terminal', scope: 'window' }, A)
    expect(report.text).toContain('kept this to this chat')
    expect(layout.state('terminal')).toBe('closed')
    layout.setChat(B)
    expect(layout.state('terminal')).toBe('open')
  })

  test('with the box unticked it changes the layout every chat shares', () => {
    const layout = start()
    pushLayoutPick(A.key, false)
    const report = changeLayout({ op: 'close', panel: 'terminal', scope: 'window' }, A)
    expect(report.isError).toBe(false)
    expect(layout.hasLayoutOf(A)).toBe(false)
    layout.setChat(B)
    expect(layout.state('terminal')).toBe('closed')
  })

  test('a chat with a layout of its own changes both that and the shared one', () => {
    const layout = start()
    layout.setOwnLayout(true)
    pushLayoutPick(A.key, false)
    expect(changeLayout({ op: 'close', panel: 'terminal', scope: 'window' }, A).isError).toBe(false)
    expect(layout.state('terminal')).toBe('closed')
    layout.setChat(B)
    expect(layout.state('terminal')).toBe('closed')
    layout.setChat(A)
    expect(layout.state('terminal')).toBe('closed')
  })

  test('without scope, a chat with its own layout leaves the shared layout alone', () => {
    const layout = start()
    layout.setOwnLayout(true)
    changeLayout({ op: 'close', panel: 'terminal' }, A)
    layout.setChat(B)
    expect(layout.state('terminal')).toBe('open')
  })

  test('a chat that is not on screen keeps a change to itself unless the user let it reach every chat', () => {
    const layout = start()
    const before = arrangement()
    // The box was left ticked, or the card was skipped: only this chat's own view changes.
    const report = changeLayout({ op: 'close', panel: 'terminal', scope: 'window' }, B)
    expect(report.isError).toBe(false)
    expect(arrangement()).toBe(before)
    layout.setChat(B)
    expect(layout.state('terminal')).toBe('closed')
  })

  test('a chat that is not on screen changes the shared layout when the user allowed every chat', () => {
    const layout = start()
    const before = arrangement()
    pushLayoutPick(B.key, false)
    const report = changeLayout({ op: 'close', panel: 'terminal', scope: 'window' }, B)
    expect(report.isError).toBe(false)
    expect(report.text).toContain('every chat shares')
    expect(arrangement()).not.toBe(before)
    layout.setChat(B)
    expect(layout.state('terminal')).toBe('closed')
  })

  test('switching the layout preset is this chat’s alone', () => {
    const layout = start()
    changeLayout({ op: 'use_layout', layout: 'editor' }, A)
    expect(layout.activeId).toBe('editor')
    layout.setChat(B)
    expect(layout.activeId).toBe('agent')
  })
})

describe('seeing and fixing another chat’s panels', () => {
  beforeEach(() =>
    setChatNames({
      find: (name) => (name === 'a' ? A : name === 'b' ? B : undefined),
      title: (ref) => (ref.sessionId === 'a' ? 'Alpha' : 'Beta'),
    }),
  )

  test('list_panels names the other chats that keep something of their own', () => {
    start()
    expect(listPanels(A).text).not.toContain('Other chats')
    changeLayout({ op: 'close', panel: 'terminal' }, B)
    changeLayout({ op: 'float', panel: 'studio' }, B)
    const text = listPanels(A).text
    expect(text).toContain('Other chats that keep something of their own')
    expect(text).toContain('b "Beta": its own layout')
    expect(text).toContain('floating in it: studio')
  })

  test('reads another chat’s panels, as that chat sees them', () => {
    const layout = start()
    changeLayout({ op: 'close', panel: 'terminal' }, B)
    const text = listPanels(A, 'b').text
    expect(text).toContain('The panels of the chat "Beta"')
    expect(text).toContain('Closed: terminal')
    // The chat on screen was only read.
    expect(layout.state('terminal')).toBe('open')
    expect(listPanels(A, 'nobody').isError).toBe(true)
  })

  test('fixes a panel another chat left open, without touching the chat on screen', () => {
    const layout = start()
    changeLayout({ op: 'float', panel: 'studio' }, B)
    expect(listPanels(A, 'b').text).toContain('floating in this chat: studio')
    const report = changeLayout({ op: 'close', panel: 'studio', chatId: 'b' }, A)
    expect(report.isError).toBe(false)
    expect(report.text).toContain('The chat "Beta"')
    layout.setChat(B)
    expect(layout.floatOf('studio')).toBeUndefined()
    layout.setChat(A)
    expect(layout.hasLayoutOf(A)).toBe(false)
  })

  test('rearranging another chat gives it a layout of its own, not the shared one', () => {
    const layout = start()
    changeLayout({ op: 'close', panel: 'terminal', chatId: 'b' }, A)
    expect(layout.hasLayoutOf(B)).toBe(true)
    expect(layout.state('terminal')).toBe('open')
    layout.setChat(B)
    expect(layout.state('terminal')).toBe('closed')
  })

  test('says why it cannot, and is described for the card', () => {
    start()
    expect(changeLayout({ op: 'close', panel: 'terminal', chatId: 'nobody' }, A).isError).toBe(true)
    expect(changeLayout({ op: 'close', panel: 'terminal', chatId: 'b', scope: 'window' }, A).isError).toBe(true)
    expect(checkLayoutChat({ chatId: 'b', op: 'move', panel: 'editor', side: 'bottom' })).toEqual({ text: 'move editor (the bottom edge) in the chat "Beta"', isError: false })
    expect(checkLayoutChat({ chatId: 'zzz', op: 'close' }).isError).toBe(true)
  })
})

describe('a panel’s scope, from its menu', () => {
  test('a docked panel is every chat’s until it is kept to one', () => {
    const layout = start()
    expect(layout.scopeOf('terminal')).toBe('shared')
    expect(layout.scopeOf('studio')).toBeNull()
    expect(layout.keepInChat('terminal')).toBe(true)
    expect(layout.hasOwnLayout).toBe(true)
    expect(layout.scopeOf('terminal')).toBe('chat')
    expect(layout.scopeOf('files')).toBe('shared')
    // Other chats don't have it; this one does.
    layout.setChat(B)
    expect(layout.state('terminal')).toBe('closed')
    layout.setChat(A)
    expect(layout.state('terminal')).toBe('open')
  })

  test('and goes back into the shared layout when shared again', () => {
    const layout = start()
    layout.keepInChat('terminal')
    expect(layout.shareWithEveryChat('terminal')).toBe(true)
    expect(layout.scopeOf('terminal')).toBe('shared')
    layout.setChat(B)
    expect(layout.state('terminal')).toBe('open')
  })

  test('the chat is never moved, and a float changes where it floats', () => {
    const layout = start()
    expect(layout.keepInChat('chat')).toBe(false)
    expect(layout.shareWithEveryChat('chat')).toBe(false)
    layout.float('studio', 'chat')
    expect(layout.scopeOf('studio')).toBe('chat')
    expect(layout.shareWithEveryChat('studio')).toBe(true)
    expect(layout.floatOf('studio')?.scope).toBe('window')
    expect(layout.keepInChat('studio')).toBe(true)
    expect(layout.floatOf('studio')?.scope).toBe('chat')
  })
})

describe('opening a panel is for the chat that asks', () => {
  const arrangement = () => JSON.stringify(dock.snapshot())

  test('show docks it in that chat only, never floats it', () => {
    const layout = start()
    const report = changeLayout({ op: 'show', panel: 'studio' }, A)
    expect(report.isError).toBe(false)
    expect(report.text).toContain('this chat only')
    expect(layout.floatOf('studio')).toBeUndefined()
    expect(floating()).toEqual([])
    expect(layout.state('studio')).toBe('open')
    // The chat got a layout of its own, so the other chat's panels did not move.
    expect(layout.hasLayoutOf(A)).toBe(true)
    layout.setChat(B)
    expect(layout.state('studio')).toBe('closed')
  })

  test('from a chat that is not on screen it leaves the chat on screen alone', () => {
    const layout = start()
    const before = arrangement()
    expect(changeLayout({ op: 'show', panel: 'studio' }, B).isError).toBe(false)
    expect(arrangement()).toBe(before)
    expect(floating()).toEqual([])
    expect(layout.hasLayoutOf(B)).toBe(true)
    layout.setChat(B)
    expect(layout.state('studio')).toBe('open')
    expect(layout.floatOf('studio')).toBeUndefined()
  })

  test('for every chat is the shared layout, and only the chat on screen may ask for it', () => {
    const layout = start()
    // From a chat that is not on screen, with nothing allowed, it stays in that chat.
    expect(changeLayout({ op: 'show', panel: 'studio', scope: 'window' }, B).isError).toBe(false)
    expect(layout.state('studio')).toBe('closed')
    pushLayoutPick(A.key, false) // the user let it reach every chat
    expect(changeLayout({ op: 'show', panel: 'studio', scope: 'window' }, A).text).toContain('every chat shares')
    expect(cardOf('studio')).toBeDefined()
    expect(floating()).toEqual([])
  })
})
