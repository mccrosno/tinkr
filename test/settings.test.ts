// Settings and the files behind them: preferences, reloading settings.json after a hand
// edit, layouts.json, and the one-time move out of the browser's storage.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { openLayoutFile } from '../src/app/layoutFile'
import { moveFromBrowserStorage } from '../src/app/migrate'
import { prefs } from '../src/app/preferences'
import { useChat } from '../src/stores/chat'
import { useSettings } from '../src/stores/settings'
import { useWorkspace } from '../src/stores/workspace'
import { FakeFs, FakeHost } from './fakeFs'

const FILE = '/cfg/settings.json'
const LAYOUTS = '/cfg/layouts.json'

let fs: FakeFs
let settings: ReturnType<typeof useSettings>

async function start(files: Record<string, string> = {}) {
  setActivePinia(createPinia())
  fs = new FakeFs({ '/cfg': null, ...files })
  settings = useSettings()
  await settings.load(fs, FILE)
}
const saved = () => JSON.parse(fs.files.get(FILE)!)
/** Let queued writes finish. */
const settle = () => new Promise((r) => setTimeout(r, 5))

describe('preferences', () => {
  beforeEach(() => start())

  test('only choices that differ from the default are stored', async () => {
    expect(prefs.editorFontSize.get()).toBe(13.5)
    prefs.editorFontSize.set(16)
    await settings.flush()
    expect(saved().app).toEqual({ 'editor.fontSize': 16 })
    expect(prefs.editorFontSize.isDefault()).toBe(false)
    prefs.editorFontSize.set(13.5)
    await settings.flush()
    expect(saved().app).toEqual({})
  })

  test('numbers are kept in range; values of the wrong kind fall back', () => {
    prefs.terminalFontSize.set(500)
    expect(prefs.terminalFontSize.get()).toBe(32)
    settings.setAppValue('terminal.fontSize', 'huge')
    settings.setAppValue('terminal.cursorBlink', 'no')
    settings.setAppValue('chat.sendKey', 'tab')
    settings.setAppValue('editor.indentSize', 3)
    expect(prefs.terminalFontSize.get()).toBe(13)
    expect(prefs.cursorBlink.get()).toBe(true)
    expect(prefs.sendKey.get()).toBe('enter')
    expect(prefs.indentSize.get()).toBe(2)
  })

  test('the last folder is reopened unless turned off', async () => {
    const files = new FakeFs({ '/work': null })
    const host = new FakeHost(files)
    host.lastProject = '/work'
    const ws = useWorkspace()
    ws.configure({ fs: files, host })
    await ws.init(() => false)
    expect(ws.root).toBeNull()
    await ws.init(async () => true)
    expect(ws.root).toBe('/work')
  })
})

describe('reloading settings.json', () => {
  test('a hand edit takes effect, and Tinkr’s own writes are ignored', async () => {
    await start({ [FILE]: '{ "app": { "editor.wordWrap": false } }' })
    fs.put(FILE, '{ "app": { "editor.wordWrap": true, "chat.model": "opus" } }')
    await settings.reload()
    expect(prefs.wordWrap.get()).toBe(true)
    expect(useChat().model).toBe('opus')
    // A change made in the app but not yet written isn't undone by the app's last write.
    await settings.flush()
    prefs.wordWrap.set(false)
    await settings.reload()
    expect(prefs.wordWrap.get()).toBe(false)
  })

  test('editing the file can’t turn a plugin on while Tinkr runs', async () => {
    await start({ [FILE]: '{ "plugins": { "approved": { "a": false } } }' })
    fs.put(FILE, '{ "plugins": { "approved": { "a": true, "b": true }, "programs": { "a": ["cmd"] } } }')
    await settings.reload()
    expect(settings.approval('a')).toBe(false)
    expect(settings.approval('b')).toBeNull()
    expect(settings.approvedPrograms('a')).toEqual([])
    await settings.flush()
    expect(saved().plugins).toEqual({ approved: { a: false } })
  })

  test('a broken file keeps the last values, isn’t overwritten, and recovers', async () => {
    await start({ [FILE]: '{ "app": { "editor.wordWrap": true } }' })
    for (const broken of ['{ "app": ', '[]', '{ "app": 5 }']) {
      fs.put(FILE, broken)
      await settings.reload()
      expect(settings.error).toContain(FILE)
      expect(prefs.wordWrap.get()).toBe(true)
      await settings.flush()
      expect(fs.files.get(FILE)).toBe(broken)
    }
    fs.put(FILE, '{}')
    await settings.reload()
    expect(settings.error).toBeNull()
    expect(prefs.wordWrap.get()).toBe(false)
  })

  test('a window closed or reloaded before the file is read doesn’t write over it', async () => {
    const original = '{ "app": { "appearance.theme": "dusk" } }'
    setActivePinia(createPinia())
    fs = new FakeFs({ '/cfg': null, [FILE]: original })
    const read = fs.readText.bind(fs)
    let finishReading = () => {}
    const held = new Promise<void>((r) => (finishReading = r))
    fs.readText = async (path) => (await held, read(path))
    settings = useSettings()
    const loading = settings.load(fs, FILE)
    await settings.flush()
    expect(fs.files.get(FILE)).toBe(original)
    finishReading()
    await loading
    expect(settings.appValue('appearance.theme', '')).toBe('dusk')
  })

  test('closing writes only a change that’s still waiting', async () => {
    await start({ [FILE]: '{}' })
    const edited = '{ "plugins": { "approved": { "a": true } } }' // by hand, for the next start
    fs.put(FILE, edited)
    await settings.flushPending()
    expect(fs.files.get(FILE)).toBe(edited)
    prefs.wordWrap.set(true)
    await settings.flushPending()
    expect(saved().app).toEqual({ 'editor.wordWrap': true })
  })

  test('a file that was broken at startup is read once it’s fixed', async () => {
    await start({ [FILE]: 'oops' })
    expect(settings.error).not.toBeNull()
    fs.put(FILE, '{ "app": { "chat.showCost": false } }')
    await settings.reload()
    expect(settings.error).toBeNull()
    expect(prefs.showCost.get()).toBe(false)
  })

  test('plugins hear about their own settings that changed', async () => {
    await start({ [FILE]: '{ "plugin": { "notes": { "a": 1, "b": 2 } } }' })
    const heard: string[] = []
    settings.onPluginValueChange((plugin, key) => heard.push(`${plugin}.${key}`))
    fs.put(FILE, '{ "plugin": { "notes": { "a": 1, "b": 3 }, "other": { "c": true } } }')
    await settings.reload()
    expect(heard.sort()).toEqual(['notes.b', 'other.c'])
  })
})

describe('layouts.json', () => {
  test('arrangements are stored as JSON and read back as text', async () => {
    await start()
    const file = await openLayoutFile(fs, LAYOUTS)
    expect(file.isNew).toBe(true)
    file.store.setItem('tinkr.layout.active', 'editor')
    file.store.setItem('tinkr.layout.state.agent', '{"grid":1}')
    await settle()
    expect(JSON.parse(fs.files.get(LAYOUTS)!)).toEqual({ active: 'editor', 'state.agent': { grid: 1 } })
    const again = await openLayoutFile(fs, LAYOUTS)
    expect(again.isNew).toBe(false)
    expect(again.store.getItem('tinkr.layout.active')).toBe('editor')
    expect(again.store.getItem('tinkr.layout.state.agent')).toBe('{"grid":1}')
    again.store.removeItem('tinkr.layout.state.agent')
    again.store.flush!()
    await settle()
    expect(JSON.parse(fs.files.get(LAYOUTS)!)).toEqual({ active: 'editor' })
  })

  test('a file that can’t be read is reported and left alone', async () => {
    await start({ [LAYOUTS]: 'not json' })
    const file = await openLayoutFile(fs, LAYOUTS)
    expect(file.error).toContain(LAYOUTS)
    file.store.setItem('tinkr.layout.active', 'editor')
    await settle()
    expect(fs.files.get(LAYOUTS)).toBe('not json')
    expect(file.store.getItem('tinkr.layout.active')).toBe('editor') // still works this session
  })
})

describe('moving out of the browser’s storage', () => {
  const browser = (entries: Record<string, string>) => {
    const keys = Object.keys(entries)
    return { length: keys.length, key: (i: number) => keys[i] ?? null, getItem: (k: string) => entries[k] ?? null }
  }
  const old = {
    'tinkr.layout.active': 'editor',
    'tinkr.layout.state.editor': '{"grid":2}',
    'tinkr.model': 'opus',
    'tinkr.effort': 'high',
    'tinkr.allFolders': '1',
    unrelated: 'x',
  }

  test('layouts and choices are copied once', async () => {
    await start()
    moveFromBrowserStorage(browser(old), settings, await openLayoutFile(fs, LAYOUTS))
    await settle()
    expect(JSON.parse(fs.files.get(LAYOUTS)!)).toEqual({ active: 'editor', 'state.editor': { grid: 2 } })
    const chat = useChat()
    expect([chat.model, chat.effort, chat.allFolders]).toEqual(['opus', 'high', true])

    // Changed since, and not brought back by a second start.
    chat.setModel('default')
    fs.files.delete(LAYOUTS)
    moveFromBrowserStorage(browser(old), settings, await openLayoutFile(fs, LAYOUTS))
    await settle()
    expect(chat.model).toBe('default')
    expect(fs.files.has(LAYOUTS)).toBe(false)
  })

  test('nothing newer is overwritten', async () => {
    await start({ [FILE]: '{ "app": { "chat.model": "haiku" } }', [LAYOUTS]: '{ "active": "agent" }' })
    moveFromBrowserStorage(browser(old), settings, await openLayoutFile(fs, LAYOUTS))
    await settle()
    expect(useChat().model).toBe('haiku')
    expect(JSON.parse(fs.files.get(LAYOUTS)!)).toEqual({ active: 'agent' })
  })
})
