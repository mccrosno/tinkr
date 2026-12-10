import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { createPinia, setActivePinia } from 'pinia'
import { usePlugins } from '../src/stores/plugins'
import type { ResolvedTheme } from '../src/theme/apply'
import { UserThemes, baseTokens, copyTheme, type ThemeFolder } from '../src/theme/userThemes'

/** A themes folder held in memory. */
function folder(files: Record<string, string>): ThemeFolder & { files: Map<string, string> } {
  const map = new Map(Object.entries(files))
  const read = async (name: string) => {
    const text = map.get(name)
    if (text === undefined) throw new Error(`no such file: ${name}`)
    return text
  }
  return {
    dir: '/themes',
    files: map,
    list: async () => [...map.keys()],
    readText: read,
    readBytes: async (name) => new TextEncoder().encode(await read(name)),
    writeText: async (name, text) => void map.set(name, text),
  }
}

const OCEAN = JSON.stringify({ name: 'Ocean', kind: 'dark', tokens: { accent: '#08f' }, background: { image: 'sea.svg' }, translucency: 0.3, cssFile: 'ocean.css' })

describe('user themes', () => {
  let plugins: ReturnType<typeof usePlugins>
  let problems: string[]
  const load = async (f: ThemeFolder) => {
    const user = new UserThemes(f, (t) => plugins.registerTheme('themes', t.id, t, (p) => p), (m) => problems.push(m))
    await user.load()
    return user
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    plugins = usePlugins()
    problems = []
  })

  test('each JSON file is a theme, with its picture and CSS read from the folder', async () => {
    await load(folder({ 'ocean.json': OCEAN, 'sea.svg': '<svg/>', 'ocean.css': 'b{}', 'notes.txt': 'x' }))
    expect(problems).toEqual([])
    expect(plugins.themes).toHaveLength(1)
    const t = plugins.themes[0]
    expect([t.id, t.name, t.css]).toEqual(['user.ocean', 'Ocean', 'b{}'])
    expect(t.background?.url).toBe(`data:image/svg+xml;base64,${btoa('<svg/>')}`)
  })

  test('edits, new files and deleted files are picked up', async () => {
    const f = folder({ 'a.json': '{ "kind": "dark" }' })
    const user = await load(f)
    expect(plugins.themes.map((t) => t.name)).toEqual(['a'])
    f.files.set('a.json', '{ "kind": "dark", "name": "Changed" }')
    f.files.set('b.json', '{ "kind": "light" }')
    await user.load()
    expect(plugins.themes.map((t) => t.name)).toEqual(['Changed', 'b'])
    f.files.delete('a.json')
    await user.load()
    expect(plugins.themes.map((t) => t.id)).toEqual(['user.b'])
  })

  test('a broken file is reported once and doesn’t stop the others', async () => {
    const f = folder({
      'bad.json': '{',
      'kindless.json': '{}',
      'out.json': '{ "kind": "dark", "cssFile": "../settings.json" }',
      'exe.json': '{ "kind": "dark", "background": { "image": "a.exe" } }',
      'good.json': '{ "kind": "dark" }',
    })
    const user = await load(f)
    expect(plugins.themes.map((t) => t.id)).toEqual(['user.good'])
    expect(problems).toHaveLength(4)
    expect(problems.join('\n')).toContain('inside the themes folder')
    await user.load()
    expect(problems).toHaveLength(4)
  })
})

describe('copying a theme', () => {
  const css = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8')
  const theme: ResolvedTheme = {
    id: 'dusk', plugin: 'themes', name: 'Dusk', kind: 'dark', tokens: { '--tk-bg': '#15131c' },
    background: { url: '/assets/dusk.svg', size: 'cover', position: 'center', opacity: 1 },
    translucency: 0.5, blur: 18, css: '',
  }

  test('a copy of a light-and-dark theme keeps both sides', async () => {
    const sided: ResolvedTheme = {
      id: 'p.day', plugin: 'p', name: 'Day', kind: null, tokens: {}, background: null, translucency: 0.2, blur: 0, css: '',
      light: { tokens: { '--tk-bg': '#fbf4e6' }, background: { url: '/day.svg', size: 'cover', position: 'center', opacity: 1 } },
      dark: { tokens: { '--tk-bg': '#0e1424' }, background: { url: '/night.svg', size: 'cover', position: 'center', opacity: 1 } },
    }
    const f = folder({})
    await copyTheme(f, sided, 'dark', baseTokens(css, 'dark'), async (url) => ({ type: 'image/svg+xml', text: url }))
    const written = JSON.parse(f.files.get('my-day.json')!)
    expect(written.kind).toBe('system')
    expect(written.tokens).toEqual({}) // no starter colors: they would be the same on both sides
    expect([written.light.tokens.bg, written.dark.tokens.bg]).toEqual(['#fbf4e6', '#0e1424'])
    expect([written.light.background.image, written.dark.background.image]).toEqual(['my-day-light.svg', 'my-day-dark.svg'])
    expect(f.files.get('my-day-dark.svg')).toBe('/night.svg')
    expect(written.translucency).toBe(0.2)
  })

  test('the starter colors come from tokens.css', () => {
    expect(baseTokens(css, 'dark').bg).toBe('#15161a')
    expect(baseTokens(css, 'light').bg).toBe('#f6f5f2')
    expect(Object.keys(baseTokens(css, 'light'))).toEqual(Object.keys(baseTokens(css, 'dark')))
  })

  test('writes a file that loads as the same theme, without replacing an earlier copy', async () => {
    setActivePinia(createPinia())
    const f = folder({})
    const picture = async () => ({ type: 'image/svg+xml', text: '<svg/>' })
    expect(await copyTheme(f, theme, 'dark', baseTokens(css, 'dark'), picture)).toBe('my-dusk.json')
    expect(await copyTheme(f, theme, 'dark', baseTokens(css, 'dark'), picture)).toBe('my-dusk-2.json')
    const written = JSON.parse(f.files.get('my-dusk.json')!)
    expect(written.tokens.bg).toBe('#15131c') // the theme's own color over the base one
    expect(written.tokens.accent).toBe('#d97757')
    expect(written.background.image).toBe('my-dusk.svg')

    const plugins = usePlugins()
    await new UserThemes(f, (t) => plugins.registerTheme('themes', t.id, t, (p) => p), (m) => { throw new Error(m) }).load()
    expect(plugins.themes.map((t) => [t.name, t.translucency, t.blur])).toEqual([['My Dusk', 0.5, 18], ['My Dusk', 0.5, 18]])
  })
})
