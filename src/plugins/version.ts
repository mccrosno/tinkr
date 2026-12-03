// Tinkr's version, and plugin.json's `minTinkr`: the oldest version a plugin works with.

import { version } from '../../package.json'

export const TINKR_VERSION: string = version

/** "1.2.3" or "1.2" as numbers; null if it isn't one. */
function parts(text: string) {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(text.trim())
  return match ? [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)] : null
}

export const isVersion = (text: string) => parts(text) !== null

/** Is `have` the version `wanted` or newer? False if either isn't a version. A "-beta" ending is ignored. */
export function atLeast(have: unknown, wanted: string): boolean {
  const a = typeof have === 'string' ? parts(have.split('-')[0]) : null
  const b = parts(wanted)
  if (!a || !b) return false
  const differs = b.findIndex((n, i) => n !== a[i])
  return differs < 0 || b[differs] < a[differs]
}

/** Why this Tinkr can't run a plugin with this `minTinkr`, or null if it can. */
export function versionProblem(minTinkr: unknown, current = TINKR_VERSION): string | null {
  if (minTinkr === undefined) return null
  if (typeof minTinkr !== 'string' || !isVersion(minTinkr)) return `"minTinkr" in plugin.json should be a version like "0.2.0", not ${JSON.stringify(minTinkr)}`
  if (atLeast(current, minTinkr)) return null
  return `this plugin needs Tinkr ${minTinkr} or newer, and this is Tinkr ${current}`
}
