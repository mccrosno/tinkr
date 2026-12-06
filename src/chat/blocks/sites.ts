// The sites the user has said web pictures may load from without asking: a picture from
// one of them is drawn at once, any other waits for a press. The rules; where the list is
// kept is app/pictureSites.ts. Pure, tested in test/pictureSites.test.ts.

const MAX_SITES = 200

/** A host as it is compared and kept: lower case, no trailing dot. */
export const siteKey = (host: string) => host.trim().toLowerCase().replace(/\.$/, '')

/** A saved list, checked: the file can be edited by hand. Plain host names only, once each. */
export function cleanSites(saved: unknown): string[] {
  if (!Array.isArray(saved)) return []
  const hosts = saved.flatMap((v) => (typeof v === 'string' && /^[a-z0-9.-]{1,253}$/.test(siteKey(v)) && !siteKey(v).startsWith('.') ? [siteKey(v)] : []))
  return [...new Set(hosts)].sort().slice(0, MAX_SITES)
}

/**
 * May a picture from `host` load without a press? Exactly the hosts named: allowing
 * "images.example.com" doesn't allow "example.com" or "evil.images.example.com", since a
 * site's other addresses aren't necessarily its own to vouch for.
 */
export const isAllowedSite = (host: string, sites: readonly string[]) => sites.includes(siteKey(host))
