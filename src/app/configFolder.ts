// The config folder, ~/.config/tinkr: settings.json, layouts.json and the themes folder
// (plugins have their own loader). Read at startup, then watched, so editing a file
// takes effect while Tinkr runs.

import { host } from '../host'
import { useAppearance } from '../stores/appearance'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { useSettings } from '../stores/settings'
import { setPluginConfigRoot } from '../plugins/pluginFiles'
import type { ThemeFolder } from '../theme/userThemes'
import { joinPath, relativeTo, samePath, hostFs } from '../workspace/fs'
import { oldCardState } from '../chat/blocks/state'
import { openTemplates, reloadTemplates } from '../chat/templates/templates'
import { CARDS_FOLDER } from '../../shared/cardTemplates'
import { cardStateFile, pinnedCardsFile } from './cardFiles'
import { connectionsFile } from '../data/connections'
import { openLayoutFile } from './layoutFile'
import { moveFromBrowserStorage, ranBefore } from './migrate'

function themeFolder(dir: string): ThemeFolder {
  return {
    dir,
    list: async () => (await hostFs.readDir(dir)).filter((e) => !e.isDir).map((e) => e.name),
    readText: (name) => hostFs.readText(joinPath(dir, name)),
    readBytes: (name) => host.fs.readFile({ path: joinPath(dir, name) }),
    writeText: (name, text) => hostFs.writeText(joinPath(dir, name), text),
  }
}

let usedBefore = false
/** Had Tinkr been run with this config folder before this start? False if it couldn't be told. */
export const hasRunBefore = () => usedBefore

let openedDir: string | null = null
/** The config folder, once it has been opened (null before, or if it couldn't be). */
export const configDir = () => openedDir

/** `onFilesChanged` hears about changes to these files (so open editor tabs follow them). */
export async function openConfigFolder(dir: string, onFilesChanged: (paths: string[]) => void) {
  openedDir = dir
  setPluginConfigRoot(dir)
  const settings = useSettings()
  const appearance = useAppearance()
  const registry = usePlugins()
  const warn = (text: string) => registry.addLog('tinkr', 'warn', text)
  const settingsFile = joinPath(dir, 'settings.json')
  const layoutsFile = joinPath(dir, 'layouts.json')
  const themesDir = joinPath(dir, 'themes')
  const cardsDir = joinPath(dir, CARDS_FOLDER)

  await settings.load(hostFs, settingsFile)
  await cardStateFile.open(hostFs, joinPath(dir, 'card-state.json'), oldCardState)
  await pinnedCardsFile.open(hostFs, joinPath(dir, 'pinned-cards.json'))
  await connectionsFile.open(hostFs, joinPath(dir, 'data-connections.json'))

  // Each of these can fail without taking the rest of Tinkr with it.
  try {
    const layouts = await openLayoutFile(hostFs, layoutsFile, warn)
    if (layouts.error) registry.addLog('tinkr', 'error', layouts.error)
    // Asked before the move below, which marks every start's settings.json.
    usedBefore = ranBefore(settings)
    try {
      moveFromBrowserStorage(localStorage, settings, layouts)
    } catch (e) {
      warn(`couldn't move old settings out of the browser's storage: ${String(e)}`)
    }
    useLayout().useStorage(layouts.store)
  } catch (e) {
    warn(`couldn't open ${layoutsFile}: ${String(e)}`)
  }

  try {
    await host.fs.mkdir({ path: themesDir, recursive: true })
    appearance.folder = themeFolder(themesDir)
  } catch (e) {
    warn(`your own themes are off: ${String(e)}`)
  }

  try {
    await host.fs.mkdir({ path: cardsDir, recursive: true })
    await openTemplates(hostFs, cardsDir, joinPath)
  } catch (e) {
    warn(`your card templates are off: ${String(e)}`)
  }

  try {
    await hostFs.watch(dir, (paths) => {
      const settingsChanged = paths.some((p) => samePath(p, settingsFile))
      const themeFiles = paths.filter((p) => samePath(p, themesDir) || relativeTo(themesDir, p) !== p)
      if (settingsChanged) void settings.reload()
      if (paths.some((p) => samePath(p, cardsDir) || relativeTo(cardsDir, p) !== p)) void reloadTemplates()
      if (themeFiles.length) appearance.userThemes?.changed()
      const mine = [...(settingsChanged ? [settingsFile] : []), ...themeFiles]
      if (mine.length) onFilesChanged(mine)
    })
  } catch (e) {
    warn(`changes to ${dir} won't be noticed: ${String(e)}`)
  }
}
