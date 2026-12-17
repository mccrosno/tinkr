// Claude arranging the panels (list_panels and change_layout), against the real dock.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { LayoutChange } from '../shared/protocol'
import { changeLayout, listPanels } from '../src/app/panels'
import { Dock } from '../src/layout/dock'
import type { PanelLocation } from '../src/plugins/api'
import { useLayout } from '../src/stores/layout'
import { usePlugins } from '../src/stores/plugins'

const PANELS: Record<string, PanelLocation> = { chat: 'center', chats: 'left', files: 'left', editor: 'right', terminal: 'bottom', console: 'bottom' }

let dock: Dock
beforeEach(() => {
  setActivePinia(createPinia())
  const plugins = usePlugins()
  for (const [id, location] of Object.entries(PANELS)) {
    plugins.panels.set(id, { id, title: id.toUpperCase(), location, plugin: 'core', mount: () => () => {} } as never)
  }
  const store = new Map<string, string>()
  const layout = useLayout()
  layout.useStorage({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) })
  dock = new Dock((id) => (PANELS[id] ? { location: PANELS[id] } : undefined), () => 0)
  dock.setArea(1200, 800)
  layout.attach(dock)
})

const box = (panel: string) => dock.view().cards.find((c) => c.tabs.includes(panel))!.box
const refused = (change: LayoutChange) => expect(changeLayout(change).isError).toBe(true)
const ok = (change: LayoutChange) => {
  const report = changeLayout(change)
  expect(report.isError).toBe(false)
  return report.text
}

describe('list_panels', () => {
  test('says where each card is, what is closed and which preset is current', () => {
    const { text, isError } = listPanels()
    expect(isError).toBe(false)
    expect(text).toContain('The dock is 1200 x 800 pixels')
    expect(text).toContain('chats ("CHATS") [in front], files ("FILES"): 240 x 540 at (0, 0)')
    expect(text).toContain('Closed: console ("CONSOLE")')
    expect(text).toContain('agent ("Agent") [current]')
  })
})

describe('change_layout', () => {
  test('resizes width and height', () => {
    expect(ok({ op: 'resize', panel: 'chat', width: 600, height: 500 })).toContain('Its width is now 600.')
    expect(box('chat')).toMatchObject({ width: 600, height: 500 })
    expect(box('terminal').height).toBe(300)
  })

  test('widens a card that sits in a column, taking room from both sides if needed', () => {
    ok({ op: 'use_layout', layout: 'Editor' })
    ok({ op: 'resize', panel: 'editor', width: 700 })
    expect(box('editor').width).toBe(700)
    expect(box('terminal').width).toBe(700)
    // The chat can only give up so much; the rest comes from the sidebar.
    ok({ op: 'resize', panel: 'editor', width: 950 })
    expect(box('editor').width).toBe(950)
    expect(box('chat').width).toBe(100)
    expect(box('files').width).toBe(150)
  })

  test('says when a size is out of reach', () => {
    expect(ok({ op: 'resize', panel: 'chats', width: 20 })).toContain('now 100, not 20')
    refused({ op: 'resize', panel: 'terminal', width: 500 })
    refused({ op: 'resize', panel: 'chat' })
    refused({ op: 'resize', panel: 'console', width: 300 })
  })

  test('opens, hides and closes panels', () => {
    const layout = useLayout()
    ok({ op: 'show', panel: 'console' })
    expect(layout.state('console')).toBe('open')
    ok({ op: 'hide', panel: 'editor' })
    expect(layout.state('editor')).toBe('hidden')
    ok({ op: 'close', panel: 'console' })
    expect(layout.state('console')).toBe('closed')
    refused({ op: 'show', panel: 'nope' })
    refused({ op: 'show' })
  })

  test('never takes the chat off the screen, and says when it gets covered', () => {
    refused({ op: 'close', panel: 'chat' })
    refused({ op: 'hide', panel: 'chat' })
    expect(ok({ op: 'move', panel: 'files', to: 'chat', side: 'tab' })).toContain('in front of the chat')
    // Hiding takes the whole card.
    refused({ op: 'hide', panel: 'files' })
    expect(useLayout().state('chat')).toBe('open')
    ok({ op: 'close', panel: 'files' })
  })

  test('moves a panel beside another or to an edge, opening it if need be', () => {
    ok({ op: 'move', panel: 'console', to: 'chat', side: 'bottom' })
    expect(box('console').y).toBeGreaterThan(box('chat').y)
    expect(box('console').x).toBe(box('chat').x)
    ok({ op: 'move', panel: 'files', side: 'right' })
    expect(box('files').x + box('files').width).toBe(1200)
    refused({ op: 'move', panel: 'files', side: 'tab' })
    refused({ op: 'move', panel: 'files', to: 'files', side: 'left' })
    refused({ op: 'move', panel: 'files' })
  })

  test('groups two cards, says so in the layout, and takes the group apart', () => {
    const text = ok({ op: 'group', panel: 'files', to: 'terminal', side: 'top' })
    expect(text).toContain('Grouped "files" with "terminal".')
    expect(text).toContain('[in the group "Group"]')
    expect(useLayout().view()!.groups).toHaveLength(1)
    // Doing it again changes nothing.
    expect(ok({ op: 'group', panel: 'files', to: 'terminal', side: 'top' })).toContain('nothing changed')
  })

  test('refuses groups that make no sense', () => {
    refused({ op: 'group', panel: 'files' })
    refused({ op: 'group', panel: 'files', to: 'files' })
    refused({ op: 'group', panel: 'files', to: 'chats' }) // tabs of one card
    refused({ op: 'group', panel: 'files', to: 'terminal', side: 'tab' })
    refused({ op: 'group', panel: 'files', to: 'console' }) // not open
  })

  test('ungroup takes the group apart, and is harmless on a panel that is not in one', () => {
    ok({ op: 'group', panel: 'files', to: 'terminal', side: 'top' })
    expect(ok({ op: 'ungroup', panel: 'terminal' })).toContain('Took the group apart')
    expect(useLayout().view()!.groups).toHaveLength(0)
    expect(ok({ op: 'ungroup', panel: 'terminal' })).toContain("isn't in a group")
  })

  test('switches layouts by id or name', () => {
    ok({ op: 'use_layout', layout: 'editor' })
    expect(useLayout().activeId).toBe('editor')
    expect(ok({ op: 'use_layout', layout: 'Editor' })).toContain('already')
    refused({ op: 'use_layout', layout: 'nope' })
  })
})
