// The calls to electron/src/browser.cjs, behind an interface so tests can use a fake. Each chat's page is a
// <webview> in a layer of its own (see below), laid over the panel's page area for the chat on screen;
// electron/src/browser.cjs adopts it when it attaches and does the rest through its webContents.

import { host, onHostEvent } from '../host'
import type { Chord } from './chords'

export type BrowserEvent = BrowserEventBody & { chat?: string }
type BrowserEventBody =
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
  | { type: 'frame'; data: string }

export type BrowserAction = 'back' | 'forward' | 'reload' | 'stop' | 'focus' | 'unfocus' | 'devtools' | 'clear'

export interface BrowserHost {
  supported(): Promise<boolean>
  /** Makes the chat's page if it has none, and loads `url` in it. The page is drawn in a layer of its own, so it needs no panel. */
  open(url: string, chat: string): Promise<void>
  /** Lets go of the chat's page, or of every page without a chat. */
  close(chat?: string): Promise<void>
  /** Where the chat's page is drawn: over `area` (the panel's page area), or out of sight when it is null. */
  place(chat: string, area: Element | null): void
  navigate(url: string, chat: string): Promise<void>
  action(action: BrowserAction, chat: string): Promise<void>
  keys(chords: Chord[]): Promise<void>
  consoleCapture(enabled: boolean, chat: string): Promise<void>
  /** The chat's page pushes its frames as JPEG `frame` events (base64) while this is on. */
  screencast(on: boolean, chat: string): Promise<void>
  /** The page's address, title and text, as JSON. */
  text(chat: string): Promise<string>
  /** A PNG of the page. It works whether or not the panel shows it. */
  snapshot(chat: string): Promise<ArrayBuffer>
  /** One of the DevTools commands electron/src/browser.cjs allows. */
  devtools(method: string, params: object, chat: string): Promise<unknown>
  listen(listener: (event: BrowserEvent) => void): Promise<void>
}

/** The cookie store's name; electron/src/browser.cjs makes the guest use it whatever is asked. */
const PARTITION = 'persist:tinkr-browser'

// Every chat's page is a <webview> in one layer that is never moved: Electron reloads a <webview> that is taken out of
// the page and put back, so a page can't travel between the panel and somewhere to wait. The layer covers the window
// without taking clicks. The chat shown in the panel has its page laid over the panel's page area (kept in step with it
// every frame); every other page sits invisible at a size of its own, still drawn and not throttled.
// Out of sight means see-through and not clickable, but still inside the window: a page placed outside it never gets a surface, so it couldn't be pictured.
const OFF_SCREEN = 'left:0;top:0;width:1024px;height:768px;opacity:0;pointer-events:none'
const pages = new Map<string, HTMLElement>()
let layer: HTMLElement | null = null
let tracked: { chat: string; area: Element } | null = null
let frame = 0

function layerElement() {
  if (layer?.isConnected) return layer
  layer = document.createElement('div')
  layer.setAttribute('data-tk-part', 'browser.layer')
  // Above the docked panels, below floating ones, the viewer and every menu. That only works inside the
  // main area's own stacking context (App.vue `.main`, where floats are 11 and the viewer 1002): on the
  // body, this layer was above all of them and the page painted over the full-screen viewer.
  layer.style.cssText = 'position:fixed;inset:0;z-index:5;pointer-events:none'
  ;(document.querySelector('main.main') ?? document.body).append(layer)
  return layer
}

function styleFor(chat: string) {
  const area = tracked?.chat === chat && tracked.area.isConnected ? tracked.area : null
  const r = area?.getBoundingClientRect()
  return r && r.width > 0 && r.height > 0 ? `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;pointer-events:auto` : OFF_SCREEN
}

function settle() {
  for (const [chat, el] of pages) {
    const place = styleFor(chat)
    if (el.dataset.place !== place) {
      el.dataset.place = place
      // Over the panel's message, white until a page paints (the window behind is see-through).
      el.style.cssText = `position:absolute;border:0;background:#fff;display:flex;${place}`
    }
  }
  frame = tracked ? requestAnimationFrame(settle) : 0
}

/** A <webview> in the layer, once its page is there to be told what to load. */
function drawPage(chat: string) {
  const el = document.createElement('webview')
  el.setAttribute('partition', PARTITION)
  // The part after the # says whose page it is; electron/src/browser.cjs reads it when the page attaches.
  el.setAttribute('src', `about:blank#${encodeURIComponent(chat)}`)
  el.setAttribute('data-tk-part', 'browser.page')
  layerElement().append(el)
  pages.set(chat, el)
  settle()
  return new Promise<void>((done, fail) => {
    const timer = setTimeout(() => fail(new Error("The page didn't start.")), 10_000)
    el.addEventListener('dom-ready', () => { clearTimeout(timer); done() }, { once: true })
  })
}

function removePage(chat: string) {
  pages.get(chat)?.remove()
  pages.delete(chat)
}

export const nativeBrowser: BrowserHost = {
  supported: () => host.browser.supported(),
  async open(url, chat) {
    if (!pages.has(chat)) await drawPage(chat).catch((e) => { removePage(chat); throw e })
    await host.browser.open({ url, chat })
  },
  async close(chat) {
    for (const id of chat === undefined ? [...pages.keys()] : [chat]) removePage(id)
    await host.browser.close(chat === undefined ? undefined : { chat })
  },
  place(chat, area) {
    if (area) tracked = { chat, area }
    else if (tracked?.chat === chat) tracked = null
    if (tracked && !frame) frame = requestAnimationFrame(settle)
    else if (!tracked) settle()
  },
  navigate: (url, chat) => host.browser.navigate({ url, chat }),
  action: (action, chat) => host.browser.action({ action, chat }),
  keys: (chords) => host.browser.keys({ chords }),
  consoleCapture: (enabled, chat) => host.browser.consoleCapture({ enabled, chat }),
  screencast: (on, chat) => host.browser.screencast({ on, chat }),
  text: (chat) => host.browser.text({ chat }),
  snapshot: async (chat) => {
    const png = await host.browser.snapshot({ chat })
    return png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer
  },
  devtools: (method, params, chat) => host.browser.devtools({ method, params, chat }),
  async listen(listener) {
    onHostEvent('browser.event', listener)
  },
}
