// Questions about web addresses that the app and the sidecar must answer the same way:
// the app decides what the browser loads, the sidecar what the user is asked.

/** `url` as a normalized web address, or null if it isn't an http(s) one. */
export function webUrl(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null
  } catch {
    return null
  }
}

/** Is this a page on this computer (a dev server)? */
export function isLocalUrl(url: string): boolean {
  if (!webUrl(url)) return false
  const host = new URL(url).hostname
  return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host)
}

/** "http://localhost:3000", or "" for something that isn't a web address. */
export const originOf = (url: string): string => (webUrl(url) ? new URL(url).origin : '')
