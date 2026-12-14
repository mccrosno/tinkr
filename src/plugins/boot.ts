// Starting the plugin system: read settings.json, write the authoring kit into the
// plugins folder, load the built-in plugins, then the ones on disk. The dock waits for
// `pluginsReady()` before laying out the saved arrangement, so the panels it mentions
// exist; new plugins are asked about after that.

import { ask } from '@tauri-apps/plugin-dialog'
import { exists, mkdir, remove, rename } from '@tauri-apps/plugin-fs'
import { watch } from 'vue'
import { useChat } from '../stores/chat'
import { openConfigFolder } from '../app/configFolder'
import { prefs } from '../app/preferences'
import { BUILT_IN_PLUGINS } from '../builtins'
import { initPointer } from '../pointer'
import { usePlugins } from '../stores/plugins'
import { joinPath, parentOf, tauriFs } from '../workspace/fs'
import type { PluginManifest } from './api'
import { approvalPrompt, type ApprovalRequest } from './approval'
import { setBackgroundBackend, taskPrompt, type TaskDeclaration } from './backgroundTasks'
import { kit } from '../kit'
import { KIT } from './authoring/kit'
import { writeKit } from './authoring/write'
import { diskSource } from './diskSource'
import { Git } from './git'
import { PluginInstaller, type InstallFs } from './installer'
import { PluginLoader, type PluginSource } from './loader'
import { tauriRunner } from './programs'
import { onLeaveCrashMode } from './safeMode'
import { StartupGuard } from './startupGuard'
import { watchUncaughtErrors } from './uncaught'

let loader: PluginLoader | null = null
let installer: PluginInstaller | null = null
let resolveReady: () => void = () => {}
const ready = new Promise<void>((r) => (resolveReady = r))
let resolveSettings: () => void = () => {}
const settingsRead = new Promise<void>((r) => (resolveSettings = r))

/** The running loader (null before boot). The Plugins panel and commands use it. */
export const pluginLoader = () => loader
/** Installs, updates and removes plugins from git (null before boot, or if plugins on disk are off). */
export const pluginInstaller = () => installer
/** Resolves once settings.json has been read (or can't be). */
export const settingsReady = () => settingsRead
/** Resolves once the built-in plugins and the approved plugins on disk are loaded. */
export const pluginsReady = () => ready

/** Plugins are trusted code: say so before running one. */
async function approveDialog(manifest: PluginManifest, pluginDir: string, request: ApprovalRequest) {
  const { title, message, okLabel } = approvalPrompt(manifest, pluginDir, request)
  return ask(message, { title, kind: 'warning', okLabel, cancelLabel: 'Keep off' })
}

async function approveTaskDialog(manifest: PluginManifest, task: TaskDeclaration) {
  const { title, message, okLabel } = taskPrompt(manifest, task)
  return ask(message, { title, kind: 'warning', okLabel, cancelLabel: "Don't allow" })
}

const installFs: InstallFs = {
  list: async (dir) => (await tauriFs.readDir(dir)).map((e) => e.name),
  exists: (path) => exists(path),
  mkdir: (path) => mkdir(path, { recursive: true }),
  rename: (from, to) => rename(from, to),
  removeFolder: (path) => remove(path, { recursive: true }),
  readText: (path) => tauriFs.readText(path),
}

/** `onFilesChanged` hears about changes under the plugins folder, and to Tinkr's own config files. */
export async function bootPlugins(onFilesChanged: (paths: string[]) => void = () => {}) {
  const registry = usePlugins()
  watchUncaughtErrors()
  // Before any plugin: it follows the mouse buttons, and plugins ask if it's supported.
  await initPointer()
  let source: PluginSource | null = null
  try {
    source = await diskSource()
    await openConfigFolder(parentOf(source.dir), onFilesChanged)
  } catch (e) {
    registry.addLog('tinkr', 'error', `plugins on disk are off: ${String(e)}`)
  }
  resolveSettings()
  if (source) {
    registry.dir = source.dir
    const kitFs = { ...tauriFs, mkdir: (path: string) => mkdir(path, { recursive: true }) }
    // Before the watcher starts. Without the kit plugins still load; Claude just has less to go on.
    await writeKit(kitFs, source.dir, KIT).catch((e) => registry.addLog('tinkr', 'warn', `couldn't write the plugin authoring files: ${String(e)}`))
  }
  const chat = useChat()
  setBackgroundBackend({ run: (run) => chat.agent().runBackground(run), file: async (access) => chat.agent().backgroundFile(access) })
  loader = new PluginLoader(source, approveDialog, undefined, undefined, approveTaskDialog)
  loader.onFilesChanged(onFilesChanged)
  const guard = source ? new StartupGuard(tauriFs, joinPath(parentOf(source.dir), 'startup.json')) : null
  await startSafeMode(loader, guard)
  if (source) {
    // Beside the plugins folder, so a finished clone can be moved in without copying.
    const stagingDir = joinPath(parentOf(source.dir), 'staging')
    installer = new PluginInstaller({ git: new Git(tauriRunner), fs: installFs, pluginsDir: source.dir, themesDir: source.themesDir, stagingDir, loader })
  }
  try {
    await loader.loadBuiltIns(BUILT_IN_PLUGINS)
    await loader.loadFromDisk()
    guard?.loaded()
  } finally {
    // Whatever Tinkr's own controls still can't find now is a real problem; say so.
    kit.finishStartUp('tinkr')
    resolveReady()
  }
}

/**
 * Decide whether this start is in safe mode (the user's choice, or a crash loop), and
 * follow the choice from then on. Before any plugin on disk loads.
 */
async function startSafeMode(loader: PluginLoader, guard: StartupGuard | null) {
  const registry = usePlugins()
  const crashed = await guard?.begin().catch((e) => {
    registry.addLog('tinkr', 'warn', `couldn't record this start, so a crash loop won't be noticed: ${String(e)}`)
    return false
  })
  // A window closed in the first seconds isn't a crash.
  window.addEventListener('beforeunload', () => void guard?.finished().catch(() => {}))
  onLeaveCrashMode(() => {
    void guard?.reset().catch(() => {})
    void loader.setSafeMode(null)
  })
  watch(
    () => prefs.safeMode.get(),
    (on) => void loader.setSafeMode(on ? 'asked' : registry.safeMode === 'crashes' ? 'crashes' : null),
  )
  await loader.setSafeMode(crashed ? 'crashes' : prefs.safeMode.get() ? 'asked' : null)
  if (crashed) registry.addLog('tinkr', 'warn', "started in safe mode: the last two starts didn't finish")
}

/** After the window is laid out: ask about plugins found at startup that are new. */
export function askAboutNewPlugins() {
  return loader?.askPending()
}
