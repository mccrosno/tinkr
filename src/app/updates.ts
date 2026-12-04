// Telling the user a newer Tinkr has been released. It asks GitHub for the repository's
// latest release and compares version numbers; it downloads and installs nothing. Nothing
// about the user or their work is sent, and any failure (offline, rate limit, no release
// yet) is silent.

import { ref } from 'vue'
import { atLeast, isVersion, TINKR_VERSION } from '../plugins/version'

export const RELEASES_PAGE = 'https://github.com/mccrosno/tinkr/releases/latest'
const LATEST_RELEASE = 'https://api.github.com/repos/mccrosno/tinkr/releases/latest'

export interface NewVersion {
  version: string
  /** The release's page, to download it from. */
  url: string
}

/** The newer release found this run, if one was: Settings shows it too. */
export const newVersion = ref<NewVersion | null>(null)

/** What hovering the title bar's logo says: this version, and the newer one if there is one. */
export function logoHint(found: NewVersion | null, current = TINKR_VERSION): string {
  return found ? `Tinkr ${current}. Version ${found.version} is available: click to get it.` : `Tinkr ${current}. Click to see releases.`
}

/**
 * The latest release if it's newer than `current`, else null. GitHub leaves drafts and
 * pre-releases out of "latest". A release's tag is its version: "v1.0.1" or "1.0.1".
 */
export async function findNewVersion(get: typeof fetch = fetch, current = TINKR_VERSION): Promise<NewVersion | null> {
  try {
    const response = await get(LATEST_RELEASE, { headers: { Accept: 'application/vnd.github+json' } })
    if (!response.ok) return null
    const release = (await response.json()) as { tag_name?: unknown; html_url?: unknown }
    const version = typeof release.tag_name === 'string' ? release.tag_name.replace(/^v/i, '') : ''
    if (!isVersion(version) || atLeast(current, version)) return null
    // Only ever send the user to this repository.
    const page = typeof release.html_url === 'string' && release.html_url.startsWith('https://github.com/mccrosno/tinkr/') ? release.html_url : RELEASES_PAGE
    return { version, url: page }
  } catch {
    return null
  }
}
