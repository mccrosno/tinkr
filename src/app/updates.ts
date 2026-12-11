// Telling the user a newer Tinkr has been released. It asks GitHub for the repository's
// latest release, at startup and then hourly, and compares version numbers; it downloads
// and installs nothing, and no agent is involved. Nothing about the user or their work is
// sent, and any failure (offline, rate limit, no release yet) is silent.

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
/** True while the last check confirmed that this copy is the latest. */
export const upToDate = ref(false)

/** What hovering the title bar's logo says: this version, and the newer one if there is one. */
export function logoHint(found: NewVersion | null, current = TINKR_VERSION): string {
  return found ? `Tinkr ${current}. Version ${found.version} is available: click to get it.` : `Tinkr ${current}. Click to see releases.`
}

/**
 * What GitHub says: the newer release, "current" when this copy is the latest, or null when
 * it couldn't be told. GitHub leaves drafts and pre-releases out of "latest". A release's
 * tag is its version: "v1.0.1" or "1.0.1".
 */
export async function checkLatest(get: typeof fetch = fetch, current = TINKR_VERSION): Promise<NewVersion | 'current' | null> {
  try {
    const response = await get(LATEST_RELEASE, { headers: { Accept: 'application/vnd.github+json' } })
    if (!response.ok) return null
    const release = (await response.json()) as { tag_name?: unknown; html_url?: unknown }
    const version = typeof release.tag_name === 'string' ? release.tag_name.replace(/^v/i, '') : ''
    if (!isVersion(version)) return null
    if (atLeast(current, version)) return 'current'
    // Only ever send the user to this repository.
    const page = typeof release.html_url === 'string' && release.html_url.startsWith('https://github.com/mccrosno/tinkr/') ? release.html_url : RELEASES_PAGE
    return { version, url: page }
  } catch {
    return null
  }
}

/** How old a check may get before the next one. */
export const CHECK_EVERY = 60 * 60 * 1000
/** How old it may be when the user is looking at About. */
export const FRESH_FOR = 5 * 60 * 1000

export interface CheckerOptions {
  /** The "Check for new versions" setting, asked before every check. */
  enabled(): boolean
  /** Called once for each newer version found, however often it is found again. */
  announce(found: NewVersion): void
  check?: () => Promise<NewVersion | 'current' | null>
  now?: () => number
}

export function updateChecker({ enabled, announce, check = checkLatest, now = Date.now }: CheckerOptions) {
  let checkedAt: number | null = null
  let running: Promise<void> | null = null
  let announced = ''

  function run(): Promise<void> {
    if (!enabled()) return Promise.resolve()
    running ??= check()
      .then((found) => {
        checkedAt = now()
        upToDate.value = found === 'current'
        // Couldn't tell: a newer version found earlier is still out there.
        if (found === null) return
        newVersion.value = found === 'current' ? null : found
        if (found === 'current' || found.version === announced) return
        announced = found.version
        announce(found)
      })
      .finally(() => (running = null))
    return running
  }

  const runIfOlderThan = (age: number) => (checkedAt === null || now() - checkedAt >= age ? run() : Promise.resolve())

  return { run, runIfOlderThan }
}

let checker: ReturnType<typeof updateChecker> | null = null

/** Check now, then hourly while Tinkr is open. Returns how to stop. */
export function startUpdateChecks(options: CheckerOptions): () => void {
  const started = (checker = updateChecker(options))
  void started.run()
  // Looked at every few minutes rather than set for an hour ahead, so a computer that
  // slept checks soon after waking.
  const timer = setInterval(() => void started.runIfOlderThan(CHECK_EVERY), FRESH_FOR)
  return () => {
    clearInterval(timer)
    if (checker === started) checker = null
  }
}

/** For when the user is looking at About. Does nothing in copies that never check. */
export const checkIfStale = () => void checker?.runIfOlderThan(FRESH_FOR)
