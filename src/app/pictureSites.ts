// The sites web pictures in replies may load from without a press, kept in settings.json
// under `chat.pictureSites`. Only the user adds to it, by pressing "Always from …" under a
// picture: it is deliberately not a setting Claude's tools or a plugin can change, since
// whoever could add a site could send a reply's pictures anywhere.

import { cleanSites, siteKey } from '../chat/blocks/sites'
import { useSettings } from '../stores/settings'

const KEY = 'chat.pictureSites'

export const pictureSites = {
  get: (): string[] => cleanSites(useSettings().appValue<unknown>(KEY, [])),
  allow(host: string) {
    const next = cleanSites([...this.get(), siteKey(host)])
    useSettings().setAppValue(KEY, next.length ? next : undefined)
  },
  remove(host: string) {
    const next = this.get().filter((h) => h !== siteKey(host))
    useSettings().setAppValue(KEY, next.length ? next : undefined)
  },
}
