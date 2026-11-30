// Layouts and a few choices used to live in the webview's localStorage. They're copied
// into the config folder's files once. The old entries are left where they are, so an
// older build of Tinkr still finds them.

import type { useSettings } from '../stores/settings'
import type { LayoutFile } from './layoutFile'

const KEY_MOVED = 'storage.movedFromBrowser'

type BrowserStorage = Pick<Storage, 'getItem' | 'key' | 'length'>

export function moveFromBrowserStorage(browser: BrowserStorage, settings: ReturnType<typeof useSettings>, layouts: LayoutFile) {
  if (settings.appValue<unknown>(KEY_MOVED, false) === true) return

  // Only into a new file: an existing one is newer than anything in the browser.
  if (layouts.isNew) {
    for (let i = 0; i < browser.length; i++) {
      const key = browser.key(i)
      const value = key?.startsWith('tinkr.layout.') ? browser.getItem(key) : null
      if (key && value !== null) layouts.store.setItem(key, value)
    }
  }

  const move = (from: string, to: string, convert: (value: string) => unknown = (v) => v) => {
    const value = browser.getItem(from)
    if (value !== null && settings.appValue<unknown>(to, undefined) === undefined) settings.setAppValue(to, convert(value))
  }
  move('tinkr.model', 'chat.model')
  move('tinkr.effort', 'chat.effort')
  move('tinkr.allFolders', 'chat.allFolders', (v) => v === '1')
  settings.setAppValue(KEY_MOVED, true)
}
