// Settings listed in plugin.json: checking the list, reading values through the plugin
// API, and opening the Settings panel at a plugin.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { PluginManifest, PluginSetting } from '../src/plugins/api'
import { createApi } from '../src/plugins/host'
import { declaredSettings, settingValue } from '../src/plugins/settingsSchema'
import { usePlugins } from '../src/stores/plugins'
import { useSettings } from '../src/stores/settings'
import { useSettingsView } from '../src/stores/settingsView'
import { FakeFs } from './fakeFs'

const SETTINGS: PluginSetting[] = [
  { key: 'notify', label: 'Notify', type: 'boolean', default: true },
  { key: 'name', label: 'Name', type: 'text', default: '' },
  { key: 'every', label: 'Every', type: 'number', default: 60, min: 10, max: 120 },
  { key: 'sort', label: 'Sort', type: 'select', default: 'date', options: ['date', { value: 'name', label: 'By name' }] },
]

const manifest = (settings: unknown): PluginManifest => ({ name: 'p', settings: settings as PluginSetting[] })

describe('settings in plugin.json', () => {
  test('every kind is accepted', () => {
    expect(declaredSettings(manifest(SETTINGS))).toEqual({ settings: SETTINGS, problems: [] })
    expect(declaredSettings({ name: 'p' })).toEqual({ settings: [], problems: [] })
  })

  test('entries that can’t be used are left out and explained', () => {
    const bad = [
      'text',
      { label: 'No key', type: 'boolean', default: true },
      { key: '__proto__', label: 'Odd key', type: 'boolean', default: true },
      { key: 'a', type: 'boolean', default: true },
      { key: 'b', label: 'B', type: 'colour', default: 'red' },
      { key: 'c', label: 'C', type: 'boolean', default: 'yes' },
      { key: 'd', label: 'D', type: 'number', default: 5, min: 10 },
      { key: 'e', label: 'E', type: 'number', default: 5, step: 0 },
      { key: 'f', label: 'F', type: 'select', default: 'x', options: [] },
      { key: 'g', label: 'G', type: 'select', default: 'x', options: ['y'] },
      { key: 'h', label: 'H', type: 'text' },
      { key: 'ok', label: 'Fine', type: 'boolean', default: false },
      { key: 'ok', label: 'Again', type: 'boolean', default: false },
    ]
    const result = declaredSettings(manifest(bad))
    expect(result.settings.map((s) => s.key)).toEqual(['ok'])
    expect(result.problems).toHaveLength(bad.length - 1)
    expect(result.problems.join('\n')).toContain('setting "g" was left out: "default" should be one of the options')
    expect(declaredSettings(manifest({})).problems).toEqual(['plugin.json: "settings" should be a list'])
  })

  test('a saved value is used only if it fits', () => {
    const [notify, name, every, sort] = SETTINGS as [PluginSetting, PluginSetting, PluginSetting, PluginSetting]
    expect(settingValue(notify, false)).toBe(false)
    expect(settingValue(notify, 'false')).toBe(true)
    expect(settingValue(name, 'Ada')).toBe('Ada')
    expect(settingValue(name, 3)).toBe('')
    expect(settingValue(every, 500)).toBe(120)
    expect(settingValue(every, null)).toBe(60)
    expect(settingValue(sort, 'name')).toBe('name')
    expect(settingValue(sort, 'size')).toBe('date')
  })
})

describe('reading them through the plugin API', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    await useSettings().load(new FakeFs({ '/cfg': null }), '/cfg/settings.json')
  })
  const api = () => createApi({ name: 'p', manifest: manifest(SETTINGS), dir: '/plugins/p', builtIn: false }).api

  test('listed settings have their defaults; other values keep the fallback', async () => {
    const { settings } = api()
    expect(settings.get<number>('every')).toBe(60)
    expect(settings.get('every', 5)).toBe(60)
    expect(settings.get('total', 0)).toBe(0)
    expect(settings.get('total')).toBeUndefined()
    await settings.set('every', 30)
    await settings.set('total', 4)
    expect(settings.get<number>('every')).toBe(30)
    expect(settings.get('total', 0)).toBe(4)
    await settings.set('every', undefined)
    expect(settings.get<number>('every')).toBe(60)
  })

  test('the plugin hears about changes, and a listener that throws is logged', async () => {
    const { settings } = api()
    const heard: string[] = []
    settings.onDidChange(() => {
      throw new Error('boom')
    })
    settings.onDidChange((key) => heard.push(key))
    useSettings().setPluginValue('p', 'notify', false)
    useSettings().setPluginValue('someone-else', 'notify', false)
    expect(heard).toEqual(['notify'])
    expect(usePlugins().log.map((l) => [l.plugin, l.level])).toEqual([['p', 'error']])
  })
})

describe('the Settings panel’s page', () => {
  beforeEach(() => setActivePinia(createPinia()))

  test('can be opened at a plugin, or at the list', () => {
    const view = useSettingsView()
    expect(view.page).toBe('tinkr')
    view.showPlugins('word-count')
    expect([view.page, view.plugin]).toEqual(['plugins', 'word-count'])
    view.showPlugins()
    expect(view.plugin).toBeNull()
  })
})
