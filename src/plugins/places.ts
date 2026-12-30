// Where each plugin shows: on or off for one folder, chat project or chat, over how it is
// everywhere. The rules work like themes' (theme/scoped.ts): a chat beats its project,
// which beats its folder. Saving them is app/pluginPlaces.ts.

import { cleanRules, ruleAt, setRule, THEME_SCOPES, type ThemePlace, type ThemeRules, type ThemeScope } from '../theme/scoped'

export type PluginRules = ThemeRules & {
  /** It runs, but shows only where it is turned on. */
  everywhere?: 'off'
}
export type PluginPlaces = Record<string, PluginRules>
/** What was picked for a chat that hasn't started, by plugin name. */
export type ChatDraft = Record<string, 'on' | 'off'>

const any = () => true

export function cleanPlaces(value: unknown): PluginPlaces {
  if (!value || typeof value !== 'object') return {}
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([plugin, rules]) => [
      plugin,
      { ...cleanRules(rules), ...((rules as PluginRules | null)?.everywhere === 'off' ? { everywhere: 'off' as const } : {}) },
    ]),
  )
}

/** Is the plugin shown here, as far as `scope` and what is broader than it say ("" is everywhere)? */
export function shownAt(places: PluginPlaces, plugin: string, place: ThemePlace | null, draft: ChatDraft | undefined, scope: ThemeScope | '' = 'chat'): boolean {
  const rules = places[plugin]
  if (place && scope) {
    for (const s of THEME_SCOPES.slice(THEME_SCOPES.indexOf(scope))) {
      const rule = ruleAt(s, rules ?? cleanRules({}), place, draft?.[plugin], any)
      if (rule) return rule.id !== 'off'
    }
  }
  return rules?.everywhere !== 'off'
}

/** The places with one rule set, or removed if `value` is undefined. `scope` "" is everywhere. */
export function setPlace(places: PluginPlaces, plugin: string, scope: ThemeScope | '', key: string, value: 'on' | 'off' | undefined): PluginPlaces {
  const { everywhere, ...rules } = places[plugin] ?? cleanRules({})
  const next: PluginRules = scope ? { ...setRule(rules, scope, key, value), ...(everywhere ? { everywhere } : {}) } : { ...rules, ...(value === 'off' ? { everywhere: value } : {}) }
  const out = { ...places, [plugin]: next }
  if (!next.everywhere && THEME_SCOPES.every((s) => !Object.keys(next[s]).length)) delete out[plugin]
  return out
}
