// Loads plugins: the built-in ones (compiled into Tinkr), then the ones in
// ~/.config/tinkr/plugins/<name>/. Watches that folder and reloads a plugin when its
// files change ("hot reload"), loads new ones and unloads deleted ones.
//
// A plugin Tinkr hasn't seen before doesn't run until the user approves it: plugins
// are trusted code with access to the files, terminals and Claude. The answer is
// remembered in settings.json. It's asked again if a plugin starts asking for a
// permission the user hasn't agreed to.
//
// In safe mode (`plugins.safeMode`) no plugin on disk runs, except ones the user turns
// on by hand to find the one causing trouble. Approvals aren't changed.
//
// Disk access and `import()` go through `PluginSource`, so tests can feed plugins in.

import { pointerControl } from '../pointer'
import { usePlugins, type SafeModeReason } from '../stores/plugins'
import { useSettings } from '../stores/settings'
import type { PluginManifest, PluginModule, ThemeFile } from './api'
import { permissionsOf, type ApprovalRequest } from './approval'
import { answerTask, cancelRuns, declaredTasks, taskStatus, type TaskDeclaration } from './backgroundTasks'
import { removeClaudeTools } from './claudeTools'
import { createApi, type PluginHandle } from './host'
import { declaredSettings } from './settingsSchema'
import { versionProblem } from './version'

/** A plugin compiled into Tinkr. */
export interface BuiltInPlugin {
  manifest: PluginManifest
  activate: PluginModule['activate']
}

export interface PluginSource {
  /** Absolute path of the plugins folder. */
  dir: string
  /** Folder names inside it. */
  list(): Promise<string[]>
  /** plugin.json, parsed (throws if missing or invalid). */
  manifest(name: string): Promise<PluginManifest>
  /** Import the plugin's entry module. `version` must differ between reloads. */
  importModule(name: string, main: string, version: number): Promise<PluginModule>
  /** A text file in the plugin's folder (theme JSON, CSS). */
  readFile(name: string, path: string): Promise<string>
  /** A URL for a file in the plugin's folder (images); `version` as for importModule. */
  fileUrl(name: string, path: string, version: number): string
  /** Watch the folder; the callback gets changed absolute paths. Returns an unwatch function. */
  watch(onChange: (paths: string[]) => void): Promise<() => void>
}

/** Asks the user whether a plugin may run, with the permissions it asks for. */
export type Approve = (manifest: PluginManifest, dir: string, request: ApprovalRequest) => Promise<boolean>
/** Asks whether a plugin may run one of its background tasks. */
export type ApproveTask = (manifest: PluginManifest, task: TaskDeclaration) => Promise<boolean>

const VALID_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/
/** Can a plugin folder be called this? (Letters, digits, `-`, `_`, `.`, not starting with a dot.) */
export const isPluginName = (name: string) => VALID_NAME.test(name)

/** How long `activate` may take before Tinkr stops waiting for it (and `deactivate` before it unloads anyway). */
const ACTIVATE_TIMEOUT_MS = 10_000

/** True if `work` is still going after `ms`. Rejects if it fails before that. */
async function isSlow(work: Promise<unknown>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work.then(() => false), new Promise<boolean>((r) => (timer = setTimeout(() => r(true), ms)))])
  } finally {
    clearTimeout(timer)
  }
}

interface Loaded {
  handle: PluginHandle
  module: PluginModule | null
}

export class PluginLoader {
  private loaded = new Map<string, Loaded>()
  private version = 0
  private unwatch: (() => void) | null = null
  /** Reloads queued by the watcher, per plugin, so a burst of writes reloads once. */
  private pending = new Map<string, ReturnType<typeof setTimeout>>()
  /** One operation per plugin at a time (a reload while loading would race). */
  private queue = new Map<string, Promise<void>>()
  /**
   * While the first load runs at startup, new plugins aren't asked about yet (a dialog
   * would hold up the window); they're collected here and asked by `askPending`.
   */
  private deferApprovals = true
  private awaiting: string[] = []
  /** Plugins the user turned on during safe mode. */
  private tried = new Set<string>()
  /** Told which files changed under the plugins folder (editor tabs and reviews follow them). */
  private fileListeners = new Set<(paths: string[]) => void>()

  constructor(
    private source: PluginSource | null,
    private approve: Approve,
    private reloadDelayMs = 250,
    private activateTimeoutMs = ACTIVATE_TIMEOUT_MS,
    private approveTask: ApproveTask = async () => false,
  ) {}

  private get registry() {
    return usePlugins()
  }

  /** Run `op` for `name` after any operation already running for it. */
  private serial(name: string, op: () => Promise<void>) {
    const next = (this.queue.get(name) ?? Promise.resolve()).then(op, op)
    this.queue.set(name, next)
    return next
  }

  /** Activate the built-in plugins. They always run and can't be disabled. */
  async loadBuiltIns(builtIns: BuiltInPlugin[]) {
    for (const b of builtIns) {
      const name = b.manifest.name
      this.registry.upsertPlugin({ name, manifest: b.manifest, builtIn: true, dir: null, state: 'loading' })
      const handle = createApi({ name, manifest: b.manifest, dir: null, builtIn: true })
      try {
        await b.activate(handle.api)
        this.loaded.set(name, { handle, module: null })
        this.registry.setState(name, 'active')
      } catch (e) {
        handle.disposeAll()
        this.fail(name, e)
      }
    }
  }

  /** Find and load the plugins on disk, then start watching for changes. */
  async loadFromDisk() {
    if (!this.source) return
    let names: string[]
    try {
      names = await this.source.list()
    } catch (e) {
      this.registry.addLog('tinkr', 'error', `couldn't read the plugins folder ${this.source.dir}: ${String(e)}`)
      return
    }
    for (const name of names.sort()) await this.serial(name, () => this.discover(name))
    try {
      this.unwatch = await this.source.watch((paths) => this.onDiskChange(paths))
    } catch (e) {
      this.registry.addLog('tinkr', 'warn', `hot reload is off (couldn't watch the plugins folder): ${String(e)}`)
    }
  }

  /** Ask about the new plugins found at startup, one at a time. From then on, new plugins are asked about right away. */
  async askPending() {
    this.deferApprovals = false
    const names = this.awaiting.splice(0)
    for (const name of names) await this.serial(name, () => this.discover(name))
  }

  onFilesChanged(listener: (paths: string[]) => void) {
    this.fileListeners.add(listener)
    return () => this.fileListeners.delete(listener)
  }

  stop() {
    this.unwatch?.()
    this.unwatch = null
    for (const t of this.pending.values()) clearTimeout(t)
    this.pending.clear()
  }

  private pluginDir(name: string) {
    const dir = this.source!.dir
    return dir + (dir.includes('\\') ? '\\' : '/') + name
  }

  /** Read a plugin's manifest and load it, or wait for approval / stay disabled. */
  private async discover(name: string) {
    const dir = this.pluginDir(name)
    if (!VALID_NAME.test(name)) return // not a plugin folder (e.g. ".git", "my plugin")
    let manifest: PluginManifest
    try {
      manifest = await this.source!.manifest(name)
      if (manifest.name !== name) throw new Error(`plugin.json says "name": "${manifest.name}", but the folder is "${name}"; they must match`)
    } catch (e) {
      if (this.registry.record(name)?.builtIn) return
      // A folder without plugin.json is skipped quietly: Claude may be about to write it,
      // or the user rejected the new file (then forget what was loaded from it).
      if (/not found|no such file|cannot find|os error 2/i.test(String(e))) {
        if (this.registry.record(name)?.builtIn === false) this.registry.removePlugin(name)
        return
      }
      this.registry.upsertPlugin({ name, manifest: { name }, builtIn: false, dir, state: 'error' })
      this.fail(name, e)
      return
    }
    if (this.registry.record(name)?.builtIn) {
      this.registry.addLog('tinkr', 'error', `a plugin folder is named "${name}", like a built-in plugin; rename it`)
      return
    }
    this.registry.upsertPlugin({ name, manifest, builtIn: false, dir, state: 'loading' })
    for (const problem of declaredSettings(manifest).problems) this.registry.addLog(name, 'warn', problem)

    const settings = useSettings()
    // Safe mode: nothing runs, and nothing is asked, unless the user turned this one on.
    if (this.registry.safeMode && !this.tried.has(name)) {
      this.registry.setState(name, settings.approval(name) === false ? 'disabled' : 'paused')
      return
    }
    const tooOld = versionProblem(manifest.minTinkr)
    if (tooOld) return this.fail(name, tooOld)
    let approved = settings.approval(name)
    const wanted = permissionsOf(manifest)
    let agreed = settings.approvedPermissions(name)
    if (approved && !agreed) {
      // Allowed before Tinkr recorded permissions (or just turned on in the Plugins panel,
      // which lists them): take what it asks for now as agreed. Programs were always asked.
      agreed = [...wanted.filter((p) => !p.startsWith('run:')), ...settings.approvedPrograms(name).map((p) => `run:${p}`)]
      settings.setApproval(name, true, agreed)
    }
    const unapproved = wanted.filter((p) => !agreed?.includes(p))
    // Ask about a new plugin, and again when one that's on asks for something more.
    if (approved === null || (approved && unapproved.length)) {
      this.registry.setState(name, 'awaiting-approval')
      if (this.deferApprovals) {
        this.awaiting.push(name)
        return
      }
      approved = await this.approve(manifest, dir, { permissions: unapproved, again: approved === true, source: settings.source(name) })
      settings.setApproval(name, approved, approved ? wanted : undefined)
    }
    if (!approved) {
      this.registry.setState(name, 'disabled')
      return
    }
    // Then its background tasks, each on its own: saying no leaves the plugin on.
    const { tasks, problems } = declaredTasks(manifest)
    for (const problem of problems) this.registry.addLog(name, 'warn', problem)
    const undecided = tasks.filter((task) => taskStatus(name, task) === 'ask')
    if (undecided.length && this.deferApprovals) {
      this.registry.setState(name, 'awaiting-approval')
      this.awaiting.push(name)
      return
    }
    for (const task of undecided) answerTask(name, task, await this.approveTask(manifest, task))
    await this.activate(name, manifest)
  }

  private async activate(name: string, manifest: PluginManifest) {
    this.registry.setState(name, 'loading')
    const version = ++this.version
    const source = this.source!
    const handle = createApi({ name, manifest, dir: this.pluginDir(name), builtIn: false, fileUrl: (p) => source.fileUrl(name, p, version) })
    try {
      // Register in `loaded` first, so whatever a failing plugin registered is still undone.
      this.loaded.set(name, { handle, module: null })
      // Themes listed in plugin.json: JSON (and CSS) files, no code needed.
      for (const file of manifest.themes ?? []) {
        let theme: ThemeFile
        try {
          theme = JSON.parse(await source.readFile(name, file)) as ThemeFile
        } catch (e) {
          throw new Error(`theme file ${file}: ${e instanceof Error ? e.message : String(e)}`)
        }
        const { cssFile, ...def } = theme
        const css = cssFile ? await source.readFile(name, cssFile) : undefined
        handle.api.themes.register({ ...def, ...(css !== undefined ? { css } : {}) })
      }
      // A themes-only plugin (no "main") runs no code.
      if (manifest.themes?.length && !manifest.main) {
        this.registry.setState(name, 'active')
        this.registry.addLog(name, 'info', `loaded ${manifest.themes.length} theme(s)`)
        return
      }
      const module = await source.importModule(name, manifest.main ?? 'index.js', version)
      if (typeof module.activate !== 'function') throw new Error(`${manifest.main ?? 'index.js'} doesn't export an activate(api) function`)
      this.loaded.set(name, { handle, module })
      const work = Promise.resolve(module.activate(handle.api))
      if (await isSlow(work, this.activateTimeoutMs)) {
        // Carry on without it, so one plugin can't hold up the window.
        this.registry.addLog(name, 'warn', `activate() hasn't finished after ${this.activateTimeoutMs / 1000} s; Tinkr stopped waiting for it`)
        work.catch((e) =>
          this.serial(name, async () => {
            if (this.loaded.get(name)?.handle !== handle) return // reloaded or unloaded since
            await this.deactivate(name)
            this.fail(name, e)
          }),
        )
      }
      this.registry.setState(name, 'active')
      this.registry.addLog(name, 'info', `loaded${manifest.version ? ` (version ${manifest.version})` : ''}`)
    } catch (e) {
      await this.deactivate(name)
      handle.disposeAll()
      this.fail(name, e)
    }
  }

  /** Undo everything the plugin did. */
  private async deactivate(name: string) {
    // First: a plugin whose deactivate() hangs mustn't keep the pointer while Tinkr waits.
    pointerControl()?.releasePlugin(name, 'unloaded')
    // And Claude stops being offered its tools.
    removeClaudeTools(name)
    cancelRuns(name)
    const entry = this.loaded.get(name)
    if (!entry) return
    this.loaded.delete(name)
    try {
      if (await isSlow(Promise.resolve(entry.module?.deactivate?.()), this.activateTimeoutMs)) {
        this.registry.addLog(name, 'warn', "deactivate() didn't finish; unloaded anyway")
      }
    } catch (e) {
      this.registry.addLog(name, 'warn', `deactivate() failed: ${String(e)}`)
    }
    entry.handle.disposeAll()
  }

  private fail(name: string, e: unknown) {
    const text = e instanceof Error ? (e.stack ?? e.message) : String(e)
    this.registry.setState(name, 'error', e instanceof Error ? e.message : String(e))
    this.registry.addLog(name, 'error', `failed to load: ${text}`)
  }

  /** Reload a plugin from disk (its files changed, or the user asked). Its panels keep their place. */
  reload(name: string) {
    // This reload covers any change the watcher was about to reload for.
    clearTimeout(this.pending.get(name))
    this.pending.delete(name)
    return this.serial(name, async () => {
      const panelsBefore = [...this.registry.panels.values()].filter((p) => p.plugin === name).map((p) => p.id)
      this.registry.beginReload(name)
      try {
        await this.deactivate(name)
        await this.discover(name)
      } finally {
        this.registry.endReload(name, panelsBefore)
      }
    })
  }

  /**
   * Stop a plugin and delete its folder (`remove` does the deleting). If that fails,
   * the plugin is loaded again from whatever is left.
   */
  uninstall(name: string, remove: () => Promise<void>) {
    return this.serial(name, async () => {
      await this.deactivate(name)
      try {
        await remove()
      } catch (e) {
        await this.discover(name)
        throw e
      }
      this.registry.removePlugin(name)
    })
  }

  /**
   * Start or end safe mode. Starting unloads every plugin on disk; ending loads the
   * ones it paused. (What a plugin did outside the API stays until Tinkr is restarted.)
   */
  async setSafeMode(reason: SafeModeReason | null) {
    const was = this.registry.safeMode
    this.registry.safeMode = reason
    if (!!was === !!reason) return
    this.tried.clear()
    this.awaiting.length = 0
    const names = this.registry.plugins.filter((p) => !p.builtIn).map((p) => p.name)
    for (const name of names) {
      await this.serial(name, async () => {
        const state = this.registry.record(name)?.state
        if (reason) {
          await this.deactivate(name)
          if (state && state !== 'disabled') this.registry.setState(name, 'paused')
        } else if (state === 'paused') await this.discover(name)
      })
    }
  }

  /** The user turned a plugin on or off (Plugins panel). */
  setEnabled(name: string, enabled: boolean) {
    const settings = useSettings()
    const safe = !!this.registry.safeMode
    if (safe) {
      if (enabled) this.tried.add(name)
      else this.tried.delete(name)
    }
    // In safe mode "Turn on" also shows for plugins nobody has been asked about yet:
    // don't take it as the answer, so the question about trusting them still comes up.
    if (!(safe && enabled && settings.approval(name) === null)) settings.setApproval(name, enabled)
    return this.serial(name, async () => {
      if (enabled) await this.discover(name)
      else {
        await this.deactivate(name)
        this.registry.setState(name, 'disabled')
      }
    })
  }

  /**
   * Turn a plugin on for Claude (`set_plugin_enabled`). Unlike the Plugins panel, where
   * the user has the plugin and what it asks for in front of them, one whose permissions
   * they never agreed to gets the approval dialog.
   */
  turnOn(name: string) {
    const settings = useSettings()
    if (this.registry.safeMode) this.tried.add(name)
    if (settings.approvedPermissions(name) !== undefined) settings.setApproval(name, true)
    else settings.clearApproval(name)
    // `discover` (inside) asks about a plugin with no answer, or one asking for more.
    return this.reload(name)
  }

  /** Changed paths under the plugins folder: reload (or load, or unload) each plugin they belong to. */
  private onDiskChange(paths: string[]) {
    for (const l of this.fileListeners) l(paths)
    const root = this.source!.dir.replace(/[\\/]+$/, '')
    for (const p of paths) {
      if (p.length <= root.length || p.slice(0, root.length).toLowerCase() !== root.toLowerCase()) continue
      const [name, ...inside] = p.slice(root.length + 1).split(/[\\/]/)
      if (!name || !VALID_NAME.test(name)) continue
      // Git's own files (an update fetches into them) aren't the plugin's code, and neither is
      // what background tasks save: reloading for that would restart the plugin it's about.
      if (inside[0] === '.git' || inside[0] === '.tinkr') continue
      clearTimeout(this.pending.get(name))
      this.pending.set(
        name,
        setTimeout(() => {
          this.pending.delete(name)
          void this.onPluginChanged(name)
        }, this.reloadDelayMs),
      )
    }
  }

  private async onPluginChanged(name: string) {
    if (this.registry.record(name)?.builtIn) return // a stray folder named like a built-in
    const names = await this.source!.list().catch(() => null)
    if (names && !names.includes(name)) {
      // The folder is gone: unload it and forget it.
      await this.serial(name, async () => {
        await this.deactivate(name)
        this.registry.removePlugin(name)
        // A folder made under this name later didn't come from there.
        if (useSettings().source(name)) useSettings().setSource(name, undefined)
      })
      return
    }
    const state = this.registry.record(name)?.state
    if (state === 'disabled' || state === 'awaiting-approval') return
    await this.reload(name)
  }
}
