// Which page of the Settings panel is showing. A store, so that other places (the
// Plugins panel, a command) can open the panel at a particular plugin.

import { defineStore } from 'pinia'
import { ref } from 'vue'

export type SettingsPage = 'tinkr' | 'plugins'

export const useSettingsView = defineStore('settingsView', () => {
  const page = ref<SettingsPage>('tinkr')
  /** The plugin chosen on the plugin settings page; null = none yet (the list). */
  const plugin = ref<string | null>(null)

  /** The theme whose settings the Appearance panel shows (themes aren't on the page above). */
  const theme = ref<string | null>(null)

  /** Go to the plugin settings page, at a plugin's settings or at the list. */
  function showPlugins(name: string | null = null) {
    page.value = 'plugins'
    plugin.value = name
  }

  return { page, plugin, theme, showPlugins }
})
