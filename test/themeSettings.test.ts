import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { BASE_SHAPE, builtInThemes } from '../src/builtins/themeSettings'
import { declaredSettings } from '../src/plugins/settingsSchema'

const themes = builtInThemes({ dusk: 'dusk.svg', paper: 'paper.svg' })
const theme = (id: string) => themes.find((t) => t.id === id)!
const defaults = (key: string) => themes.flatMap((t) => t.settings).find((s) => s.key === key)!.default
const withValues = (id: string, values: Record<string, unknown>) => theme(id).build((key) => values[key] ?? defaults(key))

describe("Tinkr's own themes' settings", () => {
  test('are all usable, as a plugin.json would list them', () => {
    const all = themes.flatMap((t) => t.settings)
    const declared = declaredSettings({ name: 'themes', settings: all })
    expect(declared.problems).toEqual([])
    expect(declared.settings).toHaveLength(all.length)
    for (const t of themes) expect(t.settings.map((s) => s.key)).toContain(`${t.id}.gap`)
  })

  test('at their defaults change nothing', () => {
    expect(withValues('system', {})).toEqual({ id: 'system', name: 'System', kind: 'system' })
    expect(withValues('tinkr-dark', {})).toEqual({ id: 'tinkr-dark', name: 'Tinkr Dark', kind: 'dark' })
    expect(withValues('console', {}).tokens).toMatchObject({ gap: '1px', 'radius-card': '0px', accent: '#6fe0ad' })
    expect(withValues('dusk', {})).toMatchObject({ translucency: 0.2, background: { image: 'dusk.svg', size: 'cover' } })
    expect(withValues('dusk', {}).blur).toBeUndefined()
  })

  test("a shape's default is what the theme or tokens.css has", () => {
    const css = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8')
    const base = (name: string) => parseInt(new RegExp(`--tk-${name}:\\s*(\\d+)px`).exec(css)![1])
    expect([BASE_SHAPE.gap, BASE_SHAPE.corners]).toEqual([base('gap'), base('radius-card')])
    for (const t of themes) {
      const own = t.build(defaults).tokens ?? {}
      expect(defaults(`${t.id}.gap`)).toBe(parseInt(own.gap ?? `${BASE_SHAPE.gap}`))
      expect(defaults(`${t.id}.corners`)).toBe(parseInt(own['radius-card'] ?? `${BASE_SHAPE.corners}`))
    }
  })

  test('changed values change the theme, and only that one', () => {
    expect(withValues('midnight', { 'midnight.gap': 0, 'midnight.accent': 'rose' }).tokens).toMatchObject({ gap: '0px', accent: '#ee86a8', bg: '#0d1117' })
    expect(withValues('midnight', {}).tokens!.accent).toBe('#58a6ff')
    expect(withValues('dusk', { 'dusk.picture': 40 }).background).toMatchObject({ opacity: 0.4 })
    expect(withValues('glass', { 'glass.solidCode': false }).panelTranslucency).toEqual({})
    expect(withValues('system', { 'system.nav': 'rail' }).tokens).toEqual({ nav: 'rail' })
  })
})
