// What Claude's tools for managing the app do: list and change settings, and turn
// plugins on and off.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { GUARDED_SETTINGS, type PluginAsk } from '../shared/protocol'
import { prefs } from '../src/app/preferences'
import { catalogSettings } from '../src/app/settingsCatalog'
import type { PluginManifest, PluginModule } from '../src/plugins/api'
import { PluginLoader, type PluginSource } from '../src/plugins/loader'
import { answerPluginTool } from '../src/plugins/report'
import { useAppearance } from '../src/stores/appearance'
import { useKeybindings } from '../src/stores/keybindings'
import { usePlugins } from '../src/stores/plugins'
import { useSettings } from '../src/stores/settings'
import { FakeFs } from './fakeFs'

class FakeElement {
  className = ''
  dataset: Record<string, string> = {}
  textContent = ''
  remove() {}
}
const realDocument = (globalThis as { document?: unknown }).document
beforeAll(() => {
  ;(globalThis as { document?: unknown }).document = { createElement: () => new FakeElement() }
})
afterAll(() => {
  ;(globalThis as { document?: unknown }).document = realDocument
})

const manifests = new Map<string, PluginManifest>()
const source: PluginSource = {
  dir: '/home/me/.config/tinkr/plugins',
  list: async () => [...manifests.keys()],
  manifest: async (name) => manifests.get(name)!,
  importModule: async (): Promise<PluginModule> => ({ activate: () => {} }),
  readFile: async () => '',
  fileUrl: (name, path) => `u/${name}/${path}`,
  watch: async () => () => {},
}

let loader: PluginLoader
let agree: boolean
let asked: string[]

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettings().load(new FakeFs({ '/home/me/.config/tinkr': null }), '/home/me/.config/tinkr/settings.json')
  const registry = usePlugins()
  registry.dir = source.dir
  registry.registerTheme('core', 'dusk', { id: 'dusk', name: 'Dusk', kind: 'dark' }, (p) => p)
  manifests.clear()
  agree = true
  asked = []
  loader = new PluginLoader(source, async (m) => (asked.push(m.name), agree), 5)
})

const ask = (request: PluginAsk) => answerPluginTool(loader, request)
const change = (key: string, value?: string | number | boolean | string[] | null, name?: string) =>
  ask({ action: 'changeSetting', key, value, name })

describe("Tinkr's settings", () => {
  test('every setting in preferences.ts is in the catalog, and so is every guarded one', () => {
    const keys = catalogSettings().map((s) => s.key)
    // All but the one that lifts every permission, which only the user can reach.
    for (const pref of Object.values(prefs)) if (pref !== prefs.allowBypass) expect(keys).toContain(pref.key)
    expect(keys).not.toContain(prefs.allowBypass.key)
    for (const key of GUARDED_SETTINGS) expect(keys).toContain(key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  test('approvals and permissions are not settings', async () => {
    for (const key of ['plugins.approved', 'plugins.approved.notes', 'plugins.permissions', 'chat.modes', 'chat.allowBypass']) {
      expect(await change(key, true)).toMatchObject({ isError: true, text: expect.stringContaining('no setting') })
    }
    expect(useSettings().data).toEqual({})
  })

  test('the list gives keys, values, what they take and which always ask', async () => {
    const { text, isError } = await ask({ action: 'listSettings' })
    expect(isError).toBe(false)
    expect(text).toContain('- appearance.theme = "system": Theme. Takes one of "system", "dusk".')
    expect(text).toContain('- editor.fontSize = 13.5: Editor font size. Takes a number from 8 to 32.')
    expect(text).toMatch(/- plugins\.safeMode = false.*The user is always asked\./)
    expect(text).toContain('- keybindings.editor.save = "Ctrl+S"')
  })

  test('changing one reports old and new, and leaving out the value resets it', async () => {
    expect(await change('appearance.theme', 'dusk')).toEqual({ isError: false, text: 'appearance.theme is now "dusk" (was "system").' })
    expect(useAppearance().theme.id).toBe('dusk')
    await change('editor.fontSize', 16)
    expect((await ask({ action: 'listSettings' })).text).toContain('- editor.fontSize = 16 (changed)')
    expect((await change('editor.fontSize')).text).toBe('editor.fontSize is now 13.5 (was 16).')
    await change('appearance.theme', null)
    expect(useSettings().appValue<unknown>('appearance.theme', 'unset')).toBe('unset')
  })

  test('a value that doesn’t fit is refused, not clamped or swapped for the default', async () => {
    await change('editor.fontSize', 16)
    for (const [key, value] of [
      ['editor.fontSize', 100],
      ['editor.fontSize', '14'],
      ['editor.indentSize', 3],
      ['chat.showCost', 'false'],
      ['appearance.theme', 'nope'],
      ['appearance.translucency', 1],
      ['rail.pins', ['no-such-panel']],
      ['chat.defaultMode', 'bypassPermissions'],
    ] as const) {
      const report = await change(key, value as never)
      expect(report.isError).toBe(true)
      expect(report.text).toContain(`"${key}" wasn't changed`)
    }
    expect(prefs.editorFontSize.get()).toBe(16)
  })

  test('shortcuts: set, refused when taken or unusable, removed and reset', async () => {
    usePlugins().registerCommand('core', 'one', { id: 'one', title: 'One', keybinding: 'Ctrl+1', run() {} })
    usePlugins().registerCommand('core', 'two', { id: 'two', title: 'Two', run() {} })
    const binding = (id: string) => useKeybindings().label(id)

    const taken = await change('keybindings.two', 'Ctrl+1')
    expect(taken.text).toContain('is used by "One" (keybindings.one)')
    expect(binding('one')).toBe('Ctrl+1')
    for (const bad of ['k', 'Ctrl+Banana', 'Ctrl+Alt+Shift+S', 'Ctrl']) expect((await change('keybindings.two', bad)).isError).toBe(true)
    expect(binding('two')).toBe('')

    expect((await change('keybindings.one', 'none')).isError).toBe(false)
    expect((await change('keybindings.two', 'Ctrl+1')).isError).toBe(false)
    expect((await change('keybindings.one')).text).toContain('is used by "Two"') // its default is taken now
    await change('keybindings.two')
    await change('keybindings.one')
    expect([binding('one'), binding('two')]).toEqual(['Ctrl+1', ''])
  })

  test('one panel’s see-through amount', async () => {
    usePlugins().registerPanel('core', 'chat', { id: 'chat', title: 'Chat', mount: () => {} })
    expect((await change('appearance.panelTranslucency.chat', 0.4)).isError).toBe(false)
    expect(useAppearance().choices.panel).toEqual({ chat: 0.4 })
    expect((await ask({ action: 'listSettings' })).text).toContain('appearance.panelTranslucency.chat = 0.4 (changed)')
    await change('appearance.panelTranslucency.chat')
    expect(useAppearance().choices.panel).toEqual({})
    expect((await change('appearance.panelTranslucency.none', 0.4)).isError).toBe(true)
  })
})

describe("plugins' settings", () => {
  beforeEach(async () => {
    manifests.set('fetch', {
      name: 'fetch',
      settings: [
        { key: 'greeting', type: 'text', label: 'Greeting', default: 'hi' },
        { key: 'size', type: 'number', label: 'Size', default: 2, min: 1, max: 5 },
        { key: 'art', type: 'select', label: 'Art', default: 'cat', options: ['cat', 'dog'] },
      ],
    })
    await loader.loadFromDisk()
    await loader.askPending()
  })
  const stored = (key: string) => useSettings().pluginValue<unknown>('fetch', key, undefined)

  test('listed and changed by name; the default isn’t written', async () => {
    expect((await ask({ action: 'listSettings', name: 'fetch' })).text).toContain('- size = 2: Size. Takes a number from 1 to 5.')
    expect(await change('art', 'dog', 'fetch')).toEqual({ isError: false, text: 'fetch: art is now "dog" (was "cat").' })
    expect(stored('art')).toBe('dog')
    await change('art', 'cat', 'fetch')
    expect(stored('art')).toBeUndefined()
    await change('greeting', 'yo', 'fetch')
    await change('greeting', undefined, 'fetch')
    expect(stored('greeting')).toBeUndefined()
  })

  test('only listed settings, with values that fit', async () => {
    for (const [key, value] of [['size', 9], ['size', '3'], ['art', 'fish'], ['greeting', 5], ['hidden', 'x']] as const) {
      expect((await change(key, value, 'fetch')).isError).toBe(true)
    }
    expect((await change('size', 3, 'nobody')).text).toContain('no plugin named "nobody"')
    for (const key of ['greeting', 'size', 'art', 'hidden']) expect(stored(key)).toBeUndefined()
  })
})

describe('turning plugins on and off', () => {
  beforeEach(async () => {
    manifests.set('notes', { name: 'notes', displayName: 'Notes', description: 'Keeps notes.', permissions: ['agent'] })
    await loader.loadBuiltIns([{ manifest: { name: 'core' }, activate: () => {} }])
    await loader.loadFromDisk()
    await loader.askPending()
  })
  const set = (name: string, enabled: boolean) => ask({ action: 'setPluginEnabled', name, enabled })

  test('the list says what is on', async () => {
    const { text } = await ask({ action: 'listPlugins' })
    expect(text).toContain('- notes (Notes): on; permissions: agent. Keeps notes.')
    expect(text).toContain('- core: built in, always on.')
  })

  test('off, then on again', async () => {
    expect(await set('notes', false)).toEqual({ isError: false, text: 'The plugin "notes" is off.' })
    expect(usePlugins().record('notes')?.state).toBe('disabled')
    const on = await set('notes', true)
    expect(on.isError).toBe(false)
    expect(usePlugins().record('notes')?.state).toBe('active')
    expect(asked).toEqual(['notes']) // allowed before: no second question
  })

  test('the user can still say no to a plugin they never allowed', async () => {
    useSettings().data = {}
    agree = false
    await loader.reload('notes')
    const report = await set('notes', true)
    expect(report.isError).toBe(true)
    expect(report.text).toContain('off')
    expect(usePlugins().record('notes')?.state).toBe('disabled')
  })

  test('built-ins stay on, and unknown names are refused', async () => {
    expect((await set('core', false)).text).toContain('always on')
    expect((await set('ghost', true)).isError).toBe(true)
  })
})
