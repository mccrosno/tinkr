// The ··· menu of a plugin on disk, used by the Plugins panel and by the theme cards in
// the Appearance panel.

import type { MenuItem } from '../components/ContextMenu.vue'
import { usePlugins, type PluginRecord } from '../stores/plugins'
import { pluginLoader } from './boot'
import { openPluginFolder } from './folder'
import { declaredSettings } from './settingsSchema'

export function pluginMenuItems(p: PluginRecord, askToDelete: () => void): MenuItem[] {
  const plugins = usePlugins()
  const showSettings = () => void plugins.executeCommand('view.pluginSettings', p.name).catch(() => {}) // logged to the Console
  const items: MenuItem[] = []
  if (declaredSettings(p.manifest).settings.length) items.push({ label: 'Settings', action: 'settings', run: showSettings })
  items.push(
    { label: 'Reload', action: 'reload', disabled: p.state === 'disabled' || p.state === 'paused' || p.state === 'loading', run: () => void pluginLoader()?.reload(p.name) },
    { label: 'Open folder', action: 'open-folder', title: p.dir ?? undefined, run: () => void openPluginFolder(p.name) },
    { label: 'Delete…', action: 'remove', separator: true, danger: true, disabled: p.state === 'loading', run: askToDelete },
  )
  return items
}
