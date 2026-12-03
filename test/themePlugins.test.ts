import { describe, expect, test } from 'bun:test'
import { isThemePlugin } from '../src/plugins/themePlugins'
import type { PluginRecord } from '../src/stores/plugins'

const record = (manifest: Partial<PluginRecord['manifest']>, builtIn = false): PluginRecord => ({
  name: 'x',
  manifest: { name: 'x', ...manifest },
  builtIn,
  dir: null,
  state: 'disabled',
})

describe('which plugins are themes', () => {
  test('one that says so in plugin.json, even while off', () => {
    expect(isThemePlugin(record({ contributes: { themes: ['X'] } }), [], [])).toBe(true)
    expect(isThemePlugin(record({ themes: ['x.json'] }), [], [])).toBe(true)
  })

  test('one that registered a theme', () => {
    expect(isThemePlugin(record({}), [{ plugin: 'x' }], [])).toBe(true)
    expect(isThemePlugin(record({}), [{ plugin: 'other' }], [])).toBe(false)
  })

  test('not one with panels or background tasks, or a built-in one', () => {
    const themed = { contributes: { themes: ['X'] } }
    expect(isThemePlugin(record(themed), [], [{ plugin: 'x' }])).toBe(false)
    expect(isThemePlugin(record({ contributes: { themes: ['X'], panels: ['P'] } }), [], [])).toBe(false)
    expect(isThemePlugin(record(themed, true), [], [])).toBe(false)
  })
})
