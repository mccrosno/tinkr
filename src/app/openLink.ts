// Opening a web link from the chat or the terminal. Account sign-in, the update page and
// `mailto:` don't come through here: those always go to the system.

import { host } from '../host'
import { webUrl } from '../browser/address'
import { useBrowser } from '../stores/browser'
import { prefs } from './preferences'

/** In the Browser panel, unless Settings or the click (`outside`) says otherwise. */
export function openWebLink(url: string, { outside = false } = {}): Promise<void> {
  const browser = useBrowser()
  if (outside || !browser.supported || !webUrl(url) || prefs.openLinks.get() === 'system') return host.shell.openUrl({ url })
  return browser.show(url)
}
