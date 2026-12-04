// What the address bar and links mean. Plain functions (test/browser.test.ts).

import { isLocalUrl, originOf, webUrl } from '@shared/webAddress'

export { isLocalUrl, originOf, webUrl }

export type SearchEngine = 'duckduckgo' | 'google' | 'bing'

const SEARCH_URLS: Record<SearchEngine, string> = {
  duckduckgo: 'https://duckduckgo.com/?q=',
  google: 'https://www.google.com/search?q=',
  bing: 'https://www.bing.com/search?q=',
}

/**
 * Where typing `text` in the address bar goes: a web address as written, a host name
 * with the scheme put on, and anything else to the search engine. Null for nothing, and
 * for another kind of address (`file:`, `data:`), which the browser doesn't open.
 */
export function addressToUrl(text: string, engine: SearchEngine): string | null {
  const typed = text.trim()
  if (!typed) return null
  if (typed === 'about:blank') return typed
  if (/^https?:\/\//i.test(typed)) return webUrl(typed)
  const host = typed.split(/[/?#]/, 1)[0]
  const search = SEARCH_URLS[engine] + encodeURIComponent(typed)
  // A space can't be in a host name.
  if (/\s/.test(host)) return search
  if (/^(localhost|127(\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)(:\d{1,5})?$/i.test(host)) return webUrl(`http://${typed}`)
  // "example.com", "192.168.1.5:8080", "nas:5000": a dot or a port makes it a host.
  if (/^[\w-]+(\.[\w-]+)+(:\d{1,5})?$/.test(host) || /^[\w-]+:\d{1,5}$/.test(host)) return webUrl(`https://${typed}`)
  if (/^[a-z][a-z0-9+.-]*:/i.test(typed)) return null
  return search
}

/** What's kept between runs: no query or fragment, which can hold sign-in codes. */
export function rememberedUrl(url: string): string {
  if (!webUrl(url)) return ''
  const { origin, pathname } = new URL(url)
  return origin + pathname
}
