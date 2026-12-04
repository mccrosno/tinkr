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

  /** A section of the Tinkr page to go to; the panel clears it once there. */
  const section = ref<string | null>(null)
  function showSection(name: string) {
    page.value = 'tinkr'
    section.value = name
  }

  /** Go to the plugin settings page, at a plugin's settings or at the list. */
  function showPlugins(name: string | null = null) {
    page.value = 'plugins'
    plugin.value = name
  }

  return { page, plugin, theme, section, showSection, showPlugins }
})
