// Plugins on disk, for the loader: ~/.config/tinkr/plugins, and the theme plugins in
// folders under ~/.config/tinkr/themes. Read through Tauri's fs plugin (Rust adds them to
// its scope at startup) and imported over the `tinkr-plugin` URI scheme that Rust serves
// (src-tauri/src/plugins.rs).

import { invoke } from '@tauri-apps/api/core'
import { exists } from '@tauri-apps/plugin-fs'
import { joinPath, parentOf, tauriFs } from '../workspace/fs'
import type { PluginManifest, PluginModule } from './api'
import type { PluginSource } from './loader'

/**
 * Custom schemes look like http://<scheme>.localhost on Windows under Tauri (WebView2) and <scheme>://localhost
 * elsewhere. Electron (it has `__tkBridge`) serves <scheme>://localhost on every platform, so Windows must not
 * use the .localhost form there: no plugin would load.
 */
export function pluginBaseUrl(
  windows = /Windows/i.test(navigator.userAgent) && !(globalThis as { __tkBridge?: unknown }).__tkBridge,
) {
  return windows ? 'http://tinkr-plugin.localhost' : 'tinkr-plugin://localhost'
}

/** The URL of a file in a plugin. Each path segment is escaped; `version` makes reloaded files new to the browser. */
export function pluginFileUrl(base: string, name: string, version: number, file: string) {
  const path = file.replace(/^\.?[\\/]/, '').split(/[\\/]/).map(encodeURIComponent).join('/')
  return `${base}/${encodeURIComponent(name)}/${version}/${path}`
}

export async function diskSource(): Promise<PluginSource> {
  const dir = await invoke<string>('plugins_dir_path')
  const themesDir = joinPath(parentOf(dir), 'themes')
  const base = pluginBaseUrl()
  const folders = async (root: string) => (await tauriFs.readDir(root)).filter((e) => e.isDir).map((e) => e.name)
  /** Where each plugin was last found. */
  const found = new Map<string, string>()
  const folderOf = (name: string) => found.get(name) ?? joinPath(dir, name)
  // The same rule as the Rust side: themes only if plugins has no folder of that name.
  async function locate(name: string) {
    const inPlugins = joinPath(dir, name)
    const inThemes = joinPath(themesDir, name)
    const folder = !(await exists(inPlugins)) && (await exists(inThemes)) ? inThemes : inPlugins
    found.set(name, folder)
    return folder
  }
  return {
    dir,
    themesDir,
    locate,
    async list() {
      const themes = await folders(themesDir).catch(() => [])
      return [...new Set([...(await folders(dir)), ...themes])]
    },
    async manifest(name) {
      const text = await tauriFs.readText(joinPath(await locate(name), 'plugin.json'))
      try {
        return JSON.parse(text) as PluginManifest
      } catch (e) {
        throw new Error(`plugin.json isn't valid JSON: ${e instanceof Error ? e.message : String(e)}`)
      }
    },
    async importModule(name, main, version) {
      // `@vite-ignore`: the URL is only known at run time; Vite mustn't try to bundle it.
      return (await import(/* @vite-ignore */ pluginFileUrl(base, name, version, main))) as PluginModule
    },
    readFile: (name, path) => tauriFs.readText(joinPath(folderOf(name), path.replace(/^\.?[\\/]/, ''))),
    fileUrl: (name, path, version) => pluginFileUrl(base, name, version, path),
    async watch(onChange) {
      const stops = [await tauriFs.watch(dir, onChange), await tauriFs.watch(themesDir, onChange)]
      return () => stops.forEach((stop) => stop())
    },
  }
}
