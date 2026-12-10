// What themes gained in 2.5.0: light and dark sides, "text-scale" and "motion", "./" urls
// in a theme's CSS, and the theme's variables on a shown page.

import { beforeEach, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { pageDocument } from '../src/app/pageView'
import { usePlugins } from '../src/stores/plugins'
import { forScheme, themeVars, type ResolvedTheme } from '../src/theme/apply'
import { themeCssUrls } from '../src/theme/cssUrls'
import { UserThemes, type ThemeFolder } from '../src/theme/userThemes'
import type { ThemeDefinition } from '../src/plugins/api'

const inFolder = (path: string) => `tinkr-plugin://localhost/aurora/3/${path.slice(2)}`

function register(def: ThemeDefinition) {
  setActivePinia(createPinia())
  const plugins = usePlugins()
  plugins.registerTheme('aurora', 'aurora.t', def, inFolder)
  return plugins.themes[0]!
}

const vars = (theme: ResolvedTheme) => themeVars(theme, () => '#000', false).vars

describe('a "system" theme with two sides', () => {
  const def: ThemeDefinition = {
    id: 't',
    name: 'T',
    kind: 'system',
    tokens: { accent: 'red', bg: '#111111' },
    background: { image: './night.png', opacity: 0.5 },
    light: { tokens: { '--tk-bg': '#eeeeee' }, background: { image: './day.png' } },
    dark: { tokens: { accent: 'blue' } },
  }

  test('lays the side the computer is on over the rest', () => {
    const theme = register(def)
    const light = forScheme(theme, true)
    expect(vars(light)['--tk-bg']).toBe('#eeeeee')
    expect(vars(light)['--tk-accent']).toBe('red')
    expect(light.background).toMatchObject({ url: inFolder('./day.png'), opacity: 0.5 })
    // The window around the cards is shaded as a light theme's is.
    expect(vars(light)['--tk-window']).toContain('93%')

    const dark = forScheme(theme, false)
    expect(vars(dark)['--tk-bg']).toBe('#111111')
    expect(vars(dark)['--tk-accent']).toBe('blue')
    expect(dark.background?.url).toBe(inFolder('./night.png'))
    expect(vars(dark)['--tk-window']).toContain('65%')
  })

  test('is only for "system" themes', () => {
    const theme = register({ ...def, kind: 'dark' })
    expect(theme.light).toBeUndefined()
    expect(forScheme(theme, true)).toBe(theme)
  })

  test("a theme file's pictures for each side are read in", async () => {
    const files: Record<string, string> = {
      'two.json': JSON.stringify({ kind: 'system', light: { background: { image: 'day.png' } }, dark: { tokens: { accent: 'blue' } } }),
    }
    const folder: ThemeFolder = {
      dir: '/themes',
      list: async () => Object.keys(files),
      readText: async (name) => files[name]!,
      readBytes: async () => new Uint8Array([1, 2, 3]),
      writeText: async () => {},
    }
    const registered: ThemeDefinition[] = []
    await new UserThemes(folder, (t) => (registered.push(t), { dispose() {} }), () => {}).load()
    expect(registered[0]!.light?.background?.image).toStartWith('data:image/png;base64,')
    expect(registered[0]!.dark).toEqual({ tokens: { accent: 'blue' } })
  })
})

describe('number tokens', () => {
  const with_ = (tokens: Record<string, string>) => vars(register({ id: 't', name: 'T', kind: 'dark', tokens }))

  test('are kept in range', () => {
    expect(with_({ 'text-scale': '3', motion: '9' })).toMatchObject({ '--tk-text-scale': '1.3', '--tk-motion': '2' })
    expect(with_({ 'text-scale': '0.1', motion: '0' })).toMatchObject({ '--tk-text-scale': '0.85', '--tk-motion': '0' })
    expect(with_({ 'text-scale': ' 1.15 ', motion: '.5' })).toMatchObject({ '--tk-text-scale': '1.15', '--tk-motion': '0.5' })
  })

  test('are left out unless they are numbers', () => {
    const set = with_({ 'text-scale': '14px', motion: '-1' })
    expect(set['--tk-text-scale']).toBeUndefined()
    expect(set['--tk-motion']).toBeUndefined()
  })
})

describe('"./" in theme CSS', () => {
  beforeEach(() => setActivePinia(createPinia()))

  test('is the file in the plugin folder, however it is quoted', () => {
    const css = `@font-face { src: url("./fonts/a b.woff2") }  a { background: url('./p.png'), URL( ./q.svg#icon ) }`
    const out = themeCssUrls(css, inFolder)
    expect(out).toContain(`url("${inFolder('./fonts/a b.woff2')}")`)
    expect(out).toContain(`url("${inFolder('./p.png')}")`)
    expect(out).toContain(`url("${inFolder('./q.svg')}#icon")`)
  })

  test('leaves other urls alone, and a built-in theme as it is', () => {
    const css = `a { background: url(data:image/png;base64,AA), url("https://x.test/./a"), url(../up.png) }`
    expect(themeCssUrls(css, inFolder)).toBe(css)
    expect(themeCssUrls('a { background: url("./a.png") }', (p) => p)).toBe('a { background: url("./a.png") }')
  })

  test('refuses ".."', () => {
    for (const css of ['url("./../x")', 'url(./a/../../x)', "url('./a\\..\\x')"]) {
      expect(() => themeCssUrls(css, inFolder)).toThrow('isn\'t allowed')
    }
  })

  test('is done for every theme registered', () => {
    expect(register({ id: 't', name: 'T', kind: 'dark', css: 'a{background:url("./a.png")}' }).css).toContain('tinkr-plugin://')
  })
})

describe('a shown page', () => {
  test("has the theme's variables, and nothing that could end the style", () => {
    const doc = pageDocument('<p>mine</p>', { thumb: '#000', hover: '#000', tokens: { '--tk-accent': 'red</style><script>', 'not-a-token': 'x' } })
    expect(doc).toContain(':root{--tk-accent:red/stylescript}')
    expect(doc).not.toContain('not-a-token')
  })
})

/** Every stylesheet and component of Tinkr's, as [path, line]. */
function styleLines(dir: string): [string, string][] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e): [string, string][] => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return styleLines(path)
    return /\.(vue|css)$/.test(e.name) ? readFileSync(path, 'utf8').split('\n').map((line) => [path, line]) : []
  })
}

// So new styles keep following the theme.
describe("Tinkr's own styles", () => {
  const lines = styleLines(join(import.meta.dir, '..', 'src'))
  const found = (test: RegExp, except: RegExp) => lines.filter(([, l]) => test.test(l) && !except.test(l)).map(([p, l]) => `${p}: ${l.trim()}`)

  // Drawings in cards are laid out from the width of their letters, so their text keeps its size.
  test('scale their text with --tk-text-scale', () => {
    expect(found(/\bfont(-size)?\s*:[^;]*?\d(px)[\s;/}]/, /text-scale|node text|svg text|jump text|map-label|timeline-item text|authoring/)).toEqual([])
  })

  test('time their movement with --tk-motion', () => {
    // The countdown bar of an alert and the message box's caret keep their own times.
    expect(found(/\b(transition|animation):\s[^;]*(?<![\w.])\d*\.?\d+s\b/, /var\(--tk-motion|transition-delay|AlertBox|ComposerInput/)).toEqual([])
  })
})
