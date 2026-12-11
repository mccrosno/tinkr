// A theme's own icon: how a definition names it, how it's sized, and that only the
// newest theme's picture is ever shown.

import { describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { ThemeDefinition } from '../src/plugins/api'
import { usePlugins } from '../src/stores/plugins'
import { forScheme } from '../src/theme/apply'
import { fitIcon, iconFollower } from '../src/theme/icon'
import { UserThemes, copyTheme, type ThemeFolder } from '../src/theme/userThemes'

function register(def: ThemeDefinition) {
  setActivePinia(createPinia())
  const plugins = usePlugins()
  plugins.registerTheme('mario', 'mario.t', def, (path) => `tinkr-plugin://localhost/mario/1/${path}`)
  return plugins.themes[0]!
}

describe('a theme definition', () => {
  test('names a file in the plugin, or a URL', () => {
    expect(register({ id: 't', name: 'T', kind: 'dark', icon: 'coin.png' }).icon).toBe('tinkr-plugin://localhost/mario/1/coin.png')
    expect(register({ id: 't', name: 'T', kind: 'dark', icon: 'data:image/png;base64,AA==' }).icon).toBe('data:image/png;base64,AA==')
  })

  test('has no icon unless it says so, and ignores one that isn’t text', () => {
    expect(register({ id: 't', name: 'T', kind: 'dark' }).icon).toBeNull()
    expect(register({ id: 't', name: 'T', kind: 'dark', icon: 7 as unknown as string }).icon).toBeNull()
  })

  test('can give light and dark their own', () => {
    const theme = register({ id: 't', name: 'T', kind: 'system', icon: 'coin.png', dark: { icon: 'moon.png' }, light: {} })
    expect(forScheme(theme, false).icon).toEndWith('/moon.png')
    expect(forScheme(theme, true).icon).toEndWith('/coin.png')
  })
})

describe('sizing', () => {
  test('shows the whole picture, centered', () => {
    expect(fitIcon(200, 100, 32)).toEqual({ x: 0, y: 8, width: 32, height: 16 })
    expect(fitIcon(0, 0, 32)).toEqual({ x: 0, y: 0, width: 32, height: 32 })
  })

  test('enlarges pixel art by whole multiples only', () => {
    expect(fitIcon(16, 16, 40, true)).toEqual({ x: 4, y: 4, width: 32, height: 32 })
    expect(fitIcon(16, 16, 23, true)).toEqual({ x: 3, y: 3, width: 16, height: 16 })
  })

  test('shrinks pixel art that is bigger than the space', () => {
    expect(fitIcon(64, 64, 16, true)).toEqual({ x: 0, y: 0, width: 16, height: 16 })
  })
})

describe('following the theme', () => {
  function follower() {
    const waiting = new Map<string, { done(): void; fail(): void }>()
    const shown: (string | null)[] = []
    const reports: string[] = []
    const follow = iconFollower<string>(
      (url) => new Promise((resolve, reject) => waiting.set(url, { done: () => resolve(url), fail: () => reject(new Error('nope')) })),
      (url) => shown.push(url),
      (message) => reports.push(message),
    )
    return { follow, waiting, shown, reports }
  }

  test('shows the picture once it has loaded', async () => {
    const { follow, waiting, shown } = follower()
    const call = follow('a')
    expect(shown).toEqual([])
    waiting.get('a')!.done()
    await call
    expect(shown).toEqual(['a'])
  })

  test('a slow picture from the theme before is dropped', async () => {
    const { follow, waiting, shown } = follower()
    const slow = follow('a')
    await follow(null)
    waiting.get('a')!.done()
    await slow
    expect(shown).toEqual([null])
  })

  test('one that fails leaves the mark and says why', async () => {
    const { follow, waiting, shown, reports } = follower()
    const call = follow('a')
    waiting.get('a')!.fail()
    await call
    expect(shown).toEqual([null])
    expect(reports).toEqual(['theme icon: nope'])
  })
})

describe('theme files', () => {
  function folder(files: Record<string, string>) {
    const map = new Map(Object.entries(files))
    const themes: ThemeFolder = {
      dir: '/themes',
      list: async () => [...map.keys()],
      readText: async (name) => map.get(name)!,
      readBytes: async () => new Uint8Array([1, 2, 3]),
      writeText: async (name, text) => void map.set(name, text),
    }
    return { themes, map }
  }

  async function load(files: Record<string, string>) {
    const registered: ThemeDefinition[] = []
    const problems: string[] = []
    await new UserThemes(folder(files).themes, (t) => (registered.push(t), { dispose() {} }), (m) => problems.push(m)).load()
    return { registered, problems }
  }

  test('read the icons they name', async () => {
    const { registered } = await load({ 'a.json': JSON.stringify({ kind: 'system', icon: 'coin.png', dark: { icon: 'moon.gif' } }) })
    expect(registered[0]!.icon).toStartWith('data:image/png;base64,')
    expect(registered[0]!.dark!.icon).toStartWith('data:image/gif;base64,')
  })

  test('refuse an icon outside the folder', async () => {
    const { registered, problems } = await load({ 'a.json': JSON.stringify({ kind: 'dark', icon: '../coin.png' }) })
    expect(registered).toEqual([])
    expect(problems[0]).toContain('inside the themes folder')
  })

  test('a copied theme keeps its icon and how it is drawn', async () => {
    const { themes, map } = folder({})
    const theme = register({ id: 't', name: 'Coin', kind: 'dark', icon: 'coin.svg', iconPixelated: true })
    await copyTheme(themes, theme, 'dark', {}, async () => ({ type: 'image/svg+xml', text: '<svg/>' }))
    expect(JSON.parse(map.get('my-coin.json')!)).toMatchObject({ icon: 'my-coin-icon.svg', iconPixelated: true })
    expect(map.get('my-coin-icon.svg')).toBe('<svg/>')
  })
})
