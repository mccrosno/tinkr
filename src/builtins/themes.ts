// The "themes" built-in plugin: Tinkr's own themes, and the Appearance panel. Themes
// from plugins on disk use the same `api.themes.register` (or a JSON file in plugin.json).

import AppearancePanel from '../components/AppearancePanel.vue'
import { useSettingsView } from '../stores/settingsView'
import type { TinkrApi } from '../plugins/api'
import type { BuiltInPlugin } from '../plugins/loader'
import { useAppearance } from '../stores/appearance'
import { UserThemes } from '../theme/userThemes'
import duskUrl from '../assets/themes/dusk.svg'
import paperUrl from '../assets/themes/paper.svg'
import { PANEL_ICONS } from './icons'
import { vueMount } from './vueMount'

async function activate(api: TinkrApi) {
  // Tinkr's two color sets, fixed (not following the OS like "System").
  api.themes.register({ id: 'tinkr-dark', name: 'Tinkr Dark', kind: 'dark' })
  api.themes.register({ id: 'tinkr-light', name: 'Tinkr Light', kind: 'light' })

  // Only tokens: a cool blue variant of the dark set.
  api.themes.register({
    id: 'midnight',
    name: 'Midnight',
    kind: 'dark',
    tokens: {
      window: '#06090d',
      bg: '#0d1117',
      surface: '#131a24',
      'surface-2': '#1a2330',
      border: '#263242',
      'text-muted': '#8b98a9',
      accent: '#58a6ff',
      'accent-hover': '#79b8ff',
      'on-accent': '#04121f',
      'user-bubble': '#16304d',
      'code-bg': '#0a0e14',
      focus: '#58a6ff80',
      selection: '#58a6ff33',
      'syntax-keyword': '#ff7b72',
      'syntax-function': '#d2a8ff',
    },
  })

  // Two themes that change shape as well as color, using nothing but tokens.
  // Refined: flatter, with squarer controls and underlined tabs instead of outlined cards.
  const flat = { 'card-border': 'transparent', 'tab-radius': '0', 'tab-line': 'var(--tk-accent)' }
  api.themes.register({
    id: 'refined',
    name: 'Refined',
    kind: 'dark',
    tokens: { ...flat, gap: '6px', 'radius-card': '10px', radius: '8px', 'radius-control': '8px', 'tab-bg-active': 'transparent' },
  })

  // Console: dense, nearly square, with a mint accent.
  api.themes.register({
    id: 'console',
    name: 'Console',
    kind: 'dark',
    tokens: {
      ...flat,
      gap: '1px',
      'radius-card': '0px',
      radius: '3px',
      'radius-sm': '3px',
      'radius-control': '3px',
      'control-height': '26px',
      'row-padding': '4px',
      window: '#24272c',
      bg: '#101215',
      surface: '#16191d',
      'surface-2': '#1f2328',
      accent: '#6fe0ad',
      'accent-hover': '#8ee8c0',
      'on-accent': '#06150e',
      'user-bubble': '#173328',
      focus: '#6fe0ad80',
      selection: '#6fe0ad33',
    },
  })

  // An evening gradient behind slightly see-through panels.
  api.themes.register({
    id: 'dusk',
    name: 'Dusk',
    kind: 'dark',
    tokens: {
      window: '#1b1622',
      bg: '#1a1822',
      surface: '#242030',
      'surface-2': '#332c40',
      border: '#ffffff1c',
      // The violet of the picture, in place of Tinkr's coral.
      accent: '#b49af0',
      'accent-hover': '#c6b2f5',
      'on-accent': '#171029',
      'user-bubble': '#322951',
      focus: '#b49af080',
      selection: '#b49af033',
    },
    background: { image: duskUrl, size: 'cover' },
    translucency: 0.2,
  })

  // A light, tiled pattern, slightly see-through panels, no blur.
  api.themes.register({
    id: 'paper',
    name: 'Paper',
    kind: 'light',
    tokens: { bg: '#f4f1ea', surface: '#fbfaf6', 'surface-2': '#ece8de', border: '#d9d3c4' },
    background: { image: paperUrl, size: 'tile' },
    translucency: 0.2,
  })

  // The desktop, frosted, behind see-through panels. Code and the terminal stay more solid.
  api.themes.register({
    id: 'glass',
    name: 'Glass',
    kind: 'dark',
    tokens: { window: '#0b0c0f', bg: '#14151a', surface: '#1d1f26', 'surface-2': '#2a2d36', border: '#3a3e4a', 'code-bg': '#0e0f13' },
    backdrop: 'acrylic',
    translucency: 0.55,
    windowTranslucency: 0.6,
    panelTranslucency: { editor: 0.3, terminal: 0.4 },
  })

  api.panels.register({ id: 'appearance', title: 'Appearance', location: 'right', icon: PANEL_ICONS.appearance, mount: vueMount(AppearancePanel) })
  api.commands.register({ id: 'view.appearance', title: 'View: Appearance', run: () => ((useSettingsView().theme = null), api.layout.show('appearance')) })
  api.commands.register({
    id: 'theme.next',
    title: 'Theme: switch to the next one',
    run() {
      const a = useAppearance()
      const i = a.themes.findIndex((t) => t.id === a.theme.id)
      a.select(a.themes[(i + 1) % a.themes.length].id)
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
  manifest: { name: 'themes', displayName: 'Themes', version: 'built-in' },
  activate,
}
