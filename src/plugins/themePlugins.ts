// Which plugins on disk are themes. Those are picked in the Appearance panel, like any
// other theme, and aren't listed in the Plugins panel.

import type { PluginManifest } from './api'
import { declaredTasks } from './backgroundTasks'
import type { PluginRecord } from '../stores/plugins'

/** Anything that records which plugin added it. */
type Owned = Iterable<{ plugin: string }>

const owns = (list: Owned, name: string) => [...list].some((x) => x.plugin === name)

/**
 * Does plugin.json alone say this is only a theme? Used before a plugin has ever run, to
 * install it into the themes folder.
 */
export const declaresOnlyThemes = (manifest: PluginManifest) =>
  !!(manifest.themes?.length || manifest.contributes?.themes?.length) && !manifest.contributes?.panels?.length && !declaredTasks(manifest).tasks.length

/**
 * A plugin is a theme if it adds one (it registered it, or says so in plugin.json, which
 * also works while it isn't loaded) and has nothing that needs the Plugins panel: a plugin
 * with panels or background tasks does more than theming, so it stays there.
 */
export function isThemePlugin(p: PluginRecord, themes: Owned, panels: Owned): boolean {
  if (p.builtIn) return false
  const addsTheme = !!(p.manifest.themes?.length || p.manifest.contributes?.themes?.length) || owns(themes, p.name)
  const doesMore = !!p.manifest.contributes?.panels?.length || owns(panels, p.name) || declaredTasks(p.manifest).tasks.length > 0
  return addsTheme && !doesMore
}
