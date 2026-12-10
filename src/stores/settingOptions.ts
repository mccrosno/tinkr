// Options a plugin found while running for one of its "select" settings
// (`api.settings.setOptions`). They stand in for the ones in plugin.json until it unloads.

import { defineStore } from 'pinia'
import { shallowRef } from 'vue'
import type { PluginSetting } from '../plugins/api'
import type { SettingChoice } from '../plugins/settingsSchema'

export const useSettingOptions = defineStore('settingOptions', () => {
  /** By plugin, then by setting key. */
  const replaced = shallowRef(new Map<string, Map<string, SettingChoice[]>>())

  /** `options` null = back to plugin.json's. */
  function set(plugin: string, key: string, options: SettingChoice[] | null) {
    const next = new Map(replaced.value)
    const keys = new Map(next.get(plugin))
    if (options) keys.set(key, options)
    else keys.delete(key)
    next.set(plugin, keys)
    replaced.value = next
  }

  /** The settings as they are now. */
  function apply(plugin: string, settings: PluginSetting[]): PluginSetting[] {
    const keys = replaced.value.get(plugin)
    if (!keys?.size) return settings
    return settings.map((s) => (s.type === 'select' && keys.has(s.key) ? { ...s, options: keys.get(s.key)! } : s))
  }

  return { set, apply }
})
