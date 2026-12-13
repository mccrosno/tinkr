// Claude's list_components (src/app/components.ts), the library it reads (listComponents,
// with plugins that are off), and the Console note for a component plugin.json doesn't list.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { listComponentsTool } from '../src/app/components'
import { kit, listComponents } from '../src/kit'
import { createComponentsApi } from '../src/kit/api'
import type { ComponentDefinition, ComponentInfo, Disposable, PluginState } from '../src/plugins/api'
import { usePlugins } from '../src/stores/plugins'

beforeEach(() => setActivePinia(createPinia()))

const info = (over: Partial<ComponentInfo>): ComponentInfo => ({
  id: 'tk-x',
  version: '1.0.0',
  provider: 'tk',
  status: 'ready',
  kind: 'element',
  docs: '',
  display: 'contents',
  props: {},
  events: [],
  parts: {},
  tokens: {},
  example: null,
  extends: null,
  ...over,
})

const SEGMENTED = info({
  id: 'tk-segmented',
  docs: 'One choice from a few options, as a row of buttons.',
  props: {
    options: { type: 'array', required: true, description: 'Strings, or { value, label }.' },
    size: { type: 'enum', values: ['s', 'm'], default: 'm' },
  },
  events: ['change'],
  parts: { root: 'The control', option: 'One button' },
  tokens: { '--tk-seg-gap': 'Space between buttons' },
  example: { options: ['a', 'b'], value: 'a' },
})
const TABS = info({ id: 'tk-tabs', docs: 'Tabs over panes.', props: { tabs: { type: 'array' } }, events: ['select'] })
const HOVER = info({ id: 'tk-hover', kind: 'behavior', docs: 'A card on hover.', example: { rows: [] } })
const GAUGE = info({ id: 'weather-gauge', provider: 'weather', version: '2.0.0', docs: 'A dial.', props: { value: { type: 'number', min: 0, max: 100 } } })
const ROSE = info({ id: 'weather-rose', provider: 'weather', status: 'off', version: '', docs: 'Provided by plugin "weather", which is turned off.' })
const ALL = [SEGMENTED, TABS, HOVER, GAUGE, ROSE]

const states = (map: Record<string, PluginState>) => (name: string) => map[name]

describe('list_components', () => {
  test('lists every component by provider, with props and events, and says how to see one in full', () => {
    const { text, isError } = listComponentsTool({}, ALL, states({ weather: 'active' }))
    expect(isError).toBe(false)
    expect(text).toStartWith('5 components.')
    expect(text).toContain('"minTinkr": "2.7.0"')
    expect(text).toContain("Tinkr's:\n- tk-hover 1.0.0 (attach): A card on hover.")
    expect(text).toContain('- tk-segmented 1.0.0: One choice from a few options, as a row of buttons. Props: options: array (required), size: s|m = "m". Events: change.')
    expect(text).toContain('From plugin "weather":\n- weather-gauge 2.0.0: A dial. Props: value: number 0..100.')
    expect(text).toContain(`- weather-rose (off. Plugin "weather" is on but hasn't registered it`)
    // Parts, tokens and code only in full.
    expect(text).not.toContain('--tk-seg-gap')
  })

  test('says what to do about a component whose plugin is off', () => {
    const say = (state: PluginState) => listComponentsTool({ id: 'weather-rose' }, ALL, states({ weather: state })).text
    expect(say('disabled')).toContain('turn it on (set_plugin_enabled, if the user wants it)')
    expect(say('error')).toContain('plugin_status "weather"')
    expect(say('blocked')).toContain("can't start")
    expect(say('paused')).toContain('safe mode')
    // Nothing more is known about it.
    expect(say('disabled')).not.toContain('Props')
  })

  test('one component in full: props, events, parts, tokens, the tag and code to paste', () => {
    const { text, isError } = listComponentsTool({ id: 'tk-segmented' }, ALL)
    expect(isError).toBe(false)
    expect(text).toStartWith("tk-segmented 1.0.0 (Tinkr's, ready)\nIt is an element, made with api.components.create.")
    expect(text).toContain('- options: array (required): Strings, or { value, label }.')
    expect(text).toContain('- size: s|m = "m"')
    expect(text).toContain('Events: change (prop onChange, DOM event tk-change on its element)')
    expect(text).toContain('component.tk-segmented (The control); component.tk-segmented.option (One button)')
    expect(text).toContain('--tk-seg-gap (Space between buttons)')
    expect(text).toContain('Tag: <tk-segmented>')
    expect(text).toContain(`Code (from its example):\nconst segmented = api.components.create('tk-segmented', {"options":["a","b"],"value":"a"})\nparent.append(segmented.el)`)
    expect(text).not.toContain('dependencies')

    const plugin = listComponentsTool({ id: 'weather-gauge' }, ALL).text
    expect(plugin).toContain('(plugin "weather", ready)')
    expect(plugin).toContain('"dependencies": { "weather": "*" }')

    const behavior = listComponentsTool({ id: 'TK-HOVER ' }, ALL).text
    expect(behavior).toContain('adds behaviour to an element you have, with api.components.attach')
    expect(behavior).toContain(`api.components.attach('tk-hover', element, {"rows":[]})`)
    expect(behavior).not.toContain('Tag:')

    const broken = listComponentsTool({ id: 'tk-broken' }, [info({ id: 'tk-broken', status: 'broken', problem: 'it builds on tk-gone, which nothing provides' })]).text
    expect(broken).toContain('broken: it builds on tk-gone, which nothing provides.')
  })

  test("an unknown id is an error that suggests what's close", () => {
    const { text, isError } = listComponentsTool({ id: 'segmented' }, ALL)
    expect(isError).toBe(true)
    expect(text).toContain('Did you mean tk-segmented?')
    expect(listComponentsTool({ id: 'nope-nothing' }, ALL).text).not.toContain('Did you mean')
  })

  test('provider and query narrow the list; a few left are shown in full', () => {
    expect(listComponentsTool({ provider: 'Tinkr' }, ALL).text).toContain("tk-hover 1.0.0 (Tinkr's, ready)")
    expect(listComponentsTool({ provider: 'tk' }, ALL).text).not.toContain('weather')
    const weather = listComponentsTool({ provider: 'weather' }, ALL).text
    expect(weather).toContain('weather-gauge 2.0.0 (plugin "weather", ready)')
    expect(weather).not.toContain('tk-')
    expect(listComponentsTool({ provider: 'nobody' }, ALL)).toEqual({ text: 'No components from plugin "nobody". Providers: tk, weather.', isError: false })
    const query = listComponentsTool({ query: 'buttons choice' }, ALL).text
    expect(query).toStartWith('tk-segmented 1.0.0')
    expect(listComponentsTool({ provider: 'tk', query: 'dial' }, ALL).text).toBe(`No components of Tinkr's matching "dial".`)
    expect(listComponentsTool({}, []).text).toBe('No components.')
  })

  test('answers stay bounded: a long list is cut with a count, long docs are clipped', () => {
    const id = (i: number) => `tk-c${String(i).padStart(3, '0')}`
    const many = listComponentsTool({}, Array.from({ length: 100 }, (_, i) => info({ id: id(i), docs: 'Short.' }))).text
    expect(many).toContain('…and 40 more: narrow it with `provider` or `query`.')
    expect(many).toContain('tk-c059')
    expect(many).not.toContain('tk-c060')
    const long = listComponentsTool({}, Array.from({ length: 100 }, (_, i) => info({ id: id(i), docs: 'x'.repeat(1000) }))).text
    expect(long).toMatch(/…and \d+ more: narrow it/)
    expect(long).not.toContain('x'.repeat(301))
    expect(long.length).toBeLessThanOrEqual(16_000)
  })
})

describe('the library as the tool reads it', () => {
  test("plugins' declared components that aren't loaded are listed as off, and a bad list doesn't break it", () => {
    const plugins = usePlugins()
    plugins.upsertPlugin({ name: 'weather', manifest: { name: 'weather', contributes: { components: ['weather-rose', 'not-weathers'] } }, builtIn: false, dir: '/p/weather', state: 'disabled' })
    plugins.upsertPlugin({ name: 'broken', manifest: { name: 'broken', contributes: { components: 42 as never } }, builtIn: false, dir: '/p/broken', state: 'active' })
    const gone = kit.register('tk', true, { name: 'tool-check', version: '1.0.0', docs: 'Only for this test.', create: () => ({ el: {} as HTMLElement }) })
    try {
      const list = listComponents()
      expect(list.map((c) => c.id)).toEqual(['tk-tool-check', 'weather-rose'])
      expect(list[1]).toMatchObject({ provider: 'weather', status: 'off' })
      // Two are few enough to be shown in full.
      const text = listComponentsTool().text
      expect(text).toContain("tk-tool-check 1.0.0 (Tinkr's, ready)\nIt is an element")
      expect(text).toContain('weather-rose (plugin "weather", off. Plugin "weather" is turned off: turn it on')
    } finally {
      gone.dispose()
    }
  })
})

describe('a component plugin.json does not list', () => {
  const def = (name: string): ComponentDefinition => ({ name, version: '1.0.0', create: () => ({ el: {} as HTMLElement }) })

  function apiFor(name: string, declared: string[], builtIn = false) {
    const undo: Disposable[] = []
    const { api } = createComponentsApi({
      name,
      builtIn,
      register(make) {
        const made = make()
        undo.push(made)
        return made
      },
      listen: (subscribe) => ({ dispose: subscribe() }),
      isDisposed: () => false,
      warnLate() {},
      declared: () => declared,
    })
    return { api, undo: () => undo.splice(0).forEach((d) => d.dispose()) }
  }
  const notes = () => usePlugins().log.filter((l) => l.text.includes('listed in plugin.json'))

  test('gets one Console note naming what to add; listed ones get none', async () => {
    const { api, undo } = apiFor('meteo', ['meteo-dial'])
    try {
      api.register(def('dial'))
      api.register(def('rose'))
      api.register(def('wind'))
      await Promise.resolve()
      expect(notes().map((l) => [l.plugin, l.level, l.text])).toEqual([
        ['meteo', 'info', 'components meteo-rose, meteo-wind aren\'t listed in plugin.json. Add "contributes": { "components": ["meteo-dial", "meteo-rose", "meteo-wind"] }, so the Components panel and Claude can show them while the plugin is off.'],
      ])
      // A component registered later gets a note of its own, once.
      api.register(def('later'))
      await Promise.resolve()
      expect(notes().length).toBe(2)
      expect(notes()[1]!.text).toStartWith("component meteo-later isn't listed")
    } finally {
      undo()
    }
  })

  test("Tinkr's own components need no listing", async () => {
    const { api, undo } = apiFor('components', [], true)
    try {
      api.register(def('note-check'))
      await Promise.resolve()
      expect(notes()).toEqual([])
    } finally {
      undo()
    }
  })
})
