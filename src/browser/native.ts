// The calls to src-tauri/src/browser.rs, behind an interface so tests can use a fake.

import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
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
  supported: () => invoke('browser_supported'),
  open: (url, bounds) => invoke('browser_open', { url, bounds }),
  close: () => invoke('browser_close'),
  navigate: (url) => invoke('browser_navigate', { url }),
  place: ({ bounds, holes, visible }) => invoke('browser_place', { bounds, holes, visible }),
  action: (action) => invoke('browser_action', { action }),
  keys: (chords) => invoke('browser_keys', { chords }),
  consoleCapture: (enabled) => invoke('browser_console_capture', { enabled }),
  text: () => invoke('browser_text'),
  snapshot: () => invoke('browser_snapshot'),
  devtools: async (method, params) => JSON.parse(await invoke<string>('browser_devtools', { method, params: JSON.stringify(params) })),
  async listen(listener) {
    await listen<BrowserEvent>('browser://event', (e) => listener(e.payload))
  },
}
