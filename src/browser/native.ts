// The calls to electron/src/browser.cjs, behind an interface so tests can use a fake.

import { host, onHostEvent } from '../host'
import type { Chord } from './chords'
import type { Box, Placement } from './placement'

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
  open(url: string, bounds: Box): Promise<void>
  close(): Promise<void>
  navigate(url: string): Promise<void>
  place(placement: Placement): Promise<void>
  action(action: BrowserAction): Promise<void>
  keys(chords: Chord[]): Promise<void>
  consoleCapture(enabled: boolean): Promise<void>
  /** The page's address, title and text, as JSON. */
  text(): Promise<string>
  /** A PNG of the page. The view has to be showing. */
  snapshot(): Promise<ArrayBuffer>
  /** One of the DevTools commands browser.rs allows. Windows only. */
  devtools(method: string, params: object): Promise<unknown>
  listen(listener: (event: BrowserEvent) => void): Promise<void>
}

export const nativeBrowser: BrowserHost = {
  supported: () => host.browser.supported(),
  open: (url, bounds) => host.browser.open({ url, bounds }),
  close: () => host.browser.close(),
  navigate: (url) => host.browser.navigate({ url }),
  place: ({ bounds, holes, visible }) => host.browser.place({ bounds, holes, visible }),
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
