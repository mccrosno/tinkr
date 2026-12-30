// What plugins lay over the look: stylesheets (`api.styles`) and token overrides
// (`api.themes.override`). The appearance store applies the overrides with the theme and
// watches `version`, which changes with any of it.

import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import type { StyleHandle, TokenOverride } from '../plugins/api'
import { isHidden } from '../plugins/hidden'
import { tokenName } from '../theme/apply'
import { StyleSheets } from '../ui/styleSheets'

interface Override {
  plugin: string
  tokens: Record<string, string>
}

/** Full token names, text values only (a plugin is plain JavaScript: check what it passes). */
export function cleanTokens(tokens: Record<string, unknown> | undefined) {
  return Object.fromEntries(
    Object.entries(tokens ?? {}).flatMap(([name, value]) => (typeof value === 'string' ? [[tokenName(name), value]] : [])),
  )
}

export const usePluginStyles = defineStore('pluginStyles', () => {
  /** Grows with every change to a stylesheet or an override. */
  const version = ref(0)
  const changed = () => void version.value++
  const sheets = new StyleSheets<HTMLStyleElement>(() => document, changed, isHidden)
  const applyHidden = () => sheets.applyHidden()
  /** Sorted by plugin name, then in the order added: a later entry wins. */
  const overrides = shallowRef<Override[]>([])
  const tokens = () => Object.assign({}, ...overrides.value.filter((o) => !isHidden(o.plugin)).map((o) => o.tokens)) as Record<string, string>

  const addSheet = (plugin: string, css: string): StyleHandle => sheets.add(plugin, css)

  function addOverride(plugin: string, values: Record<string, string>): TokenOverride {
    const entry: Override = { plugin, tokens: cleanTokens(values) }
    const at = overrides.value.findIndex((o) => o.plugin > plugin)
    const next = [...overrides.value]
    next.splice(at < 0 ? next.length : at, 0, entry)
    overrides.value = next
    changed()
    return {
      set(values) {
        if (!overrides.value.includes(entry)) return
        const tokens = cleanTokens(values)
        if (JSON.stringify(tokens) === JSON.stringify(entry.tokens)) return
        entry.tokens = tokens
        changed()
      },
      dispose() {
        if (!overrides.value.includes(entry)) return
        overrides.value = overrides.value.filter((o) => o !== entry)
        changed()
      },
    }
  }

  /** What one plugin has added, for the report Claude reads. */
  const sheetsOf = (plugin: string) => sheets.of(plugin)
  const tokensOf = (plugin: string) =>
    Object.assign({}, ...overrides.value.filter((o) => o.plugin === plugin).map((o) => o.tokens)) as Record<string, string>

  return { version, applyHidden, addSheet, addOverride, tokens, sheetsOf, tokensOf }
})
