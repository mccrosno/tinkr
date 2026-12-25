import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { usePlugins } from '../src/stores/plugins'
import { forScheme } from '../src/theme/apply'
import { findLook, lookName, readStyles, styleDefinition } from '../src/theme/styles'
import { UserThemes, type ThemeFolder } from '../src/theme/userThemes'
import type { ThemeDefinition } from '../src/plugins/api'

const HARBOR: ThemeDefinition = {
  id: 'harbor',
  name: 'Harbor',
  kind: 'dark',
  tokens: { accent: '#00f', radius: '10px' },
  css: 'a{}',
  styles: [
    { id: 'night', name: 'Night' },
    { id: 'buoy', name: 'Buoy', tokens: { '--tk-accent': '#f70' }, css: 'b{}' },
    { id: 'tide', name: 'Tide', kind: 'system', light: { tokens: { bg: '#fff' } }, dark: { tokens: { bg: '#000' } } },
  ],
}

describe('theme styles', () => {
  let plugins: ReturnType<typeof usePlugins>
  beforeEach(() => {
    setActivePinia(createPinia())
    plugins = usePlugins()
  })
  const register = (def: ThemeDefinition) => plugins.registerTheme('demo', 'demo.harbor', def, (p) => p)

  test('one entry, with a look for each style; the first keeps the plain id', () => {
    register(HARBOR)
    expect(plugins.themes).toHaveLength(1)
    const t = plugins.themes[0]!
    expect([t.id, t.name, t.styleName]).toEqual(['demo.harbor', 'Harbor', 'Night'])
    expect(t.styles!.map((s) => s.id)).toEqual(['demo.harbor', 'demo.harbor:buoy', 'demo.harbor:tide'])
  })

  test('a style lists only what differs', () => {
    register(HARBOR)
    const [night, buoy, tide] = plugins.themes[0]!.styles!
    expect(buoy!.tokens).toEqual({ '--tk-accent': '#f70', '--tk-radius': '10px' })
    expect(buoy!.css).toBe('a{}\nb{}')
    expect(night!.css).toBe('a{}')
    expect(tide!.kind).toBeNull()
    expect(forScheme(tide!, true).tokens['--tk-bg']).toBe('#fff')
    expect(lookName(buoy!)).toBe('Harbor: Buoy')
  })

  test('a choice whose style has gone falls back to the theme', () => {
    register(HARBOR)
    expect(findLook(plugins.themes, 'demo.harbor:buoy')?.styleName).toBe('Buoy')
    expect(findLook(plugins.themes, 'demo.harbor:gone')?.id).toBe('demo.harbor')
    expect(findLook(plugins.themes, 'demo.other')).toBeUndefined()
  })

  test('styles that cannot be used are left out and said', () => {
    const said: string[] = []
    const styles = [{ id: 'a', name: 'A' }, { id: 'a', name: 'Again' }, { name: 'No id' }, { id: 'b:c' }]
    expect(readStyles(styles, (m) => said.push(m)).map((s) => s.name)).toEqual(['A'])
    expect(said).toHaveLength(3)
    expect(readStyles('night', (m) => said.push(m))).toEqual([])
    expect(said).toHaveLength(4)
  })

  test('a style cannot add hosts to load from', () => {
    const style = { id: 'x', name: 'X', remote: ['evil.example'] } as object as NonNullable<ThemeDefinition['styles']>[number]
    expect(styleDefinition(HARBOR, style).remote).toBeUndefined()
    register({ ...HARBOR, styles: [{ id: 'n', name: 'N' }, { id: 'x', name: 'X', css: 'a{background:url(https://evil.example/a)}' }] })
    expect(plugins.themes[0]!.styles!.map((s) => s.styleName)).toEqual(['N'])
  })

  test("a theme file's styles can name their own files", async () => {
    const files: Record<string, string> = {
      'sea.json': JSON.stringify({ kind: 'dark', styles: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', cssFile: 'b.css', background: { image: 'b.svg' } }] }),
      'b.css': 'b{}',
      'b.svg': '<svg/>',
    }
    const folder: ThemeFolder = {
      dir: '/themes',
      list: async () => Object.keys(files),
      readText: async (n) => files[n]!,
      readBytes: async (n) => new TextEncoder().encode(files[n]!),
      writeText: async () => {},
    }
    await new UserThemes(folder, (t) => plugins.registerTheme('themes', t.id, t, (p) => p), () => {}).load()
    const b = plugins.themes[0]!.styles![1]!
    expect([b.id, b.css]).toEqual(['user.sea:b', 'b{}'])
    expect(b.background?.url).toBe(`data:image/svg+xml;base64,${btoa('<svg/>')}`)
  })
})
