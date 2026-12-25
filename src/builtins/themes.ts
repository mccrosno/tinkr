// The "themes" built-in plugin: Tinkr's own themes (themeSettings.ts), and the Appearance
// panel. Themes from plugins on disk use the same `api.themes.register` (or a JSON file in
// plugin.json) and the same settings.

import { familyOf } from '../theme/styles'
import AppearancePanel from '../components/AppearancePanel.vue'
import { useSettingsView } from '../stores/settingsView'
import type { ThemeHandle, TinkrApi } from '../plugins/api'
import type { BuiltInPlugin } from '../plugins/loader'
import { useAppearance } from '../stores/appearance'
import { UserThemes } from '../theme/userThemes'
import duskUrl from '../assets/themes/dusk.svg'
import paperUrl from '../assets/themes/paper.svg'
import { PANEL_ICONS } from './icons'
import { builtInThemes, type BuiltInTheme } from './themeSettings'
import { vueMount } from './vueMount'

const THEMES = builtInThemes({ dusk: duskUrl, paper: paperUrl })

async function activate(api: TinkrApi) {
  const get = (key: string) => api.settings.get(key)
  const registered = new Map<string, { theme: BuiltInTheme; handle: ThemeHandle }>()
  for (const theme of THEMES) registered.set(theme.id, { theme, handle: api.themes.register(theme.build(get)) })
  // A key is "<theme id>.<setting>".
  api.settings.onDidChange((key) => {
    const found = registered.get(key.slice(0, key.indexOf('.')))
    if (found) found.handle.set(found.theme.build(get))
  })

  api.panels.register({ id: 'appearance', title: 'Appearance', location: 'right', icon: PANEL_ICONS.appearance, mount: vueMount(AppearancePanel) })
  api.commands.register({ id: 'view.appearance', title: 'View: Appearance', run: () => ((useSettingsView().theme = null), api.layout.show('appearance')) })
  // Out of a look that makes Tinkr hard to use, from the palette (safe mode is the other way).
  api.commands.register({ id: 'appearance.tinkrLook', title: "Appearance: use Tinkr's look", run: () => useAppearance().useTinkrLook() })
  api.commands.register({
    id: 'theme.next',
    title: 'Theme: switch to the next one',
    run() {
      const a = useAppearance()
      const i = a.themes.findIndex((t) => t.id === familyOf(a.theme.id))
      a.selectShown(a.lookOf(a.themes[(i + 1) % a.themes.length]!).id)
    },
  })

  // The user's own theme files (~/.config/tinkr/themes), registered like any other.
  const appearance = useAppearance()
  if (appearance.folder) {
    appearance.userThemes = new UserThemes(appearance.folder, (t) => api.themes.register(t), (m) => api.log.error(m))
    await appearance.userThemes.load()
  }
}

export const themes: BuiltInPlugin = {
  manifest: { name: 'themes', displayName: 'Themes', version: 'built-in', settings: THEMES.flatMap((t) => t.settings) },
  activate,
}
