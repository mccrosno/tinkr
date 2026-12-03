// Opening a plugin's folder in the file manager (Explorer, Finder, or the Linux one),
// for editing its files by hand.

import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { usePlugins } from '../stores/plugins'
import { joinPath } from '../workspace/fs'

/** Open the folder of a plugin on disk. What goes wrong is logged to the Console. */
export async function openPluginFolder(name: string, reveal: (path: string) => Promise<unknown> = revealItemInDir) {
  const plugins = usePlugins()
  // The record knows where it is (a theme's folder is under themes).
  const folder = plugins.record(name)?.dir ?? (plugins.dir ? joinPath(plugins.dir, name) : null)
  if (!folder) return
  try {
    // "Reveal" shows the folder around what it's given, with that item selected. So
    // reveal a file inside to open the plugin's own folder; failing that, the folder.
    await reveal(joinPath(folder, 'plugin.json')).catch(() => reveal(folder))
  } catch (e) {
    plugins.addLog(name, 'error', `couldn't open ${folder}: ${String(e)}`)
  }
}
