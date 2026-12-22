// Ports of the tests in src-tauri/src/browser.rs, plus the page's behaviour with a fake Electron.
import { expect, test } from 'bun:test'
// @ts-expect-error plain CommonJS
import { allowed, keyCode, claims, devtoolsEvent, createBrowser, ALLOWED_DEVTOOLS } from '../src/browser.cjs'

test('web addresses are allowed', () => {
  for (const url of ['http://localhost:3000/a', 'https://example.com', 'about:blank', 'HTTPS://EXAMPLE.COM']) expect(allowed(url)).toBe(true)
})

test('everything else is refused', () => {
  for (const url of ['file:///C:/Windows/win.ini', 'data:text/html,hi', 'javascript:alert(1)', 'blob:https://example.com/1', 'mailto:a@b.c', 'ms-settings:privacy',
    'ipc://localhost/pty_spawn', 'tinkr-plugin://localhost/x', 'about:config', 'example.com', '']) expect(allowed(url)).toBe(false)
})

test('keyboard keys become the codes the page uses', () => {
  expect(keyCode('a')).toBe(0x41)
  expect(keyCode('P')).toBe(0x50)
  expect(keyCode('7')).toBe(0x37)
  expect(keyCode('F1')).toBe(0x70)
  expect(keyCode('F24')).toBe(0x87)
  expect(keyCode('F25')).toBeNull()
  expect(keyCode('Enter')).toBe(0x0d)
  expect(keyCode(' ')).toBe(0x20)
  expect(keyCode('ArrowDown')).toBe(0x28)
  expect(keyCode(':', 'Semicolon')).toBe(0xba) // a shifted `;`
  expect(keyCode('`', 'Backquote')).toBe(0xc0)
  expect(keyCode('Shift')).toBeNull()
})

test('a chord is claimed only when all of it matches', () => {
  const list = [{ key: 0x50, ctrl: true, shift: true, alt: false }]
  expect(claims(list, { key: 0x50, ctrl: true, shift: true, alt: false })).toBe(true)
  expect(claims(list, { key: 0x50, ctrl: true, shift: false, alt: false })).toBe(false)
  expect(claims([], { key: 0x50, ctrl: true, shift: true, alt: false })).toBe(false)
})

test('only the messages the page reads are passed on, and not long ones', () => {
  expect(devtoolsEvent('Runtime.consoleAPICalled', { type: 'log', args: [] })).toEqual({ type: 'devtools', method: 'Runtime.consoleAPICalled', params: '{"type":"log","args":[]}' })
  expect(devtoolsEvent('Page.frameNavigated', {})).toBeNull()
  expect(devtoolsEvent('Log.entryAdded', { text: 'x'.repeat(70_000) })).toBeNull()
})

test('the commands an agent may send are the same eleven', () => {
  expect(ALLOWED_DEVTOOLS).toHaveLength(11)
  expect(ALLOWED_DEVTOOLS).not.toContain('Page.navigate')
})

// A small stand-in for the parts of Electron the page uses: the window's contents, and the guest a <webview> becomes.
function fake(adopted = true) {
  const events: any[] = []
  const handlers: Record<string, Function> = {}
  const sent: [string, any][] = []
  let attached = false
  const wc: any = {
    on: (n: string, f: Function) => { handlers[n] = f }, isDestroyed: () => false, loadURL: async (u: string) => { wc.url = u }, getURL: () => wc.url ?? '',
    setWindowOpenHandler: (f: Function) => { wc.open = f }, close: () => {}, focus: () => {}, reload: () => {}, stop: () => {}, openDevTools: () => {},
    navigationHistory: { canGoBack: () => true, canGoForward: () => false, goBack: () => {}, goForward: () => {} },
    executeJavaScript: async () => ({ url: 'https://a', title: 't', text: 'hi', length: 2 }),
    capturePage: async () => ({ toPNG: () => Buffer.from([1, 2, 3]) }),
    debugger: { on: () => {}, isAttached: () => attached, attach: () => { attached = true }, detach: () => { attached = false }, sendCommand: async (m: string, p: any) => { sent.push([m, p]); return { ok: 1 } } },
  }
  const win: any = { webContents: { focus: () => { win.focused = true } } }
  const electron = {
    session: { fromPartition: () => ({ setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {}, on: () => {}, clearStorageData: async () => {}, clearCache: async () => {} }) },
  }
  const b = createBrowser({ electron, getWindow: () => win, emit: (e: any) => events.push(e) })
  // The window's page, which tells the browser when it has drawn a <webview>.
  const page: Record<string, Function> = {}
  b.watch({ on: (n: string, f: Function) => { page[n] = f } })
  const adopt = () => page['did-attach-webview']({}, wc)
  if (adopted) adopt()
  return { b, events, handlers, wc, sent, win, page, adopt }
}

test('opening refuses other addresses and loads web ones in the page', () => {
  const { b, wc } = fake()
  expect(() => b.open('file:///etc/passwd')).toThrow('Only web addresses can be opened.')
  b.open('https://example.com')
  expect(wc.url).toBe('https://example.com')
})

test('the page is locked down whatever the <webview> asks for', () => {
  const { page } = fake()
  const prefs: any = { preload: 'evil.js', preloadURL: 'file:///evil.js', nodeIntegration: true, sandbox: false, contextIsolation: false }
  const params: any = { src: 'https://example.com', partition: 'persist:other', allowpopups: 'true', webpreferences: 'nodeIntegration=yes', preload: 'evil.js' }
  let stopped = false
  page['will-attach-webview']({ preventDefault: () => { stopped = true } }, prefs, params)
  expect(stopped).toBe(false)
  expect(prefs.preload).toBeUndefined()
  expect(prefs.preloadURL).toBeUndefined()
  expect(prefs).toMatchObject({ nodeIntegration: false, sandbox: true, contextIsolation: true })
  expect(params.partition).toBe('persist:tinkr-browser')
  expect(params.allowpopups).toBe('false')
  expect(params.webpreferences).toBeUndefined()
  expect(params.preload).toBeUndefined()
  page['will-attach-webview']({ preventDefault: () => { stopped = true } }, {}, { src: 'file:///C:/Windows/win.ini' })
  expect(stopped).toBe(true)
})

test('navigation to a non-web address is stopped and reported', () => {
  const { b, handlers, events } = fake()
  b.open('https://example.com')
  let stopped = false
  handlers['will-navigate']({ preventDefault: () => { stopped = true } }, 'mailto:a@b.c')
  expect(stopped).toBe(true)
  expect(events).toContainEqual({ type: 'external', url: 'mailto:a@b.c', chat: '' })
})

test('popups with a size stay connected, other new windows load in the view', () => {
  const { b, wc } = fake()
  b.open('https://example.com')
  expect(wc.open({ url: 'https://login.example.com', features: 'width=500,height=600' })).toEqual({ action: 'allow' })
  expect(wc.open({ url: 'https://other.example.com', features: '' })).toEqual({ action: 'deny' })
  expect(wc.url).toBe('https://other.example.com')
  expect(wc.open({ url: 'ms-settings:x', features: '' })).toEqual({ action: 'deny' })
})

test('claimed shortcuts are told to Tinkr and kept from the page', () => {
  const { b, handlers, events } = fake()
  b.open('https://example.com')
  b.keys([{ key: 0x50, ctrl: true, shift: true, alt: false }])
  let stopped = false
  handlers['before-input-event']({ preventDefault: () => { stopped = true } }, { type: 'keyDown', key: 'P', code: 'KeyP', control: true, shift: true, alt: false })
  expect(stopped).toBe(true)
  expect(events).toContainEqual({ type: 'key', key: 0x50, ctrl: true, shift: true, alt: false, chat: '' })
  stopped = false
  handlers['before-input-event']({ preventDefault: () => { stopped = true } }, { type: 'keyDown', key: 'p', code: 'KeyP', control: false, shift: false, alt: false })
  expect(stopped).toBe(false)
})

test('devtools commands outside the list are refused and others are run', async () => {
  const { b, sent } = fake()
  b.open('https://example.com')
  await expect(b.devtools('Page.navigate', '{}')).rejects.toBe("That command isn't allowed.")
  expect(await b.devtools('Runtime.evaluate', '{"expression":"1"}')).toBe('{"ok":1}')
  expect(sent).toEqual([['Runtime.evaluate', { expression: '1' }]])
})

test('text, snapshot and console capture', async () => {
  const { b, sent, adopt } = fake(false)
  expect(() => b.navigate('https://x.example')).toThrow("The browser isn't open.")
  adopt()
  b.open('https://example.com')
  expect(JSON.parse(await b.text())).toEqual({ url: 'https://a', title: 't', text: 'hi', length: 2 })
  expect([...(await b.snapshot())]).toEqual([1, 2, 3])
  await b.consoleCapture(true)
  expect(sent.map((s: any) => s[0])).toEqual(['Page.captureScreenshot', 'Runtime.enable', 'Log.enable'])
})

test('unfocus works without a page, and closing leaves nothing open', () => {
  const { b, win, adopt } = fake(false)
  b.action('unfocus')
  expect(win.focused).toBe(true)
  expect(() => b.action('back')).toThrow("The browser isn't open.")
  adopt()
  b.open('https://example.com')
  b.close()
  expect(b.state().open).toBe(false)
})

test('a new page, after the panel was moved or reopened, keeps the console capture', async () => {
  const { b, sent, adopt } = fake()
  await b.consoleCapture(true)
  sent.length = 0
  adopt()
  await Promise.resolve()
  expect(sent.map((s: any) => s[0])).toEqual(['Runtime.enable', 'Log.enable'])
  expect(b.state().consoleOn).toBe(true)
})

test('each chat has its own page, never throttled once attached, and its events say whose they are', async () => {
  const { b, page, events } = fake(false)
  const prefs: any = {}
  page['will-attach-webview']({ preventDefault: () => {} }, prefs, { src: 'about:blank#chat%201' })
  expect(prefs.backgroundThrottling).toBeUndefined()
  const make = (name: string) => {
    const wc: any = {
      on: (n: string, f: Function) => { (wc.h ??= {})[n] = f }, isDestroyed: () => false, loadURL: async (u: string) => { wc.url = u }, getURL: () => wc.url ?? '',
      setWindowOpenHandler: () => {}, setBackgroundThrottling: (on: boolean) => { wc.throttled = on }, navigationHistory: { canGoBack: () => false, canGoForward: () => false },
      capturePage: async () => ({ toPNG: () => Buffer.from(name) }),
      debugger: { on: () => {}, isAttached: () => true, attach: () => {}, detach: () => {}, sendCommand: async () => ({}) },
    }
    return wc
  }
  const one = make('one')
  page['did-attach-webview']({}, one)
  page['will-attach-webview']({ preventDefault: () => {} }, {}, { src: 'about:blank#b' })
  const two = make('two')
  page['did-attach-webview']({}, two)
  b.open('https://a.example', 'chat 1')
  b.open('https://b.example', 'b')
  expect(one.throttled).toBe(false)
  expect(one.url).toBe('https://a.example')
  expect(two.url).toBe('https://b.example')
  expect((await b.snapshot('b')).toString()).toBe('two')
  two.h['page-title-updated']({}, 'Two')
  expect(events).toContainEqual({ type: 'title', title: 'Two', chat: 'b' })
  expect(() => b.open('https://c.example', 'nobody')).toThrow("The browser isn't open.")
  b.close('b')
  expect(b.state('b').open).toBe(false)
  expect(b.state('chat 1').open).toBe(true)
  b.close()
  expect(b.state('chat 1').open).toBe(false)
})

test('a screencast passes the page its frames as pictures and acknowledges each', async () => {
  const view = fake(false)
  let message: Function = () => {}
  view.wc.debugger.on = (_n: string, f: Function) => { message = f }
  view.adopt()
  await view.b.screencast(true)
  expect(view.sent[0]).toEqual(['Page.startScreencast', expect.objectContaining({ format: 'jpeg' })])
  message({}, 'Page.screencastFrame', { sessionId: 7, data: 'abc' })
  expect(view.events).toContainEqual({ type: 'frame', data: 'abc', chat: '' })
  expect(view.sent).toContainEqual(['Page.screencastFrameAck', { sessionId: 7 }])
  await view.b.screencast(false)
  expect(view.sent.at(-1)?.[0]).toBe('Page.stopScreencast')
})
