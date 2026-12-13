// A theme's CSS loads only its own files and the hosts it lists in "remote" (decision D2,
// docs/design/skins-3.1.0.md), however a URL is written.
import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { usePlugins } from '../src/stores/plugins'
import { cssRemoteProblem, cssUrls, readRemote, remoteProblem } from '../src/theme/remote'
import type { ThemeDefinition } from '../src/plugins/api'

const inFolder = (path: string) => `tinkr-plugin://localhost/aurora/3/${path.slice(2)}`
const listed = readRemote(['fonts.gstatic.com', '*.cdn.test', 'https://images.test:8443']).hosts
const none = readRemote(undefined).hosts

describe('finding URLs in CSS', () => {
  test('url(), quoted or not, @import, src() and image-set()', () => {
    const css = `@import "https://a.test/x.css"; @import url(https://b.test/y.css);
      a { background: url( './p.png' ), url(q.png); cursor: url("https://c.test/c.cur"), auto }
      @font-face { src: url(./f.woff2) format("woff2"), src("https://d.test/f.woff") }
      b { background-image: image-set("https://e.test/1x.png" 1x, url(https://f.test/2x.png) 2x) }`
    expect(cssUrls(css)).toEqual(['https://a.test/x.css', 'https://b.test/y.css', './p.png', 'q.png', 'https://c.test/c.cur', './f.woff2', 'https://d.test/f.woff', 'https://e.test/1x.png', 'https://f.test/2x.png'])
  })
  test('escapes are undone, as the browser does', () => {
    expect(cssUrls('a { background: u\\72l(https://x.test/a) }')).toEqual(['https://x.test/a'])
    expect(cssUrls('a { background: \\75 rl(https://x.test/a) }')).toEqual(['https://x.test/a'])
    expect(cssUrls('a { background: url(https\\3a //x.test/a) }')).toEqual(['https://x.test/a'])
    expect(cssUrls('a { background: url("ht\\74ps://x.test/a") }')).toEqual(['https://x.test/a'])
    expect(cssUrls('@\\69mport "https://x.test/a.css";')).toEqual(['https://x.test/a.css'])
  })
  test('comments and strings that only look like URLs load nothing', () => {
    expect(cssUrls('/* url(https://x.test/a) */ a { content: "url(https://x.test/b)" } [title^="url(https://x.test/c)"] {}')).toEqual([])
    // A comment opened inside a string doesn't hide what follows.
    expect(cssUrls('a { content: "/*" } b { background: url(https://x.test/d) } c { content: "*/" }')).toEqual(['https://x.test/d'])
    expect(cssUrls('@namespace svg url(http://www.w3.org/2000/svg); a {}')).toEqual([])
  })
})

describe('which hosts may be loaded', () => {
  test('its own files, fragments, inline data and Tinkr\'s own files need no list', () => {
    for (const url of ['./a.png', '#filter', 'data:image/png;base64,AA', 'a.png', '/assets/a.png', '']) expect(remoteProblem(url, none)).toBeNull()
  })
  test('listed hosts, their subdomains with "*.", and hosts with a port', () => {
    expect(remoteProblem('https://fonts.gstatic.com/s/a.woff2', listed)).toBeNull()
    expect(remoteProblem('https://cdn.test/a', listed)).toBeNull()
    expect(remoteProblem('https://img.cdn.test/a', listed)).toBeNull()
    expect(remoteProblem('https://images.test:8443/a', listed)).toBeNull()
  })
  test('other hosts are refused in every spelling', () => {
    for (const url of [
      'https://x.test/?a',
      'HTTPS://X.TEST/a',
      '//x.test/a',
      'https:\\\\x.test\\a',
      'http://x.test/a',
      'https://fonts.gstatic.com.x.test/a',
      'https://x.test@fonts.gstatic.com.evil.test/a',
      'https://xcdn.test/a',
      'https://images.test/a',
      ' https://x.test/a ',
    ]) {
      expect(remoteProblem(url, listed)).not.toBeNull()
    }
    // Other schemes load nothing a theme should need.
    for (const url of ['ftp://x.test/a', 'file:///etc/passwd', 'blob:https://x.test/1', 'tinkr-plugin://localhost/other/a.png']) expect(remoteProblem(url, listed)).not.toBeNull()
  })
  test('the leak D2 closes: an attribute selector sending a path to a server', () => {
    const css = '[title^="/home/a"] { background: url(https://x.test/?a) }'
    expect(cssRemoteProblem(css, none)).toContain('add "x.test" to the theme\'s "remote" list')
  })
  test('a "remote" list that isn\'t hosts is reported', () => {
    expect(readRemote('fonts.gstatic.com').problems).toHaveLength(1)
    expect(readRemote(['https://ok.test', 'not a host', 42]).problems).toHaveLength(2)
    expect(readRemote(['https://ok.test/path', 'OK.test']).list).toEqual(['ok.test'])
  })
})

describe('themes that load from the web', () => {
  beforeEach(() => setActivePinia(createPinia()))
  const register = (def: Omit<ThemeDefinition, 'id' | 'name' | 'kind'>) => usePlugins().registerTheme('aurora', 'aurora.t', { id: 't', name: 'T', kind: 'dark', ...def }, inFolder)

  test('CSS on an unlisted host stops the theme, naming the host', () => {
    expect(() => register({ css: '@import url("https://fonts.googleapis.com/css2?family=Inter");' })).toThrow('add "fonts.googleapis.com"')
    expect(usePlugins().themes.some((t) => t.id === 'aurora.t')).toBe(false)
  })
  test('listing the host lets it load, and the theme carries the list for Appearance', () => {
    register({ remote: ['fonts.googleapis.com'], css: '@import url("https://fonts.googleapis.com/css2?family=Inter"); a { background: url("./a.png") }' })
    const theme = usePlugins().themes.find((t) => t.id === 'aurora.t')!
    expect(theme.remote).toEqual(['fonts.googleapis.com'])
    expect(theme.css).toContain(inFolder('./a.png'))
  })
  test('tokens are CSS too', () => {
    expect(() => register({ tokens: { 'bg-image': 'url(https://x.test/a.png)' } })).toThrow('tokens bg-image')
    expect(() => register({ light: { tokens: { x: 'url(//x.test/a)' } }, kind: 'system' } as never)).toThrow('light tokens x')
  })
  test('a background or icon is one picture and may be any URL', () => {
    register({ background: { image: 'https://example.com/a.png' }, icon: 'https://example.com/i.png' })
    expect(usePlugins().themes.find((t) => t.id === 'aurora.t')!.background?.url).toBe('https://example.com/a.png')
  })
  test('a bad "remote" list stops the theme', () => {
    expect(() => register({ remote: ['not a host'] })).toThrow('isn\'t a host')
  })
})
