// The components a plugin says it provides, in plugin.json:
// `"contributes": { "components": ["weather-gauge"] }`. Read without loading the plugin,
// so the Components panel, list_components and the missing placeholder can name a
// provider that's off. plugin.json is written by hand, so the list is checked here and
// only good ids are used; what's wrong goes to the plugin's Console log (loader.ts).

import type { PluginManifest } from '../plugins/api'
import { isComponentId } from './registry'

export interface DeclaredComponents {
  /** The ids that can be this plugin's. */
  ids: string[]
  /** What's wrong with the list, or null. */
  problem: string | null
}

export function declaredComponents(manifest: PluginManifest): DeclaredComponents {
  const contributes: unknown = manifest.contributes
  const listed: unknown = contributes && typeof contributes === 'object' ? (contributes as Record<string, unknown>).components : undefined
  if (listed === undefined) return { ids: [], problem: null }
  const where = '"contributes.components" in plugin.json'
  if (!Array.isArray(listed)) return { ids: [], problem: `${where} should be a list of component ids, such as ["${manifest.name}-gauge"]` }
  const prefix = `${manifest.name}-`
  const ids: string[] = []
  const wrong: string[] = []
  for (const id of listed) {
    if (isComponentId(id) && id.startsWith(prefix) && id.length > prefix.length) {
      if (!ids.includes(id)) ids.push(id)
    } else wrong.push(typeof id === 'string' ? `"${id}"` : JSON.stringify(id) ?? String(id))
  }
  if (!wrong.length) return { ids, problem: null }
  return {
    ids,
    problem: `${where} lists ${wrong.slice(0, 5).join(', ')}${wrong.length > 5 ? ` and ${wrong.length - 5} more` : ''}, which can't be this plugin's: its components are named "${prefix}<name>", in lowercase letters and digits with "-" between words`,
  }
}
