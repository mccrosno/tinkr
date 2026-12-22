// The Browser panel's logic: addresses, shortcuts, console events and the store, with a
// fake in place of the <webview> and electron/src/browser.cjs.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { addressToUrl, isLocalUrl, originOf, rememberedUrl, webUrl } from '../src/browser/address'
import { chordOf, keyEventOf } from '../src/browser/chords'
import { CONSOLE_LIMIT, consoleEntry, withEntry } from '../src/browser/console'
import type { BrowserHost } from '../src/browser/native'
import { keybindingOf } from '../src/app/keys'
import { setBrowserHost, useBrowser } from '../src/stores/browser'
import { useLayout } from '../src/stores/layout'
import { useSettings } from '../src/stores/settings'

describe('addresses', () => {
  const go = (text: string) => addressToUrl(text, 'duckduckgo')

  test('web addresses and host names', () => {
    expect(go('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(go('  example.com/docs ')).toBe('https://example.com/docs')
    expect(go('localhost:3000')).toBe('http://localhost:3000/')
    expect(go('127.0.0.1:5000/x')).toBe('http://127.0.0.1:5000/x')
    expect(go('[::1]:8080')).toBe('http://[::1]:8080/')
    expect(go('nas:5000')).toBe('https://nas:5000/')
    expect(go('192.168.1.5')).toBe('https://192.168.1.5/')
  })

  test('other words are searched for', () => {
    expect(go('how to center a div')).toBe('https://duckduckgo.com/?q=how%20to%20center%20a%20div')
    expect(go('vue')).toBe('https://duckduckgo.com/?q=vue')
    expect(addressToUrl('c# records', 'bing')).toBe('https://www.bing.com/search?q=c%23%20records')
  })

  test('other kinds of address go nowhere', () => {
    for (const text of ['', '  ', 'file:///C:/x', 'javascript:alert(1)', 'data:text/html,hi', 'mailto:a@b.c'])
      expect(go(text)).toBeNull()
  })

  test('which are web addresses and which are local', () => {
    expect(webUrl('file:///x')).toBeNull()
    for (const url of ['http://localhost:3000', 'http://app.localhost/', 'http://127.0.0.1', 'http://[::1]/'])
      expect(isLocalUrl(url)).toBe(true)
    for (const url of ['https://example.com', 'http://localhost.evil.com', 'http://127.0.0.1.evil.com', 'http://192.168.1.2', ''])
      expect(isLocalUrl(url)).toBe(false)
    expect(originOf('https://a.com:8443/b')).toBe('https://a.com:8443')
    expect(originOf('about:blank')).toBe('')
  })

  test('what is remembered has no query or fragment', () => {
    expect(rememberedUrl('https://a.com/cb?code=secret#token')).toBe('https://a.com/cb')
    expect(rememberedUrl('about:blank')).toBe('')
  })
})

describe('shortcuts taken from the page', () => {
  test('go to key codes and back to the same binding', () => {
    for (const binding of ['ctrl+shift+p', 'ctrl+n', 'ctrl+alt+1', 'ctrl+`', 'ctrl+,', 'f5', 'ctrl+pageup']) {
      const chord = chordOf(binding)!
      expect(keybindingOf(keyEventOf(chord)!)).toBe(binding)
    }
    expect(chordOf('ctrl+nonsense')).toBeNull()
  })
})

describe('the console', () => {
  const event = (method: string, params: object) => consoleEntry(method, JSON.stringify(params))

  test('reads console calls, errors and failed requests', () => {
    const call = { type: 'error', args: [{ type: 'string', value: 'no' }, { type: 'number', value: 2 }], stackTrace: { callFrames: [{ url: 'http://a/x.js', lineNumber: 4 }] } }
    expect(event('Runtime.consoleAPICalled', call)).toEqual({ level: 'error', text: 'no 2', where: 'http://a/x.js:5' })
    expect(event('Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught', exception: { description: 'TypeError: x' } } })?.text).toBe('TypeError: x')
    expect(event('Log.entryAdded', { entry: { level: 'warning', text: '404', url: 'http://a/b' } })).toEqual({ level: 'warning', text: '404', where: 'http://a/b' })
  })

  test('is limited, and shrugs off what it cannot read', () => {
    expect(consoleEntry('Log.entryAdded', 'not json')).toBeNull()
    expect(event('Other.event', {})).toBeNull()
    expect(event('Log.entryAdded', { entry: { text: 'x'.repeat(9000) } })!.text.length).toBe(2000)
    let list = [] as ReturnType<typeof withEntry>
    for (let i = 0; i < CONSOLE_LIMIT + 5; i++) list = withEntry(list, { level: 'info', text: String(i), where: '' })
    expect(list.length).toBe(CONSOLE_LIMIT)
    expect(list[0].text).toBe('5')
  })
})

describe('the store', () => {
  let calls: string[]
  const fake: BrowserHost = {
    supported: async () => true,
    open: async (url) => {
      await new Promise((r) => setTimeout(r, 5))
      calls.push(`open ${url}`)
    },
    close: async () => void calls.push('close'),
    place: () => {},
    navigate: async (url) => void calls.push(`navigate ${url}`),
    action: async (action) => void calls.push(action),
    keys: async () => {},
    consoleCapture: async (on) => void calls.push(`capture ${on}`),
    screencast: async () => {},
    text: async () => '{}',
    snapshot: async () => new ArrayBuffer(0),
    devtools: async () => ({}),
    listen: async () => {},
  }

  beforeEach(() => {
    calls = []
    setActivePinia(createPinia())
    setBrowserHost(fake)
    Object.assign(globalThis, { window: globalThis.window ?? { devicePixelRatio: 1 } })
    useBrowser().attach({} as Element) // the panel has been drawn
  })

  test('opens a page with no panel drawn, as a chat in the background does', async () => {
    setActivePinia(createPinia())
    const browser = useBrowser()
    await browser.load('https://a.com')
    expect(calls.filter((c) => !c.startsWith('capture'))).toEqual(['open https://a.com/'])
  })

  test('opens once, then navigates', async () => {
    const browser = useBrowser()
    await Promise.all([browser.load('https://a.com'), browser.load('https://b.com')])
    expect(calls.filter((c) => !c.startsWith('capture'))).toEqual(['open https://a.com/', 'navigate https://b.com/'])
  })

  test('a close sent during an open waits for it, so no page is left behind', async () => {
    const browser = useBrowser()
    await Promise.all([browser.load('https://a.com'), browser.close()])
    expect(calls.filter((c) => !c.startsWith('capture'))).toEqual(['open https://a.com/', 'close'])
    expect(browser.open).toBe(false)
  })

  test('the last page is not brought back over one just asked for', async () => {
    const browser = useBrowser()
    browser.supported = true
    useSettings().setAppValue('browser.lastUrl', 'https://old.com/')
    const asked = browser.load('https://new.com')
    browser.restore() // the panel appearing for it
    await asked
    expect(calls.filter((c) => !c.startsWith('capture'))).toEqual(['open https://new.com/'])
    // After a close, the panel coming back does restore.
    await browser.close()
    useSettings().setAppValue('browser.lastUrl', 'https://old.com/')
    browser.restore()
    await browser.close()
    expect(calls).toContain('open https://old.com/')
  })

  test('refuses what is not a web address', async () => {
    await expect(useBrowser().load('file:///C:/x')).rejects.toThrow('web addresses')
    expect(calls).toEqual([])
  })

  test('captures the console on local pages only, unless asked', async () => {
    const browser = useBrowser()
    await browser.load('http://localhost:3000')
    await Promise.resolve()
    expect(calls).toContain('capture true')
    browser.onEvent({ type: 'url', url: 'https://example.com/' })
    await Promise.resolve()
    expect(calls.at(-1)).toBe('capture false')
    browser.captureAnyway = true
    await Promise.resolve()
    expect(calls.at(-1)).toBe('capture true')
  })

  test('a new page clears the console', () => {
    const browser = useBrowser()
    browser.onEvent({ type: 'devtools', method: 'Log.entryAdded', params: '{"entry":{"level":"error","text":"x"}}' })
    expect(browser.errorCount).toBe(1)
    browser.onEvent({ type: 'loading', loading: true })
    expect(browser.errorCount).toBe(0)
  })

  test('each chat has its own page, and what a page reports goes to its own chat', async () => {
    const layout = useLayout()
    layout.setChat({ key: 'one', sessionId: null })
    const browser = useBrowser()
    await browser.load('https://one.example')
    const other = browser.pageFor({ key: 'two', sessionId: null })
    await other.load('https://two.example')
    expect(calls.filter((c) => c.startsWith('open'))).toEqual(['open https://one.example/', 'open https://two.example/'])
    // The panel's members are the page of the chat on screen.
    expect(browser.url).toBe('https://one.example/')
    expect(other.url.value).toBe('https://two.example/')
    browser.onEvent({ type: 'title', title: 'Two', chat: 'two' })
    browser.onEvent({ type: 'title', title: 'One', chat: 'one' })
    expect(other.title.value).toBe('Two')
    expect(browser.title).toBe('One')
    // Another chat on screen shows its own page; the first keeps its own.
    layout.setChat({ key: 'two', sessionId: null })
    expect(browser.url).toBe('https://two.example/')
    // A chat that got its saved id is still the same chat.
    layout.setChat({ key: 'two', sessionId: 's2' })
    expect(browser.pageFor({ key: '', sessionId: 's2' })).toBe(other)
  })
})
