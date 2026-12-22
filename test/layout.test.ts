import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { BuiltInPresetId, DockEdge, DockHost, PanelId, SplitSide } from '../src/layout/dock'
import { createApi } from '../src/plugins/host'
import { useLayout, type KeyValueStore } from '../src/stores/layout'
import { usePlugins } from '../src/stores/plugins'

/**
 * A dock reduced to what the store sees: which panels are in the layout, which are
 * hidden, which tab is in front. Its "JSON" is a plain copy of that.
 */
class FakeDock implements DockHost {
  panels = new Map<PanelId, { hidden: boolean }>()
  front: PanelId | null = null
  built: string[] = []
  home: BuiltInPresetId = 'agent'
  /** Set to make the next restore fail, as an unusable saved layout would. */
  refuse = false
  private listeners = new Set<() => void>()

  private changed() {
    for (const l of this.listeners) l()
  }
  show(id: PanelId, { activate = true } = {}) {
    const p = this.panels.get(id)
    if (p) p.hidden = false
    else this.panels.set(id, { hidden: false })
    if (activate) this.front = id
    this.changed()
  }
  hide(id: PanelId) {
    const p = this.panels.get(id)
    if (p) p.hidden = true
    this.changed()
  }
  retract(ids: PanelId[]) {
    for (const id of ids) this.hide(id)
  }
  putAway(id: PanelId) {
    if (this.isShown(id)) this.hide(id)
  }
  moves: string[] = []
  split(id: PanelId, side: SplitSide) {
    this.moves.push(`${id} split ${side}`)
  }
  toEdge(id: PanelId, edge: DockEdge) {
    this.moves.push(`${id} to ${edge}`)
  }
  toggleKeepSize(id: PanelId) {
    this.moves.push(`${id} keeps its size`)
  }
  toggleFullScreen(id: PanelId) {
    this.moves.push(`${id} full screen`)
  }
  groupWith(id: PanelId, other: PanelId) {
    this.moves.push(`${id} grouped with ${other}`)
    return true
  }
  leaveGroup(id: PanelId) {
    this.moves.push(`${id} leaves its group`)
    return true
  }
  ungroup(groupId: string) {
    this.moves.push(`ungroup ${groupId}`)
  }
  renameGroup(groupId: string, name: string) {
    this.moves.push(`${groupId} named ${name}`)
  }
  hideGroup(groupId: string) {
    this.moves.push(`hide group ${groupId}`)
  }
  toggleKeepGroup(groupId: string) {
    this.moves.push(`group ${groupId} keeps its size`)
  }
  groupOfPanel() {
    return null
  }
  drop() {
    return false
  }
  resizePanel() {
    return null
  }
  view() {
    return { cards: [], groups: [], sashes: [] }
  }
  spawn() {
    return new FakeDock()
  }
  isShown(id: PanelId) {
    return this.isVisible(id) && (this.front === id || id === 'chat')
  }
  isOnScreen(id: PanelId) {
    return this.isShown(id)
  }
  away: PanelId[] = []
  setAway(ids: PanelId[]) {
    this.away = ids
  }
  isVisible(id: PanelId) {
    const p = this.panels.get(id)
    return !!p && !p.hidden
  }
  close(id: PanelId) {
    this.panels.delete(id)
    this.changed()
  }
  panelIds() {
    return [...this.panels.keys()]
  }
  activePanel() {
    return this.front && this.isVisible(this.front) ? this.front : null
  }
  snapshot() {
    return { panels: [...this.panels].map(([id, p]) => [id, p.hidden]), front: this.front }
  }
  restore(saved: unknown) {
    if (this.refuse) {
      this.refuse = false
      return false
    }
    const s = saved as { panels: [PanelId, boolean][]; front: PanelId | null }
    if (!Array.isArray(s?.panels)) return false
    this.panels = new Map(s.panels.map(([id, hidden]) => [id, { hidden }]))
    this.front = s.front
    return true
  }
  build(preset: BuiltInPresetId) {
    this.built.push(preset)
    this.home = preset
    this.panels = new Map(['chat', 'chats', 'files', 'editor', 'terminal'].map((id) => [id as PanelId, { hidden: false }]))
    this.front = preset === 'agent' ? 'chats' : 'files'
  }
  setHomeRules(preset: BuiltInPresetId) {
    this.home = preset
  }
  onChange(l: () => void) {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }
}

class MemoryStore implements KeyValueStore {
  data = new Map<string, string>()
  getItem(k: string) {
    return this.data.get(k) ?? null
  }
  setItem(k: string, v: string) {
    this.data.set(k, v)
  }
  removeItem(k: string) {
    this.data.delete(k)
  }
}

let mem: MemoryStore
let dock: FakeDock
let layout: ReturnType<typeof useLayout>

function start(preload: (m: MemoryStore) => void = () => {}) {
  setActivePinia(createPinia())
  mem = new MemoryStore()
  preload(mem)
  dock = new FakeDock()
  layout = useLayout()
  layout.useStorage(mem)
  layout.attach(dock)
}

beforeEach(() => start())

describe('layout presets', () => {
  test('first launch: the Agent preset is built and remembered', () => {
    expect(layout.activeId).toBe('agent')
    expect(dock.built).toEqual(['agent'])
    expect(layout.presets.map((p) => p.name)).toEqual(['Agent', 'Editor'])
    expect(mem.getItem('tinkr.layout.state.agent')).not.toBeNull()
    expect(layout.shown.chats).toBe(true)
  })

  test('a remembered arrangement is restored on the next launch instead of rebuilt', () => {
    layout.hide('terminal')
    layout.saveNow()
    const saved = mem.data
    start((m) => (m.data = saved))
    expect(dock.built).toEqual([])
    expect(layout.visible.terminal).toBe(false)
  })

  test('an unusable saved arrangement falls back to building the preset', () => {
    start((m) => m.setItem('tinkr.layout.state.agent', '{"not":"a layout"}'))
    expect(dock.built).toEqual(['agent'])
  })

  test('switching presets keeps each one as it was left', () => {
    layout.hide('files')
    layout.switchTo('editor')
    expect(dock.built.at(-1)).toBe('editor')
    expect(dock.home).toBe('editor')
    expect(mem.getItem('tinkr.layout.active')).toBe('editor')
    expect(layout.visible.files).toBe(true)
    layout.switchTo('agent')
    expect(dock.built).toEqual(['agent', 'editor']) // restored, not rebuilt
    expect(layout.visible.files).toBe(false)
    expect(dock.home).toBe('agent')
  })

  test('reset goes back to the starting arrangement', () => {
    layout.hide('chats')
    layout.reset()
    expect(dock.built).toEqual(['agent', 'agent'])
    expect(layout.visible.chats).toBe(true)
  })

  test('save as: a new preset with its own starting arrangement; delete switches back', () => {
    layout.hide('terminal')
    const id = layout.saveAs('  Focus ')!
    expect(layout.activeId).toBe(id)
    expect(layout.presets.at(-1)).toMatchObject({ id, name: 'Focus', builtIn: false })
    expect(layout.presetForKey(3)).toBe(id)
    // Rearranged, then reset: back to how it was when saved.
    layout.show('terminal')
    layout.reset()
    expect(layout.visible.terminal).toBe(false)
    // Survives a restart.
    const saved = mem.data
    start((m) => (m.data = saved))
    expect(layout.activeId).toBe(id)
    layout.remove(id)
    expect(layout.activeId).toBe('agent')
    expect(layout.presets).toHaveLength(2)
    expect(mem.getItem(`tinkr.layout.state.${id}`)).toBeNull()
  })

  test('built-in presets cannot be deleted; blank names are not saved', () => {
    layout.remove('agent')
    expect(layout.presets).toHaveLength(2)
    expect(layout.saveAs('   ')).toBeNull()
  })

  test('the app hears about every preset laid out (to re-apply editor and terminal visibility)', () => {
    let calls = 0
    layout.onApplied(() => calls++)
    layout.switchTo('editor')
    layout.reset()
    expect(calls).toBe(2)
  })

  test('toggle shows a background tab first, then hides it', () => {
    expect(layout.shown.files).toBe(false) // behind Chats
    layout.toggle('files')
    expect(layout.shown.files).toBe(true)
    layout.toggle('files')
    expect(layout.visible.files).toBe(false)
  })

  test('a panel is open, hidden or closed; any panel can be closed, the chat included', () => {
    expect(layout.state('chat')).toBe('open')
    layout.hide('chat')
    expect(layout.state('chat')).toBe('hidden')
    layout.close('chat')
    expect(layout.state('chat')).toBe('closed')
    layout.show('chat')
    expect(layout.state('chat')).toBe('open')
  })

  test('the current panel is the one with the keyboard if it’s on screen, else the dock’s', () => {
    layout.show('files')
    expect(layout.current()).toBe('files')
    expect(layout.current('terminal')).toBe('terminal')
    layout.hide('terminal')
    expect(layout.current('terminal')).toBe('files')
    layout.hide('files')
    expect(layout.current()).toBeNull()
  })

  test('the dock is empty only when nothing is on screen, and only once it exists', () => {
    setActivePinia(createPinia())
    expect(useLayout().empty).toBe(false) // not laid out yet
    start()
    expect(layout.empty).toBe(false)
    for (const id of ['chats', 'files', 'editor', 'terminal']) layout.hide(id)
    expect(layout.empty).toBe(false)
    layout.close('chat')
    expect(layout.empty).toBe(true)
    // An empty arrangement is a real one: it comes back on the next launch.
    layout.saveNow()
    const saved = mem.data
    start((m) => (m.data = saved))
    expect(dock.built).toEqual([])
    expect(layout.empty).toBe(true)
  })

  test("a removed plugin panel doesn't stay marked as on screen", () => {
    // Registering a panel makes its content element; there's no DOM in unit tests.
    const global = globalThis as { document?: unknown }
    const realDocument = global.document
    global.document = { createElement: () => ({ dataset: {}, remove() {} }) }
    try {
      const handle = createApi({ name: 'p', manifest: { name: 'p' }, dir: null, builtIn: false })
      handle.api.panels.register({ id: 'x', title: 'X', mount: () => {} })
      layout.show('p.x')
      expect(layout.visible['p.x']).toBe(true)
      handle.disposeAll()
      expect(layout.visible['p.x']).toBe(false)
      expect(layout.state('p.x')).toBe('closed')
    } finally {
      global.document = realDocument
    }
  })

  test('a preset id that no longer exists falls back to Agent', () => {
    start((m) => m.setItem('tinkr.layout.active', 'custom-gone'))
    expect(layout.activeId).toBe('agent')
  })
})

describe('copies of a panel', () => {
  /** Run `body` with a panel that can be opened more than once, and a fake page for its element. */
  function withCopies(body: (plugins: ReturnType<typeof usePlugins>) => void) {
    const realDocument = global.document
    global.document = { createElement: () => ({ dataset: {}, remove() {} }) } as never
    try {
      const handle = createApi({ name: 'p', manifest: { name: 'p' }, dir: null, builtIn: false })
      handle.api.panels.register({ id: 'x', title: 'X', multiple: true, mount: () => {} })
      body(usePlugins())
      handle.disposeAll()
    } finally {
      global.document = realDocument
    }
  }

  test('closing a copy ends it; closing the first panel keeps the panel', () => {
    withCopies((plugins) => {
      const copy = plugins.openInstance('p.x')!
      expect(copy).toBe('p.x#2')
      layout.show(copy)
      expect(layout.state(copy)).toBe('open')
      layout.close(copy)
      expect(plugins.panels.has(copy)).toBe(false)
      layout.show('p.x')
      layout.close('p.x')
      expect(plugins.panels.has('p.x')).toBe(true)
    })
  })

  test('a copy that the arrangement being laid out does not hold is ended', () => {
    withCopies((plugins) => {
      const kept = plugins.openInstance('p.x')!
      const stray = plugins.openInstance('p.x')!
      layout.show(kept)
      layout.reset() // builds Agent again: neither copy is in it
      expect(plugins.panels.has(kept)).toBe(false)
      expect(plugins.panels.has(stray)).toBe(false)
      expect(plugins.panels.has('p.x')).toBe(true)
    })
  })
})
