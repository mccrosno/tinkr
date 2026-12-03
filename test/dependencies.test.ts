import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { PluginDependency, PluginManifest, PluginModule, TinkrApi } from '../src/plugins/api'
import { declaredDependencies, findCycle, loadOrder } from '../src/plugins/dependencies'
import { PluginLoader, type PluginSource } from '../src/plugins/loader'
import { atLeast } from '../src/plugins/version'
import { usePlugins } from '../src/stores/plugins'
import { useSettings } from '../src/stores/settings'
import { FakeFs } from './fakeFs'

// The registry gives each panel a container element. Bun has no DOM; this is all it uses.
const realDocument = (globalThis as { document?: unknown }).document
beforeAll(() => {
  ;(globalThis as { document?: unknown }).document = { createElement: () => ({ dataset: {}, remove() {} }) }
})
afterAll(() => {
  ;(globalThis as { document?: unknown }).document = realDocument
})

/** Plugins defined in code, served like a plugins folder. */
class FakeSource implements PluginSource {
  dir = '/home/me/.config/tinkr/plugins'
  modules = new Map<string, PluginModule>()
  manifests = new Map<string, PluginManifest>()
  onChange: (paths: string[]) => void = () => {}
  add(name: string, module: PluginModule, manifest: Partial<PluginManifest> = {}) {
    this.manifests.set(name, { name, ...manifest })
    this.modules.set(name, module)
  }
  async list() {
    return [...this.manifests.keys()]
  }
  async manifest(name: string) {
    const m = this.manifests.get(name)
    if (!m) throw new Error('not found')
    return m
  }
  async importModule(name: string) {
    return this.modules.get(name)!
  }
  async readFile(): Promise<string> {
    throw new Error('not found')
  }
  fileUrl(name: string, path: string, version: number) {
    return `tinkr-plugin://localhost/${name}/${version}/${path}`
  }
  async watch(onChange: (paths: string[]) => void) {
    this.onChange = onChange
    return () => {}
  }
}

let source: FakeSource
let loader: PluginLoader
let registry: ReturnType<typeof usePlugins>
/** "start a", "stop a", in the order they happened. */
let events: string[]
let refuse: string[]

beforeEach(async () => {
  setActivePinia(createPinia())
  registry = usePlugins()
  await useSettings().load(new FakeFs({ '/home/me/.config/tinkr': null }), '/home/me/.config/tinkr/settings.json')
  source = new FakeSource()
  events = []
  refuse = []
  loader = new PluginLoader(source, async (m) => !refuse.includes(m.name), 5)
})

async function boot() {
  await loader.loadFromDisk()
  await loader.askPending()
}

const state = (name: string) => registry.record(name)?.state
const why = (name: string) => registry.record(name)?.error

/** A plugin that records when it starts and stops, and keeps what it saw of `uses`. */
function plugin(name: string, manifest: Partial<PluginManifest> = {}, exports?: unknown) {
  const seen: (PluginDependency | null)[] = []
  let api: TinkrApi
  source.add(
    name,
    {
      activate(given) {
        api = given
        events.push(`start ${name}`)
        for (const dep of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })) seen.push(api.dependencies.get(dep))
        return exports
      },
      deactivate: () => void events.push(`stop ${name}`),
    },
    manifest,
  )
  return { seen, api: () => api }
}

describe('declarations', () => {
  test('reads both lists; a name in both is required', () => {
    const found = declaredDependencies({ name: 'p', dependencies: { a: '*', b: '>= 1.2' }, optionalDependencies: { b: '*', c: '2.0.0' } })
    expect(found).toEqual({
      problem: null,
      dependencies: [
        { name: 'a', minVersion: null, optional: false },
        { name: 'b', minVersion: '1.2', optional: false },
        { name: 'c', minVersion: '2.0.0', optional: true },
      ],
    })
  })

  test('says what is wrong', () => {
    const problem = (dependencies: unknown) => declaredDependencies({ name: 'p', dependencies } as PluginManifest).problem
    expect(problem(['a'])).toMatch(/should look like/)
    expect(problem({ '../a': '*' })).toMatch(/can't be a plugin's name/)
    expect(problem({ p: '*' })).toMatch(/itself/)
    expect(problem({ a: '^1.0.0' })).toMatch(/oldest version/)
    expect(problem({ a: true })).toMatch(/oldest version/)
  })

  test('compares versions', () => {
    expect(atLeast('1.2.0', '1.2')).toBe(true)
    expect(atLeast('1.10.0', '1.9.0')).toBe(true)
    expect(atLeast('1.2.0-beta', '1.2.0')).toBe(true)
    expect(atLeast('1.1.9', '1.2.0')).toBe(false)
    expect(atLeast(undefined, '1.0.0')).toBe(false)
  })

  test('orders dependencies first and finds circles, including ones through optional dependencies', () => {
    const manifests: Record<string, PluginManifest> = {
      a: { name: 'a', dependencies: { c: '*' } },
      b: { name: 'b' },
      c: { name: 'c', optionalDependencies: { d: '*' } },
      d: { name: 'd' },
    }
    expect(loadOrder(['a', 'b', 'c', 'd'], (n) => manifests[n])).toEqual(['d', 'c', 'a', 'b'])
    expect(findCycle('a', (n) => manifests[n])).toBeNull()
    manifests.d.optionalDependencies = { a: '*' }
    expect(findCycle('a', (n) => manifests[n])).toEqual(['a', 'c', 'd', 'a'])
  })
})

describe('loading plugins with dependencies', () => {
  test('a dependency starts first, and its exports and files are handed over', async () => {
    const pet = plugin('pet', { dependencies: { sprites: '1.0.0' } })
    plugin('sprites', { version: '1.4.0' }, { names: ['crab'] })
    await boot()
    expect(events).toEqual(['start sprites', 'start pet'])
    const sprites = pet.seen[0]!
    expect(sprites).toMatchObject({ name: 'sprites', version: '1.4.0', exports: { names: ['crab'] } })
    expect(sprites.url('img/crab.png')).toMatch(/^tinkr-plugin:\/\/localhost\/sprites\/\d+\/img\/crab\.png$/)
  })

  test('a required one that is missing, too old or broken keeps the plugin waiting', async () => {
    plugin('a', { dependencies: { nothing: '*' } })
    plugin('b', { dependencies: { old: '2.0.0' } })
    plugin('old', { version: '1.0.0' })
    plugin('c', { dependencies: { broken: '*' } })
    source.add('broken', {
      activate() {
        throw new Error('boom')
      },
    })
    await boot()
    expect([state('a'), state('b'), state('c')]).toEqual(['blocked', 'blocked', 'blocked'])
    expect(why('a')).toBe('needs "nothing", which isn\'t installed')
    expect(why('b')).toBe('needs "old" 2.0.0 or newer (version 1.0.0 is installed)')
    expect(why('c')).toBe('needs "broken", which failed to load')
  })

  test('it starts once the dependency is installed', async () => {
    plugin('pet', { dependencies: { sprites: '*' } })
    await boot()
    expect(state('pet')).toBe('blocked')
    plugin('sprites')
    await loader.reload('sprites')
    expect(state('pet')).toBe('active')
  })

  test('refusing the dependency leaves the dependent waiting until it is turned on', async () => {
    plugin('pet', { dependencies: { sprites: '*' } })
    plugin('sprites')
    refuse = ['sprites']
    await boot()
    expect(why('pet')).toBe('needs "sprites", which is turned off')
    await loader.setEnabled('sprites', true)
    expect(state('pet')).toBe('active')
  })

  test('without an optional one it runs anyway, and restarts when that appears or goes', async () => {
    const theme = plugin('theme', { optionalDependencies: { pet: '*' } })
    await boot()
    expect(theme.seen).toEqual([null])
    plugin('pet', {}, 'hello')
    await loader.reload('pet')
    expect(theme.seen.at(-1)?.exports).toBe('hello')
    events = []
    await loader.setEnabled('pet', false)
    expect(events).toEqual(['stop theme', 'stop pet', 'start theme'])
    expect(theme.seen.at(-1)).toBeNull()
    expect(state('theme')).toBe('active')
  })

  test('reloading a dependency stops its dependents first and starts them again after', async () => {
    plugin('base', {}, 1)
    plugin('middle', { dependencies: { base: '*' } })
    const top = plugin('top', { dependencies: { middle: '*' } })
    await boot()
    events = []
    await loader.reload('base')
    expect(events).toEqual(['stop top', 'stop middle', 'stop base', 'start base', 'start middle', 'start top'])
    expect(top.seen).toHaveLength(2)
    expect(top.seen[1]!.url('x')).not.toBe(top.seen[0]!.url('x'))
  })

  test('turning a dependency off stops the plugins that need it, and its panels go; on brings them back', async () => {
    plugin('sprites')
    source.add('pet', { activate: (api) => void api.panels.register({ id: 'main', title: 'Pet', mount: () => {} }) }, { dependencies: { sprites: '*' } })
    const removed: string[] = []
    registry.onPanelRemoved((id) => removed.push(id))
    await boot()
    await loader.reload('sprites')
    expect(removed).toEqual([]) // kept its place
    await loader.setEnabled('sprites', false)
    expect(state('pet')).toBe('blocked')
    expect(registry.panels.has('pet.main')).toBe(false)
    expect(removed).toEqual(['pet.main'])
    await loader.setEnabled('sprites', true)
    expect(registry.panels.has('pet.main')).toBe(true)
  })

  test('deleting a dependency, or removing it on disk, blocks the dependent', async () => {
    plugin('a', { dependencies: { x: '*' } })
    plugin('x')
    plugin('b', { dependencies: { y: '*' } })
    plugin('y')
    await boot()
    await loader.uninstall('x', async () => void source.manifests.delete('x'))
    expect(why('a')).toBe('needs "x", which isn\'t installed')
    source.manifests.delete('y')
    source.onChange([`${source.dir}/y/plugin.json`])
    await new Promise((r) => setTimeout(r, 40))
    expect(why('b')).toBe('needs "y", which isn\'t installed')
  })

  test('plugins that depend on each other are not started', async () => {
    plugin('a', { dependencies: { b: '*' } })
    plugin('b', { dependencies: { a: '*' } })
    plugin('c', { optionalDependencies: { d: '*' } })
    plugin('d', { optionalDependencies: { c: '*' } })
    await boot()
    expect([state('a'), state('b'), state('c'), state('d')]).toEqual(['blocked', 'blocked', 'blocked', 'blocked'])
    expect(why('a')).toMatch(/circle.*a → b → a/)
  })

  test('a bad declaration is an error, and asking for an unlisted plugin throws', async () => {
    plugin('bad', { dependencies: { x: 'latest' } })
    const good = plugin('good')
    await boot()
    expect(state('bad')).toBe('error')
    expect(() => good.api().dependencies.get('bad')).toThrow(/list it under/)
  })

  test('a slow dependency is waited for', async () => {
    let finish: (exports: string) => void = () => {}
    loader = new PluginLoader(source, async () => true, 5, 5)
    source.add('slow', { activate: () => new Promise<string>((r) => (finish = r)) })
    const pet = plugin('pet', { dependencies: { slow: '*' } })
    await boot()
    expect(why('pet')).toBe('needs "slow", which hasn\'t finished starting')
    finish('ready')
    await new Promise((r) => setTimeout(r, 20))
    expect(state('pet')).toBe('active')
    expect(pet.seen[0]?.exports).toBe('ready')
  })

  test('safe mode stops everything, and ending it starts them in order', async () => {
    plugin('pet', { dependencies: { sprites: '*' } })
    plugin('sprites')
    await boot()
    await loader.setSafeMode('asked')
    expect([state('pet'), state('sprites')]).toEqual(['paused', 'paused'])
    events = []
    await loader.setSafeMode(null)
    expect(events).toEqual(['start sprites', 'start pet'])
  })
})
