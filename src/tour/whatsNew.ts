// Whether to offer "What's new" when Tinkr starts. Only a release that has something to
// show is listed (src/tour/releases.ts), so a patch release stays quiet.

import { atLeast } from '../plugins/version'

/** Settings.json key: the newest version whose "What's new" the user has been past. */
export const SEEN_KEY = 'whatsNew.seen'

/**
 * The release to offer, or null. `releases` is newest first. `seen` is what was saved
 * under `SEEN_KEY`; Tinkr before 2.6.0 saved nothing, so `usedBefore` is what tells an
 * update from a first install.
 */
export function releaseToOffer<T extends { version: string }>(releases: T[], current: string, seen: unknown, usedBefore: boolean): T | null {
  const newest = releases.find((r) => atLeast(current, r.version))
  if (!newest) return null
  if (typeof seen !== 'string') return usedBefore ? newest : null
  return atLeast(seen, newest.version) ? null : newest
}
