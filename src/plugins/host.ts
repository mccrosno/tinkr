// Builds the `TinkrApi` object a plugin's `activate` receives. Each plugin gets its own:
// ids it registers are prefixed with its name (built-ins keep bare ids), everything it
// registers is tracked so unloading removes it, and the "agent", "fs", "pty", "ui" and
// "run:<program>" parts only work if plugin.json asks for them.

import { watch } from 'vue'
import type { AgentEvent } from '../agent/types'
import { useAppearance } from '../stores/appearance'
import { useChat } from '../stores/chat'
import { useEditor } from '../stores/editor'
import { useLayout } from '../stores/layout'
import { useNotifications } from '../stores/notifications'
import { usePluginStyles } from '../stores/pluginStyles'
import { usePlugins } from '../stores/plugins'
import { useSettings } from '../stores/settings'
import { useTerminal } from '../stores/terminal'
import { useWorkspace } from '../stores/workspace'
import { tokenName } from '../theme/apply'
import { cssColor } from '../theme/color'
import { createAppApi, createUiApi, type PluginScope } from '../ui/uiApi'
import { joinPath, relativeTo, samePath, tauriFs, type FileSystem } from '../workspace/fs'
import type { Disposable, Permission, PluginManifest, ProgramsApi, SettingsApi, TinkrApi } from './api'
import { tauriRunner, type ProgramRunner } from './programs'
import { declaredSettings, settingValue } from './settingsSchema'

/** What `createApi` needs to know about the plugin. */
export interface PluginIdentity {
  name: string
  manifest: PluginManifest
  dir: string | null
  builtIn: boolean
  /** A URL for a file in the plugin's folder (plugins on disk; built-ins use URLs directly). */
  fileUrl?: (path: string) => string
}

/** What a call made after unload gets back: there's nothing to undo or change. */
const nothing: Disposable = { dispose: () => {} }

/** The API plus the means to undo everything the plugin registered. */
export interface PluginHandle {
  api: TinkrApi
  /**
   * Dispose everything registered through `api`, newest first. From then on `api`
   * registers nothing: code that's still running (a slow `activate`, a timer) would
   * otherwise leave things behind that nothing removes.
   */
  disposeAll(): void
}

const format = (parts: unknown[]) =>
  parts.map((p) => (p instanceof Error ? (p.stack ?? p.message) : typeof p === 'string' ? p : safeJson(p))).join(' ')

function safeJson(v: unknown) {
  try {
    return JSON.stringify(v)
  } catch {
    return String(v)
  }
}

/** Is `path` the folder `root` or inside it? Either slash, any case on Windows (like `samePath`). */
function isInside(path: string, root: string) {
  return samePath(path, root) || relativeTo(root, path) !== path
}

export function createApi(plugin: PluginIdentity, fs: FileSystem = tauriFs, runner: ProgramRunner = tauriRunner): PluginHandle {
  const registry = usePlugins()
  const disposables: Disposable[] = []
  let disposed = false
  let warnedLate = false
  /** Run `make` and remember its result for unloading; after unloading, don't run it. */
  function track<T extends Disposable>(make: () => T, late: T): T {
    if (disposed) {
      if (!warnedLate) log('warn')('the api was used after the plugin was unloaded (a timer or a slow activate?); nothing was added')
      warnedLate = true
      return late
    }
    const made = make()
    disposables.push(made)
    return made
  }
  const register = (make: () => Disposable) => track(make, nothing)
  /** A subscription; `subscribe` returns the function that ends it. */
  const listen = (subscribe: () => () => void) => register(() => ({ dispose: subscribe() }))
  /** A plugin's callback: its errors are logged under the plugin and stop nothing else. */
  function guard<A extends unknown[]>(what: string, fn: (...args: A) => unknown) {
    return (...args: A) => {
      const failed = (e: unknown) => log('error')(`${what} failed:`, e)
      try {
        const result = fn(...args)
        if (result instanceof Promise) result.catch(failed)
      } catch (e) {
        failed(e)
      }
    }
  }
  /** Built-ins use bare ids ("chat"); plugins get "<plugin>.<id>" so they can't collide. */
  const fullId = (id: string) => (plugin.builtIn ? id : `${plugin.name}.${id}`)
  const granted = new Set<Permission>(plugin.manifest.permissions ?? [])

  /**
   * `impl` if the plugin has the permission; otherwise the same functions, each throwing
   * an error that says what to add. (Not a proxy that throws on access: the object gets
   * spread and copied, which reads every property.)
   */
  function needs<T extends Record<string, unknown>>(permission: Permission, part: string, impl: T): T {
    if (plugin.builtIn || granted.has(permission)) return impl
    const refuse = () => {
      throw new Error(`api.${part} needs "${permission}" in the "permissions" list of ${plugin.name}/plugin.json`)
    }
    return Object.fromEntries(Object.keys(impl).map((k) => [k, refuse])) as T
  }

  /** A path the plugin gave, made absolute and checked to be inside the open folder. */
  function projectPath(path: string) {
    const root = useWorkspace().root
    if (!root) throw new Error('no folder is open')
    // "a/../../x" starts with the root but leaves it; refuse ".." outright.
    if (/(^|[\\/])\.\.([\\/]|$)/.test(path)) throw new Error(`${path}: ".." isn't allowed in paths`)
    const absolute = /^([a-zA-Z]:[\\/]|[\\/])/.test(path) ? path : joinPath(root, root.includes('\\') ? path.replaceAll('/', '\\') : path)
    if (!isInside(absolute, root)) throw new Error(`${path} is outside the open folder`)
    return absolute
  }

  const runProgram: ProgramsApi['run'] = async (program, args = [], options = {}) => {
    if (!plugin.builtIn && !granted.has(`run:${program}`)) {
      throw new Error(`api.programs.run('${program}') needs "run:${program}" in the "permissions" list of ${plugin.name}/plugin.json`)
    }
    return runner({
      program,
      args,
      cwd: options.cwd === undefined ? null : projectPath(options.cwd),
      input: options.input ?? null,
      timeoutMs: options.timeoutMs ?? 30_000,
    })
  }

  /** A URL for a file in the plugin's folder (built-ins pass URLs already). */
  const fileUrl = (path: string) => plugin.fileUrl?.(path) ?? path

  const log = (level: 'info' | 'warn' | 'error') => (...parts: unknown[]) => registry.addLog(plugin.name, level, format(parts))
  const toast = (level: 'info' | 'warn' | 'error') => (message: string) => {
    useNotifications().show({ level, text: message, source: plugin.manifest.displayName ?? plugin.name })
    registry.addLog(plugin.name, level, message)
  }

  const declared = new Map(declaredSettings(plugin.manifest).settings.map((s) => [s.key, s]))
  const getSetting = (key: string, fallback?: unknown) => {
    const setting = declared.get(key)
    if (!setting) return useSettings().pluginValue<unknown>(plugin.name, key, fallback)
    return settingValue(setting, useSettings().pluginValue<unknown>(plugin.name, key, undefined))
  }

  /** What `api.ui` and `api.app` need from here. */
  const scope: PluginScope = {
    plugin: plugin.name,
    track,
    guard,
    error: (what, e) => log('error')(`${what}:`, e),
    warn: log('warn'),
  }

  const api: TinkrApi = {
    version: 1,
    plugin: { name: plugin.name, dir: plugin.dir, manifest: plugin.manifest, url: fileUrl },

    panels: {
      register: (def) => register(() => registry.registerPanel(plugin.name, fullId(def.id), def, fileUrl)),
    },

    commands: {
      register: (def) => register(() => registry.registerCommand(plugin.name, fullId(def.id), def)),
      execute: (id, ...args) => registry.executeCommand(id, ...args),
    },

    actions: {
      register: (def) => register(() => registry.registerAction(plugin.name, fullId(def.id), def, fileUrl)),
    },

    layout: {
      show: (id) => useLayout().show(id),
      hide: (id) => useLayout().hide(id),
      toggle: (id) => useLayout().toggle(id),
      registerPreset: (p) => register(() => registry.registerPreset(plugin.name, `plugin:${fullId(p.id)}`, p.name, p.layout)),
    },

    themes: {
      register: (def) => register(() => registry.registerTheme(plugin.name, fullId(def.id), def, fileUrl)),
      override: (tokens) => track(() => usePluginStyles().addOverride(plugin.name, tokens), { ...nothing, set: () => {} }),
      token: (name) => cssColor(tokenName(name)),
      // The appearance store's `revision` grows after each time the look is applied.
      onDidChange: (listener) => listen(() => watch(() => useAppearance().revision, guard('a themes.onDidChange listener', () => listener()))),
    },

    styles: {
      add: (css) => track(() => usePluginStyles().addSheet(plugin.name, css), { ...nothing, set: () => {} }),
    },

    ui: needs('ui', 'ui', { ...createUiApi(scope) }),

    app: createAppApi(scope),

    workspace: {
      root: () => useWorkspace().root,
      onDidChangeRoot(listener) {
        const ws = useWorkspace()
        let last = ws.root
        // The workspace store has no event of its own for this; Pinia's $subscribe fires on any change to it.
        const tell = guard('a workspace.onDidChangeRoot listener', listener)
        return listen(() => ws.$subscribe(() => {
          if (ws.root !== last) tell((last = ws.root))
        }))
      },
      onDidChangeFiles: (listener) => listen(() => useWorkspace().onFilesChanged(guard('a workspace.onDidChangeFiles listener', listener))),
      ...needs('fs', 'workspace', {
        readText: async (path: string) => fs.readText(projectPath(path)),
        writeText: async (path: string, text: string) => fs.writeText(projectPath(path), text),
        readDir: async (path: string) => (await fs.readDir(projectPath(path))).map((e) => ({ name: e.name, isDir: e.isDir })),
      }),
    },

    editor: {
      open: async (path) => {
        await useEditor().open(projectPath(path))
      },
      activePath: () => useEditor().activePath,
    },

    agent: needs('agent', 'agent', {
      send: (text: string) => useChat().send(text),
      setDraft: (text: string) => useChat().setDraft(text),
      addReference(ref: { path: string; fromLine: number; toLine: number; text: string; purpose?: 'question' | 'change' }) {
        const root = useWorkspace().root
        useChat().addRef({ ...ref, purpose: ref.purpose ?? 'question', relPath: relativeTo(root, ref.path).replaceAll('\\', '/') })
      },
      busy: () => useChat().busy,
      onDidReceive(listener: (e: { type: 'text'; text: string } | { type: 'done'; outcome: 'success' | 'aborted' | 'error' }) => void) {
        const tell = guard('an agent.onDidReceive listener', listener)
        return listen(() =>
          useChat().onAgentEvent((e: AgentEvent) => {
            if (e.type === 'text') tell({ type: 'text', text: e.text })
            else if (e.type === 'turnFinished') tell({ type: 'done', outcome: e.outcome })
          }),
        )
      },
    }),

    terminal: needs('pty', 'terminal', {
      async create() {
        const root = useWorkspace().root
        if (!root) throw new Error('no folder is open')
        useTerminal().create(root)
      },
      async sendText(text: string) {
        const t = useTerminal()
        if (t.activeKey === null) throw new Error('no terminal is open')
        t.write(t.activeKey, text)
      },
    }),

    programs: { run: runProgram },

    settings: {
      get: getSetting as SettingsApi['get'],
      set: async (key, value) => useSettings().setPluginValue(plugin.name, key, value),
      onDidChange: (listener) =>
        listen(() => useSettings().onPluginValueChange((p, key) => {
          // A listener that throws mustn't stop the change, or the other listeners.
          if (p === plugin.name) guard(`settings listener for "${key}"`, listener)(key)
        })),
    },

    notifications: { info: toast('info'), warn: toast('warn'), error: toast('error') },
    log: { info: log('info'), warn: log('warn'), error: log('error') },
  }

  function disposeAll() {
    disposed = true
    while (disposables.length) {
      try {
        disposables.pop()!.dispose()
      } catch (e) {
        registry.addLog(plugin.name, 'warn', `cleanup failed: ${String(e)}`)
      }
    }
  }

  return { api, disposeAll }
}
