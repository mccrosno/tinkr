// Safe mode, the crash-loop guard, and what a plugin can still do after it's unloaded
// or while its activate hangs.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { PluginManifest, PluginModule, TinkrApi } from '../src/plugins/api'
import { createApi } from '../src/plugins/host'
import { PluginLoader, type PluginSource } from '../src/plugins/loader'
import { isSafeModeShortcut } from '../src/plugins/safeMode'
import { StartupGuard } from '../src/plugins/startupGuard'
import { usePluginStyles } from '../src/stores/pluginStyles'
import { usePlugins } from '../src/stores/plugins'
import { useSettings } from '../src/stores/settings'
import { FakeFs } from './fakeFs'

describe('startup guard', () => {
  let file: string | null
  const fs = {
    async readText() {
      if (file === null) throw new Error('not found')
      return file
    },
    async writeText(_path: string, text: string) {
      file = text
    },
  }
  const start = () => new StartupGuard(fs, 'startup.json')
  const count = () => (JSON.parse(file!) as { unfinished: number }).unfinished
  beforeEach(() => (file = null))

  test('two starts that never finish put the third in safe mode', async () => {
    expect(await start().begin()).toBe(false)
    expect(count()).toBe(1)
    expect(await start().begin()).toBe(false)
    expect(await start().begin()).toBe(true)
  })

  test('a start that finishes clears the count', async () => {
    await start().begin()
    const second = start()
    await second.begin()
    await second.finished()
    expect(count()).toBe(0)
    expect(await start().begin()).toBe(false)
  })

  test('it stays in safe mode, across restarts, until the user leaves it', async () => {
    file = '{"unfinished":2}'
    const guard = start()
    expect(await guard.begin()).toBe(true)
    await guard.finished() // the window ran fine without plugins
    expect(await start().begin()).toBe(true)
    await guard.reset()
    expect(count()).toBe(0)
  })

  test('counts after it has run for a while', async () => {
    const guard = start()
    await guard.begin()
    guard.loaded(5)
    expect(count()).toBe(1)
    await new Promise((r) => setTimeout(r, 30))
    expect(count()).toBe(0)
  })

  test('a file that makes no sense counts from zero', async () => {
    file = 'oops'
    expect(await start().begin()).toBe(false)
    expect(count()).toBe(1)
  })
})

test('the safe mode shortcut is Ctrl (or Cmd) + Alt + Shift + S, by physical key', () => {
  const key = { ctrlKey: true, metaKey: false, altKey: true, shiftKey: true, code: 'KeyS' }
  expect(isSafeModeShortcut(key)).toBe(true)
  expect(isSafeModeShortcut({ ...key, ctrlKey: false, metaKey: true })).toBe(true)
  expect(isSafeModeShortcut({ ...key, shiftKey: false })).toBe(false)
  expect(isSafeModeShortcut({ ...key, code: 'KeyD' })).toBe(false)
})

// The registry gives each panel a container element. Bun has no DOM; this is all it uses.
const realDocument = (globalThis as { document?: unknown }).document
beforeAll(() => {
  ;(globalThis as { document?: unknown }).document = { createElement: () => ({ dataset: {}, remove() {} }) }
})
afterAll(() => {
  ;(globalThis as { document?: unknown }).document = realDocument
})

class Source implements PluginSource {
  dir = '/plugins'
  modules = new Map<string, PluginModule>()
  add(name: string, module: PluginModule) {
    this.modules.set(name, module)
  }
  async list() {
    return [...this.modules.keys()]
  }
  async manifest(name: string): Promise<PluginManifest> {
    return { name }
  }
  async importModule(name: string) {
    return this.modules.get(name)!
  }
  async readFile(): Promise<string> {
    throw new Error('not found')
  }
  fileUrl(name: string, path: string) {
    return `${name}/${path}`
  }
  async watch() {
    return () => {}
  }
}

describe('plugins', () => {
  let source: Source
  let asked: string[]
  let loader: PluginLoader
  let registry: ReturnType<typeof usePlugins>
  const state = (name: string) => registry.record(name)?.state
  const command = (id: string): PluginModule => ({ activate: (api) => void api.commands.register({ id, title: id, run() {} }) })

  beforeEach(async () => {
    setActivePinia(createPinia())
    registry = usePlugins()
    await useSettings().load(new FakeFs({ '/c': null }), '/c/settings.json')
    source = new Source()
    asked = []
    loader = new PluginLoader(
      source,
      async (manifest) => {
        asked.push(manifest.name)
        return true
      },
      1,
      20,
    )
    await loader.askPending() // from now on, new plugins are asked about right away
  })

  test('in safe mode nothing on disk runs or is asked about, until turned on by hand', async () => {
    useSettings().setApproval('known', true)
    useSettings().setApproval('off', false)
    source.add('known', command('a'))
    source.add('new', command('b'))
    source.add('off', command('c'))
    await loader.setSafeMode('asked')
    await loader.loadFromDisk()
    expect([state('known'), state('new'), state('off')]).toEqual(['paused', 'paused', 'disabled'])
    expect(registry.commands.size).toBe(0)
    expect(asked).toEqual([])

    await loader.setEnabled('known', true)
    expect(state('known')).toBe('active')
    // One nobody has answered about is still asked about.
    await loader.setEnabled('new', true)
    expect(asked).toEqual(['new'])
    expect(state('new')).toBe('active')
    expect(state('off')).toBe('disabled')
  })

  test('starting safe mode unloads, ending it loads again, and approvals are kept', async () => {
    useSettings().setApproval('p', true)
    source.add('p', command('go'))
    await loader.loadFromDisk()
    await loader.setSafeMode('asked')
    expect(state('p')).toBe('paused')
    expect(registry.commands.size).toBe(0)
    await loader.reload('p') // a change on disk doesn't get it going
    expect(state('p')).toBe('paused')
    await loader.setSafeMode(null)
    expect(state('p')).toBe('active')
    expect(registry.commands.has('p.go')).toBe(true)
    expect(useSettings().approval('p')).toBe(true)
  })

  test('a plugin tried in safe mode is not loaded twice when safe mode ends', async () => {
    useSettings().setApproval('p', true)
    source.add('p', command('go'))
    await loader.setSafeMode('asked')
    await loader.loadFromDisk()
    await loader.setEnabled('p', true)
    await loader.setSafeMode(null)
    expect(state('p')).toBe('active')
    expect(registry.commands.size).toBe(1)
  })

  test('an activate that never finishes does not hold up the others', async () => {
    useSettings().setApproval('hangs', true)
    useSettings().setApproval('next', true)
    source.add('hangs', { activate: () => new Promise<void>(() => {}) })
    source.add('next', command('go'))
    await loader.loadFromDisk()
    expect([state('hangs'), state('next')]).toEqual(['active', 'active'])
    expect(registry.log.some((l) => l.plugin === 'hangs' && l.level === 'warn' && l.text.includes("hasn't finished"))).toBe(true)
  })

  test('an activate that fails after the wait still fails the plugin', async () => {
    useSettings().setApproval('late', true)
    source.add('late', {
      activate: async (api) => {
        api.commands.register({ id: 'go', title: 'go', run() {} })
        await new Promise((r) => setTimeout(r, 50))
        throw new Error('too late')
      },
    })
    await loader.loadFromDisk()
    expect(state('late')).toBe('active')
    await new Promise((r) => setTimeout(r, 80))
    expect(state('late')).toBe('error')
    expect(registry.commands.size).toBe(0)
  })

  test('after unloading, the api adds nothing and says so once', () => {
    const handle = createApi({ name: 'p', manifest: { name: 'p' }, dir: null, builtIn: false })
    const api: TinkrApi = handle.api
    const styles = usePluginStyles()
    api.themes.override({ accent: 'red' })
    handle.disposeAll()
    expect(styles.tokens()).toEqual({})

    api.commands.register({ id: 'go', title: 'go', run() {} })
    api.themes.override({ accent: 'blue' }).set({ accent: 'green' })
    api.styles.add('button {}').set('a {}') // no document here: it must not be touched
    let mounted = false
    api.panels.register({ id: 'x', title: 'x', mount: () => void (mounted = true) })
    expect(mounted).toBe(false)
    expect(registry.commands.size).toBe(0)
    expect(styles.tokens()).toEqual({})
    expect(registry.log.filter((l) => l.text.includes('after the plugin was unloaded'))).toHaveLength(1)
  })
})
