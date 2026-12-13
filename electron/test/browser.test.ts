// Ports of the tests in src-tauri/src/browser.rs, plus the view's behaviour with a fake Electron.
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

// A small stand-in for the parts of Electron the view uses.
function fake() {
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
  const child: any = { bounds: null, visible: true }
  class View { webContents = wc; setBounds(b: any) { child.bounds = b }; setVisible(v: boolean) { child.visible = v }; setBackgroundColor() {} }
  const win: any = { getBounds: () => ({}), contentView: { addChildView: () => {}, removeChildView: () => {} }, webContents: { focus: () => { win.focused = true } } }
  const electron = {
    WebContentsView: View, screen: { getDisplayMatching: () => ({ scaleFactor: 2 }) },
    session: { fromPartition: () => ({ setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {}, on: () => {}, clearStorageData: async () => {}, clearCache: async () => {} }) },
  }
  const b = createBrowser({ electron, getWindow: () => win, emit: (e: any) => events.push(e) })
  return { b, events, handlers, child, wc, sent, win }
}

test('opening refuses other addresses and places the view in device-independent pixels', () => {
  const { b, child } = fake()
  expect(() => b.open('file:///etc/passwd', { x: 0, y: 0, width: 10, height: 10 })).toThrow('Only web addresses can be opened.')
  b.open('https://example.com', { x: 200, y: 100, width: 800, height: 600 })
  expect(child.bounds).toEqual({ x: 100, y: 50, width: 400, height: 300 })
})

test('anything in the way hides the whole view', () => {
  const { b, child } = fake()
  b.open('https://example.com', { x: 0, y: 0, width: 800, height: 600 })
  b.place({ x: 0, y: 0, width: 800, height: 600 }, [{ x: 0, y: 0, width: 5, height: 5 }], true)
  expect(child.visible).toBe(false)
  b.place({ x: 0, y: 0, width: 800, height: 600 }, [], true)
  expect(child.visible).toBe(true)
})

test('navigation to a non-web address is stopped and reported', () => {
  const { b, handlers, events } = fake()
  b.open('https://example.com', { x: 0, y: 0, width: 10, height: 10 })
  let stopped = false
  handlers['will-navigate']({ preventDefault: () => { stopped = true } }, 'mailto:a@b.c')
  expect(stopped).toBe(true)
  expect(events).toContainEqual({ type: 'external', url: 'mailto:a@b.c' })
})

test('popups with a size stay connected, other new windows load in the view', () => {
  const { b, wc } = fake()
  b.open('https://example.com', { x: 0, y: 0, width: 10, height: 10 })
  expect(wc.open({ url: 'https://login.example.com', features: 'width=500,height=600' })).toEqual({ action: 'allow' })
  expect(wc.open({ url: 'https://other.example.com', features: '' })).toEqual({ action: 'deny' })
  expect(wc.url).toBe('https://other.example.com')
  expect(wc.open({ url: 'ms-settings:x', features: '' })).toEqual({ action: 'deny' })
})

test('claimed shortcuts are told to Tinkr and kept from the page', () => {
  const { b, handlers, events } = fake()
  b.open('https://example.com', { x: 0, y: 0, width: 10, height: 10 })
  b.keys([{ key: 0x50, ctrl: true, shift: true, alt: false }])
  let stopped = false
  handlers['before-input-event']({ preventDefault: () => { stopped = true } }, { type: 'keyDown', key: 'P', code: 'KeyP', control: true, shift: true, alt: false })
  expect(stopped).toBe(true)
  expect(events).toContainEqual({ type: 'key', key: 0x50, ctrl: true, shift: true, alt: false })
  stopped = false
  handlers['before-input-event']({ preventDefault: () => { stopped = true } }, { type: 'keyDown', key: 'p', code: 'KeyP', control: false, shift: false, alt: false })
  expect(stopped).toBe(false)
})

test('devtools commands outside the list are refused and others are run', async () => {
  const { b, sent } = fake()
  b.open('https://example.com', { x: 0, y: 0, width: 10, height: 10 })
  await expect(b.devtools('Page.navigate', '{}')).rejects.toBe("That command isn't allowed.")
  expect(await b.devtools('Runtime.evaluate', '{"expression":"1"}')).toBe('{"ok":1}')
  expect(sent).toEqual([['Runtime.evaluate', { expression: '1' }]])
})

test('text, snapshot and console capture', async () => {
  const { b, sent } = fake()
  expect(() => b.navigate('https://x.example')).toThrow("The browser isn't open.")
  b.open('https://example.com', { x: 0, y: 0, width: 10, height: 10 })
  expect(JSON.parse(await b.text())).toEqual({ url: 'https://a', title: 't', text: 'hi', length: 2 })
  expect([...(await b.snapshot())]).toEqual([1, 2, 3])
  await b.consoleCapture(true)
  expect(sent.map((s: any) => s[0])).toEqual(['Runtime.enable', 'Log.enable'])
})

test('unfocus works without a view, and closing leaves nothing open', () => {
  const { b, win } = fake()
  b.action('unfocus')
  expect(win.focused).toBe(true)
  expect(() => b.action('back')).toThrow("The browser isn't open.")
  b.open('https://example.com', { x: 0, y: 0, width: 10, height: 10 })
  b.close()
  expect(b.state().open).toBe(false)
})
