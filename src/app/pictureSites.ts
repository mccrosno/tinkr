// The sites web pictures in replies may load from without a press, kept in settings.json
// under `chat.pictureSites`. Only the user adds to it, by pressing "Always from …" under a
// picture: it is deliberately not a setting Claude's tools or a plugin can change, since
// whoever could add a site could send a reply's pictures anywhere.

import { cleanSites, siteKey } from '../chat/blocks/sites'
import { useSettings } from '../stores/settings'

const KEY = 'chat.pictureSites'

const AUTO_KEY = 'chat.autoLoadPictures'

export const pictureSites = {
  /**
   * Load every web picture at once, from any site. Kept here with the sites, not as an ordinary
   * setting, so Claude's change_setting tool and plugins can't turn it on: it would let a reply
   * send its pictures' addresses anywhere without the user pressing anything.
   */
  autoLoad: {
    get: (): boolean => useSettings().appValue<unknown>(AUTO_KEY, false) === true,
    set: (on: boolean) => useSettings().setAppValue(AUTO_KEY, on ? true : undefined),
  },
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
