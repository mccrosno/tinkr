// The calls to electron/src/browser.cjs, behind an interface so tests can use a fake. The page itself is a
// <webview> drawn inside the panel's page area, so Tinkr's menus, dialogs and toasts stack above it like anything
// else; electron/src/browser.cjs adopts it when it attaches and does the rest through its webContents.

import { host, onHostEvent } from '../host'
import type { Chord } from './chords'

export type BrowserEvent =
  | { type: 'url'; url: string }
  | { type: 'title'; title: string }
  | { type: 'loading'; loading: boolean }
  | { type: 'history'; canBack: boolean; canForward: boolean }
  | { type: 'focus'; focused: boolean }
  | ({ type: 'key' } & Chord)
  | { type: 'download'; url: string }
  | { type: 'external'; url: string }
  | { type: 'devtools'; method: string; params: string }
  | { type: 'crashed' }

export type BrowserAction = 'back' | 'forward' | 'reload' | 'stop' | 'focus' | 'unfocus' | 'devtools' | 'clear'

export interface BrowserHost {
  supported(): Promise<boolean>
  /** Draws the page inside `area` (the panel's page area) and loads `url` in it. */
  open(url: string, area: Element): Promise<void>
  close(): Promise<void>
  navigate(url: string): Promise<void>
  action(action: BrowserAction): Promise<void>
  keys(chords: Chord[]): Promise<void>
  consoleCapture(enabled: boolean): Promise<void>
  /** The page's address, title and text, as JSON. */
  text(): Promise<string>
  /** A PNG of the page. The panel has to be showing. */
  snapshot(): Promise<ArrayBuffer>
  /** One of the DevTools commands browser.rs allows. Windows only. */
  devtools(method: string, params: object): Promise<unknown>
  listen(listener: (event: BrowserEvent) => void): Promise<void>
}

/** The cookie store's name; electron/src/browser.cjs makes the guest use it whatever is asked. */
const PARTITION = 'persist:tinkr-browser'
let page: HTMLElement | null = null

/** Takes the <webview> out of the panel. */
function removePage() {
  page?.remove()
  page = null
}

/** A <webview> in `area`, once its page is there to be told what to load. */
function drawPage(area: Element) {
  const el = document.createElement('webview')
  el.setAttribute('partition', PARTITION)
  el.setAttribute('src', 'about:blank')
  el.setAttribute('data-tk-part', 'browser.page')
  // Over the panel's message, white until a page paints (the window behind is see-through).
  el.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:#fff;display:flex'
  area.append(el)
  page = el
  return new Promise<void>((done, fail) => {
    const timer = setTimeout(() => fail(new Error("The page didn't start.")), 10_000)
    el.addEventListener('dom-ready', () => { clearTimeout(timer); done() }, { once: true })
  })
}

export const nativeBrowser: BrowserHost = {
  supported: () => host.browser.supported(),
  async open(url, area) {
    if (!page || page.parentElement !== area) {
      removePage()
      await drawPage(area).catch((e) => { removePage(); throw e })
    }
    await host.browser.open({ url })
  },
  async close() {
    removePage()
    await host.browser.close()
  },
  navigate: (url) => host.browser.navigate({ url }),
  action: (action) => host.browser.action({ action }),
  keys: (chords) => host.browser.keys({ chords }),
  consoleCapture: (enabled) => host.browser.consoleCapture({ enabled }),
  text: () => host.browser.text(),
  snapshot: async () => {
    const png = await host.browser.snapshot()
    return png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer
  },
  devtools: (method, params) => host.browser.devtools({ method, params }),
  async listen(listener) {
    onHostEvent('browser.event', listener)
  },
}
