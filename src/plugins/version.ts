// Tinkr's version, and plugin.json's `minTinkr`: the oldest version a plugin works with.

import { version } from '../../package.json'

export const TINKR_VERSION: string = version

/** "1.2.3" or "1.2" as numbers; null if it isn't one. */
function parts(text: string) {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?$/.exec(text.trim())
  return match ? [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)] : null
}

/** Why this Tinkr can't run a plugin with this `minTinkr`, or null if it can. */
export function versionProblem(minTinkr: unknown, current = TINKR_VERSION): string | null {
  if (minTinkr === undefined) return null
  const wanted = typeof minTinkr === 'string' ? parts(minTinkr) : null
  if (!wanted) return `"minTinkr" in plugin.json should be a version like "0.2.0", not ${JSON.stringify(minTinkr)}`
  const have = parts(current.split('-')[0])!
  const differs = wanted.findIndex((n, i) => n !== have[i])
  if (differs < 0 || wanted[differs] < have[differs]) return null
  return `this plugin needs Tinkr ${String(minTinkr)} or newer, and this is Tinkr ${current}`
}
