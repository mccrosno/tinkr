// Builds the `TinkrApi` object a plugin's `activate` receives. Each plugin gets its own:
// ids it registers are prefixed with its name (built-ins keep bare ids), everything it
// registers is tracked so unloading removes it, and the "agent", "agent:tools", "tasks", "fs", "pty",
// "pty:read", "pty:startup", "ui", "pointer", "skins" and "run:<program>" parts only work if
// plugin.json asks for them.

import { renderReply } from './replyRender'
import { watch } from 'vue'
import type { AgentEvent } from '../agent/types'
import { prefs } from '../app/preferences'
import { chatProjectFileNames, chatProjects, projectSummaries, readChatProjectFile } from '../app/chatProjects'
import { isChatProjectId } from '@shared/chatProject'
import type { MemoryEntry } from '../stores/memory'
import { useMemory } from '../stores/memory'
import { searchMemory } from './memorySearch'
import { taskStep, taskSteps, taskSummaries } from '../app/tasksTool'
import { useProjectSections } from '../stores/projectSections'
import { registerBlock } from '../chat/blocks/registry'
import { registerInline } from '../chat/inline/registry'
import { registerLayout } from '../chat/layouts/registry'
import { addReplyTreeHook } from '../chat/layouts/tree'
import { registerCompletion } from '../chat/completions'
import { registerTerminalLinks } from '../terminal/links'
import { registerChartType } from '../chat/blocks/chartTypes'
import { registerPluginTemplate } from '../chat/templates/templates'
import { addSource } from '../data/gated'
import { captureSupported, pickWindow } from '../capture/capture'
import { pointerControl } from '../pointer'
import { useAppearance } from '../stores/appearance'
import { useBrowser } from '../stores/browser'
import { useChat } from '../stores/chat'
import { useEditor } from '../stores/editor'
import { useLayout } from '../stores/layout'
import { usePluginStyles } from '../stores/pluginStyles'
import { usePlugins } from '../stores/plugins'
import { useSettings } from '../stores/settings'
import { useSlash } from '../stores/slash'
import { useSounds } from '../stores/sounds'
import { useTerminal, type StartedTerminal } from '../stores/terminal'
import { useWorkspace } from '../stores/workspace'
import { isBuiltInEvent } from '../sound/catalog'
import { playEvent, silentSound } from '../sound/events'
import { BUILT_IN_SOUNDS, createSounds, toClip, type AudioOut } from '../sound/player'
import { loadBytes, webAudio } from '../sound/webAudio'
import { tokenName } from '../theme/apply'
import { cssColor } from '../theme/color'
import { createAppApi, createUiApi, type PluginScope } from '../ui/uiApi'
import { isInside, joinPath, relativeTo, samePath, hostFs, type FileSystem } from '../workspace/fs'
import { createAlerts } from './alerts'
import { createComponentsApi } from '../kit/api'
import { createSkinsApi } from '../kit/skin/api'
import { skinRegistry } from '../kit/skin/registry'
import { themeCssUrls } from '../theme/cssUrls'
import { declaredComponents } from '../kit/declared'
import { registerJobTools } from './jobTools'
import { createPerf, forgetPerf } from './perf'
import { createStore, type SettingsStore as StoreImpl } from './settingsStore'
import { detached } from './detached'
import { mayExecute } from './folderGuard'
import { isAgentId } from '@shared/agents'
import { agentChats } from './agentChats'
import { agentReport } from './agentUsage'
import type { AgentReply, BrowserState, CaptureSession, ClaudeToolDefinition, Disposable, Permission, PluginDependency, PluginInfo, PluginManifest, ProgramsApi, ChartTypeDefinition, DataSourceDefinition,
  CompletionDefinition, TerminalLinkDefinition, ChatApi, InlineDefinition, LayoutDefinition, ReplyBlockDefinition, ReplyRender, ReplyRenderOptions, JobToolsDefinition, SettingsApi, SoundEvent, SoundSource, SlashContext, ProjectSection, ProjectSummary, MemorySearchOptions, TaskStepEvent, TaskSummary,TerminalHandle, TerminalStartup, ThemeHandle, TinkrApi, UsageApi } from './api'
import { backgroundApi, cancelRuns } from './backgroundTasks'
import { registerClaudeTool, removeClaudeTools } from './claudeTools'
import { createDataApi, openFiles, saveFileAs } from './pluginFiles'
import { createNotifications } from './notifications'
import { hostRunner, type ProgramRunner } from './programs'
import { createSpawnApi } from './programJobs'
import { checkOptions, declaredSettings, settingValue } from './settingsSchema'
import { checkDecorations } from '../editor/decorations'
import { currentCursor, currentSelection, onSelectionMaybeChanged } from '../editor/selectionBridge'
import { usePaletteSources } from '../stores/paletteSources'
import { useEditorExtras, type CompleterEntry, type DecoratorEntry, type FileViewerEntry, type FoldLabelEntry, type HoverEntry, type MarginEntry } from '../stores/editorExtras'
import { useSettingOptions } from '../stores/settingOptions'
import type { CompletionSourceDefinition, DebugApi, DecorationHandle, FoldLabelDefinition, HoverProviderDefinition, EditorProblem, FileViewerDefinition, LanguageServerDefinition, LineDecoration, MarginDefinition, SelectionInfo, PaletteSourceDefinition, TextDecoratorDefinition, TextDecoratorHandle } from './api'
import { jobTransport } from '../editor/lsp/transport'
import { createDebugApi } from './debugApi'
import { lspManager } from '../editor/lsp/service'
import { useLanguageServers, type RegisteredServer } from '../stores/languageServers'
import { startupEnv, startupScript } from './terminalStartup'

/** What `createApi` needs to know about the plugin. */
export interface PluginIdentity {
  name: string
  manifest: PluginManifest
  dir: string | null
  builtIn: boolean
  /** A URL for a file in the plugin's folder (plugins on disk; built-ins use URLs directly). */
  fileUrl?: (path: string) => string
  /** Answers `api.dependencies.get`; the loader knows what's running. Left out = no dependencies. */
  dependency?: (name: string) => PluginDependency | null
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

/** The part of the Browser panel's state plugins see. */
function browserState(): BrowserState {
  const { url, title, loading } = useBrowser()
  return { url, title, loading }
}

export function createApi(
  plugin: PluginIdentity,
  fs: FileSystem = hostFs,
  runner: ProgramRunner = hostRunner,
  audio: AudioOut = webAudio,
): PluginHandle {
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
  const listen = (subscribe: () => () => void) => register(() => ({ dispose: detached(subscribe) }))
  /** A plugin's callback: its errors are logged under the plugin and stop nothing else. */
  function guard<A extends unknown[]>(what: string, fn: (...args: A) => unknown) {
    return (...args: A) => {
      const failed = (e: unknown) => {
        // A plugin that's going wrong doesn't keep the pointer.
        pointerControl()?.releasePlugin(plugin.name, 'error')
        log('error')(`${what} failed:`, e)
      }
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

  /** `projectPath` for something to move or delete: never the open folder itself. */
  function entryPath(path: string) {
    // "." names the folder it's in, and Windows ignores dots and spaces ending a name, so
    // "./." or "..." could mean the open folder without looking like it.
    const absolute = projectPath(path).replace(/[\/]\.(?=[\/]|$)/g, '')
    const root = useWorkspace().root!
    if (samePath(absolute, root)) throw new Error("the open folder itself can't be moved or removed")
    if (absolute.slice(root.length).split(/[\/]/).some((name) => /[. ]$/.test(name))) {
      throw new Error(`${path}: a name to move or remove can't end in "." or a space`)
    }
    return absolute
  }

  /** Run a command for its output alone: nothing goes in the chat. */
  async function runCommand(name: string, args = '') {
    const found = useSlash().resolve(name)
    const command = found?.kind === 'local' ? found.command : null
    const own = command?.plugin === plugin.name
    const access = command?.source === 'tinkr' ? command.pluginAccess : undefined
    if (!command?.run || (!own && access === undefined)) {
      throw new Error(`api.slashCommands.run: "/${name}" can't be run by this plugin (only its own commands, "/help" and "/usage")`)
    }
    if (!own && access && !plugin.builtIn && !granted.has(access)) {
      throw new Error(`api.slashCommands.run('${name}') needs "${access}" in the "permissions" list of ${plugin.name}/plugin.json`)
    }
    const output: string[] = []
    const result = await command.run(args, { reply: (markdown) => void output.push(markdown) })
    if (typeof result === 'string' && result) output.push(result)
    return output.join('\n\n')
  }

  /** What this plugin is watching; unloading stops it. */
  const captures = new Set<CaptureSession>()
  async function pickCapture() {
    if (disposed) return null
    const session = await pickWindow()
    if (!session) return null
    // Unloaded while the picker was open: nothing would be left to stop it.
    if (disposed) {
      session.stop()
      return null
    }
    captures.add(session)
    session.onDidStop(() => captures.delete(session))
    return session
  }

  const usage: UsageApi = {
    async get(options = {}) {
      const maxAge = Number.isFinite(options.maxAgeMs) ? Math.max(options.maxAgeMs!, 15_000) : 60_000
      const chat = useChat()
      const agent = options.agent ?? chat.agentId
      if (!isAgentId(agent)) throw new Error(`api.usage.get: there's no agent "${String(agent)}"`)
      // A copy: the report is shared with other callers.
      if (agent === 'claude') {
        const report = structuredClone(await chat.usage(maxAge))
        return { ...report, agent, ...(report.limitsAvailable ? {} : { unavailable: 'Signed in with an API key or a cloud provider: there are no plan limits.' }) }
      }
      return agentReport(agent, await chat.agentUsage(agent, maxAge))
    },
    chat: (chatId) => useChat().chatUsage(chatId),
    onDidChange(listener) {
      const tell = guard('a usage.onDidChange listener', listener)
      return listen(() => useChat().onUsage(tell))
    },
  }

  /** Throws unless plugin.json lists "run:<program>" (built-ins may run any): `run` and `spawn` alike. */
  function checkProgram(call: string, program: string) {
    if (!plugin.builtIn && !granted.has(`run:${program}`)) {
      throw new Error(`api.programs.${call}('${program}') needs "run:${program}" in the "permissions" list of ${plugin.name}/plugin.json`)
    }
  }

  const runProgram: ProgramsApi['run'] = async (program, args = [], options = {}) => {
    checkProgram('run', program)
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
  const components = createComponentsApi({
    name: plugin.name,
    builtIn: !!plugin.builtIn,
    register,
    listen,
    isDisposed: () => disposed,
    warnLate: () => {
      if (!warnedLate) log('warn')('the api was used after the plugin was unloaded (a timer or a slow activate?); nothing was added')
      warnedLate = true
    },
    declared: () => declaredComponents(plugin.manifest).ids,
  })
  const sounds = createSounds({
    out: audio,
    settings: { enabled: () => prefs.soundEnabled.get(), volume: () => prefs.soundVolume.get() / 100 },
    fileUrl,
    load: loadBytes,
    warn: log('warn'),
  })
  const displayName = plugin.manifest.displayName ?? plugin.name

  /** The full id of a sound or event this plugin adds, after checking what it gave. */
  function soundId(what: string, def: { id: string; title: string }) {
    if (!def || typeof def.id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(def.id)) throw new Error(`${what} needs an "id" of letters, digits, "-" and "_"`)
    if (typeof def.title !== 'string' || !def.title.trim()) throw new Error(`${what} "${def.id}" needs a "title"`)
    return fullId(def.id)
  }

  /** A source, or the id of a sound this plugin registered: as given, or as "<plugin>.<id>". */
  function ownClip(sound: SoundSource | (string & {})) {
    const own = typeof sound === 'string' ? (useSounds().sound(fullId(sound)) ?? (sound.startsWith(`${plugin.name}.`) ? useSounds().sound(sound) : null)) : null
    return own ? own.clip : toClip(sound as SoundSource, fileUrl)
  }

  const notifications = createNotifications({
    source: plugin.manifest.displayName ?? plugin.name,
    sounds: sounds.api,
    disposed: () => disposed,
    log: (level, message) => registry.addLog(plugin.name, level, message),
    guard,
  })

  const alerts = createAlerts({
    source: plugin.manifest.displayName ?? plugin.name,
    sounds: sounds.api,
    disposed: () => disposed,
    call<T>(what: string, fn: () => T) {
      let result: T | undefined
      guard(what, () => (result = fn()))()
      return result
    },
  })

  const declared = new Map(declaredSettings(plugin.manifest).settings.map((s) => [s.key, s]))
  const getSetting = (key: string, fallback?: unknown) => {
    const listed = declared.get(key)
    if (!listed) return useSettings().pluginValue<unknown>(plugin.name, key, fallback)
    const setting = useSettingOptions().apply(plugin.name, [listed])[0]!
    return settingValue(setting, useSettings().pluginValue<unknown>(plugin.name, key, undefined))
  }
  /** The settings whose options `setOptions` has replaced (once each, to put them back). */
  const replacedOptions = new Set<string>()

  /** `settings.store`: one store per name, written in batches (see settingsStore.ts). */
  const stores = new Map<string, StoreImpl<Record<string, unknown>> & { dispose(): void }>()
  function settingsStore(name: string, defaults: Record<string, unknown>) {
    if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,60}$/.test(name)) throw new Error('settings.store: the name is letters, digits, "-" and "_"')
    const known = stores.get(name)
    if (known) return known
    if (disposed) {
      log('warn')('the api was used after the plugin was unloaded; the store was not made')
      return createStore(`store.${name}`, defaults, { read: () => undefined, write: async () => {}, onExternal: () => nothing, setTimer: () => 0, clearTimer: () => {}, now: () => 0, warn: () => {} })
    }
    const key = `store.${name}`
    const made = createStore(key, defaults, {
      read: (k) => useSettings().pluginValue<unknown>(plugin.name, k, undefined),
      write: async (k, value) => void useSettings().setPluginValue(plugin.name, k, value),
      onExternal: (k, listener) => ({ dispose: useSettings().onPluginValueChange((p, changed) => void (p === plugin.name && changed === k && listener())) }),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
      now: () => Date.now(),
      warn: (m) => log('warn')(m),
    })
    stores.set(name, made)
    // Saves what's waiting when the plugin unloads.
    disposables.push({ dispose: () => made.dispose() })
    return made
  }
  const perf = createPerf(plugin.name, (m) => log('warn')(m), () => disposed)

  /** What `api.ui` and `api.app` need from here. */
  const scope: PluginScope = {
    plugin: plugin.name,
    track,
    guard,
    error: (what, e) => {
      pointerControl()?.releasePlugin(plugin.name, 'error')
      log('error')(`${what}:`, e)
    },
    warn: log('warn'),
    confinePointer(origin, rect) {
      if (!plugin.builtIn && !granted.has('pointer')) {
        throw new Error(`overlay.confinePointer needs "pointer" in the "permissions" list of ${plugin.name}/plugin.json`)
      }
      if (disposed) return null
      return pointerControl()?.confine({ plugin: plugin.name, origin, guard, warn: log('warn') }, rect) ?? null
    },
  }

  const listPlugins = (): PluginInfo[] =>
    registry.plugins.map(({ name, manifest, builtIn, state }) => {
      // plugin.json is written by hand: pass on only text.
      const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined)
      const version = text(manifest.version)
      const description = text(manifest.description)
      return { name, displayName: text(manifest.displayName) ?? name, ...(version ? { version } : {}), ...(description ? { description } : {}), builtIn, state }
    })

  const terminalHandle = ({ key, cwd, shell }: StartedTerminal): TerminalHandle => ({
    id: key,
    cwd,
    shell,
    async sendText(text) {
      const t = useTerminal()
      if (!t.isRunning(key)) throw new Error('that terminal has been closed, or its shell has exited')
      t.write(key, text)
    },
  })

  /** For `onDidOutput`, which "pty:read" alone allows: such a plugin can't type into them. */
  const readHandle = (started: StartedTerminal): TerminalHandle => {
    const handle = terminalHandle(started)
    if (plugin.builtIn || granted.has('pty')) return handle
    return {
      ...handle,
      sendText: async () => {
        throw new Error(`terminal.sendText needs "pty" in the "permissions" list of ${plugin.name}/plugin.json`)
      },
    }
  }

  /** The file in front. A new file that hasn't been saved has no path to give. */
  const activeFile = () => (useEditor().active?.untitled ? null : useEditor().activePath)

  /** The selection, unless its file is outside the open folder: "fs" doesn't reach there. */
  function selectionInProject() {
    const root = useWorkspace().root
    const selection = currentSelection()
    return selection && root && isInside(selection.path, root) ? { ...selection } : null
  }

  /** A plugin's claim on the margin, checked and made safe to call. */
  function margin(def: MarginDefinition): Omit<MarginEntry, 'id'> {
    if (!def || typeof def.onClick !== 'function') throw new Error('editor.registerMargin needs an "onClick" function')
    if (def.hint !== undefined && typeof def.hint !== 'string') throw new Error('editor.registerMargin: "hint" must be text')
    let extensions: string[] | null = null
    if (def.extensions !== undefined) {
      extensions = Array.isArray(def.extensions) ? def.extensions.map((x) => (typeof x === 'string' ? x.replace(/^\./, '').toLowerCase() : '')) : []
      if (!extensions.length || extensions.some((x) => !x || /[\\/]/.test(x))) {
        throw new Error('editor.registerMargin: "extensions" is a list like ["js"], or left out for every file')
      }
    }
    return { extensions, hint: Array.from(def.hint ?? '').slice(0, 2).join(''), onClick: guard('an editor margin click', def.onClick) }
  }

  /** Which files a decorator or completion source applies to, checked. */
  function textScope(what: string, def: { languages?: string[]; extensions?: string[] }): { languages: string[] | null; extensions: string[] | null } {
    const list = (value: unknown, name: string, clean: (s: string) => string) => {
      if (value === undefined) return null
      if (!Array.isArray(value) || !value.length || value.some((x) => typeof x !== 'string' || !clean(x) || /[\\/]/.test(x))) throw new Error(`${what}: "${name}" is a list of text like ["html"], or left out`)
      return (value as string[]).map(clean)
    }
    return { languages: list(def.languages, 'languages', (s) => s.trim()), extensions: list(def.extensions, 'extensions', (s) => s.replace(/^\./, '').toLowerCase()) }
  }

  /** A plugin's drawing on the text, checked, with its code made safe to call. */
  function textDecorator(def: TextDecoratorDefinition): Omit<DecoratorEntry, 'id'> {
    const what = 'editor.registerDecorator'
    if (!def || typeof def.id !== 'string' || !def.id.trim()) throw new Error(`${what} needs an "id"`)
    if (typeof def.decorate !== 'function') throw new Error(`${what} needs a "decorate" function that returns the marks`)
    if (def.scope !== undefined && def.scope !== 'viewport' && def.scope !== 'document') throw new Error(`${what}: "scope" is "viewport" or "document"`)
    let complained = false
    return {
      plugin: plugin.name,
      ...textScope(what, def),
      scope: def.scope ?? 'viewport',
      strikes: 0,
      off: false,
      what: `decorator "${def.id}"`,
      report: (message: string) => log('warn')(message),
      decorate(context) {
        try {
          const marks = def.decorate(context)
          if (!Array.isArray(marks)) throw new Error('decorate() must return a list of marks')
          return marks
        } catch (e) {
          // Once: this runs on every scroll and edit, and one mistake would fill the Console.
          if (!complained) log('error')(`decorator "${def.id}" failed (further failures are not logged until it is registered again):`, e)
          complained = true
          return []
        }
      },
    }
  }

  /** A plugin's name for folded blocks, checked, with its code made safe to call. */
  function foldLabel(def: FoldLabelDefinition): Omit<FoldLabelEntry, 'id'> {
    const what = 'editor.registerFoldLabel'
    if (!def || typeof def.id !== 'string' || !def.id.trim()) throw new Error(`${what} needs an "id"`)
    if (typeof def.label !== 'function') throw new Error(`${what} needs a "label" function`)
    let complained = false
    return {
      plugin: plugin.name,
      ...textScope(what, def),
      strikes: 0,
      off: false,
      what: `fold label "${def.id}"`,
      report: (message: string) => log('warn')(message),
      label(fold) {
        try {
          return def.label(fold) ?? null
        } catch (e) {
          if (!complained) log('error')(`fold label "${def.id}" failed (further failures are not logged until it is registered again):`, e)
          complained = true
          return null
        }
      },
    }
  }

  /** A plugin's suggestions, checked, with its code made safe to call. */
  function completionSource(def: CompletionSourceDefinition): Omit<CompleterEntry, 'id'> {
    const what = 'editor.registerCompletionSource'
    if (!def || typeof def.id !== 'string' || !def.id.trim()) throw new Error(`${what} needs an "id"`)
    if (typeof def.complete !== 'function') throw new Error(`${what} needs a "complete" function`)
    let complained = false
    return {
      plugin: plugin.name,
      ...textScope(what, def),
      async complete(request) {
        try {
          return (await def.complete(request)) ?? null
        } catch (e) {
          if (!complained) log('error')(`completion source "${def.id}" failed (further failures are not logged until it is registered again):`, e)
          complained = true
          return null
        }
      },
    }
  }

  /** `api.debug`: the debugger's own functions (see debugApi.ts), behind the "debug" permission. The breakpoints are a part of their own, so each of theirs refuses too. */
  function debugApi(): DebugApi {
    const made = createDebugApi({
      plugin: plugin.name,
      projectPath,
      register,
      listen,
      guard,
      log: (level, ...parts) => log(level)(...parts),
    })
    return {
      ...needs('debug', 'debug', made.main),
      breakpoints: needs('debug', 'debug.breakpoints', made.breakpoints),
    } as DebugApi
  }

  /** A plugin's tooltip for text, checked, with its code made safe to call. */
  function hoverProvider(def: HoverProviderDefinition): Omit<HoverEntry, 'id'> {
    const what = 'editor.registerHoverProvider'
    if (!def || typeof def.id !== 'string' || !def.id.trim()) throw new Error(`${what} needs an "id"`)
    if (typeof def.hover !== 'function') throw new Error(`${what} needs a "hover" function`)
    let complained = false
    return {
      plugin: plugin.name,
      ...textScope(what, def),
      async hover(context) {
        try {
          return (await def.hover(context)) ?? null
        } catch (e) {
          if (!complained) log('error')(`hover provider "${def.id}" failed (further failures are not logged until it is registered again):`, e)
          complained = true
          return null
        }
      },
    }
  }

  /** A plugin's language server, checked, with what it calls made safe: the editor never sees a throw from the plugin's code. */
  function languageServer(def: LanguageServerDefinition): RegisteredServer {
    const what = `editor.registerLanguageServer`
    if (!def || typeof def.id !== 'string' || !def.id.trim()) throw new Error(`${what} needs an "id"`)
    if (typeof def.name !== 'string' || !def.name.trim()) throw new Error(`the language server "${def.id}" needs a "name"`)
    if (!Array.isArray(def.languages) || !def.languages.length || def.languages.some((l) => typeof l !== 'string' || !l)) throw new Error(`the language server "${def.id}" needs "languages", like ["ruby"]`)
    if (typeof def.start !== 'function') throw new Error(`the language server "${def.id}" needs a "start" function that returns its program`)
    if (def.rootMarkers !== undefined && (!Array.isArray(def.rootMarkers) || def.rootMarkers.some((m) => typeof m !== 'string' || !m || /[\/]/.test(m)))) throw new Error(`${what}: "rootMarkers" is a list of file names like ["Gemfile"]`)
    const id = `${plugin.name}:${def.id}`
    /** Another server's full id: a bare one is this plugin's own. */
    const sibling = (other: string) => (other.includes(':') ? other : `${plugin.name}:${other}`)
    return {
      plugin: plugin.name,
      id,
      name: def.name,
      languages: [...def.languages],
      rootMarkers: def.rootMarkers ? [...def.rootMarkers] : [],
      accepts: def.accepts ? (path) => { try { return def.accepts!(path) !== false } catch (e) { log('error')(`language server "${def.id}" accepts():`, e); return false } } : undefined,
      languageId: def.languageId ? (path, language) => { try { return def.languageId!(path, language) || language } catch { return language } } : undefined,
      initializationOptions: def.initializationOptions ? async (context) => { try { return await def.initializationOptions!(context) } catch (e) { log('error')(`language server "${def.id}" initializationOptions():`, e); return undefined } } : undefined,
      alsoOpenIn: def.alsoOpenIn?.map(sibling),
      forwardTsserverTo: def.forwardTsserverTo ? sibling(def.forwardTsserverTo) : undefined,
      async start(context) {
        // A throw (a missing permission, a program that is not installed) is the plugin's: shown in its Console, and the editor goes on without the server.
        const job = await def.start(context)
        if (!job || typeof job.write !== 'function' || typeof job.onOutput !== 'function') throw new Error(`the language server "${def.id}": start() must return the program from api.programs.spawn`)
        return jobTransport(job)
      },
    }
  }

  /** A plugin's file viewer, made safe to call: what it throws is shown and logged. */
  function fileViewer(def: FileViewerDefinition): Omit<FileViewerEntry, 'id'> {
    if (!def || typeof def.id !== 'string' || !def.id) throw new Error('editor.registerViewer needs an "id"')
    if (typeof def.title !== 'string' || !def.title.trim()) throw new Error(`the file viewer "${def.id}" needs a "title"`)
    if (typeof def.mount !== 'function') throw new Error(`the file viewer "${def.id}" needs a "mount" function`)
    const extensions = Array.isArray(def.extensions) ? def.extensions.map((x) => (typeof x === 'string' ? x.replace(/^\./, '').toLowerCase() : '')) : []
    if (!extensions.length || extensions.some((x) => !x || /[\\/]/.test(x))) {
      throw new Error(`the file viewer "${def.id}" needs "extensions", like ["csv"]`)
    }
    return {
      plugin: plugin.name,
      title: def.title,
      extensions,
      mount(el, file) {
        let cleanup: unknown
        const failed = (e: unknown) => {
          log('error')(`file viewer "${def.id}" failed to show ${file.path}:`, e)
          el.textContent = `This view failed: ${e instanceof Error ? e.message : String(e)}`
        }
        try {
          cleanup = def.mount(el, {
            path: file.path,
            onDidChange: (listener) => file.onDidChange(guard(`a file viewer's onDidChange listener`, listener)),
          })
          if (cleanup instanceof Promise) cleanup.catch(failed)
        } catch (e) {
          failed(e)
        }
        return () => {
          if (typeof cleanup === 'function') guard("a file viewer's cleanup", cleanup as () => void)()
          el.replaceChildren()
        }
      },
    }
  }

  /** A theme handle that does nothing, for calls made after unload. */
  const noTheme: ThemeHandle = { ...nothing, set: () => {} }

  const api: TinkrApi = {
    version: 1,
    plugin: { name: plugin.name, dir: plugin.dir, manifest: plugin.manifest, url: fileUrl },

    panels: {
      register: (def) => register(() => registry.registerPanel(plugin.name, fullId(def.id), def, fileUrl, !plugin.builtIn)),
    },

    slashCommands: {
      register(def) {
        if (def.prompt && !plugin.builtIn && !granted.has('agent')) {
          throw new Error(`a slash command with "prompt" sends to Claude: it needs "agent" in the "permissions" list of ${plugin.name}/plugin.json`)
        }
        const run = def.run
        const wrapped = {
          ...def,
          // The error goes to the chat (the command's output) and, from here, to the Console under the plugin's name.
          ...(run
            ? {
                run: async (args: string, ctx: SlashContext) => {
                  try {
                    return await run.call(def, args, ctx)
                  } catch (e) {
                    log('error')(`slash command "/${def.name}" failed:`, e)
                    throw e
                  }
                },
              }
            : {}),
        }
        // Only Tinkr's own commands can say that other plugins may run them.
        if (!plugin.builtIn) delete wrapped.pluginAccess
        return register(() => useSlash().register(plugin.name, plugin.builtIn, wrapped))
      },
      run: runCommand,
    },

    usage: needs('usage', 'usage', { ...usage }),

    projects: {
      // Apart from the rest: the files hold what the user wrote down, so they are asked about on their own.
      ...needs('projects:files', 'projects', {
        files: (projectId: string) => chatProjectFileNames(projectId),
        readFile: (projectId: string, name: string) => readChatProjectFile(projectId, name),
      }),
      ...needs('projects', 'projects', {
      list: () => projectSummaries(),
      onDidChange(listener: (projects: ProjectSummary[]) => void) {
        const tell = guard('a projects.onDidChange listener', listener)
        return listen(() => watch(() => JSON.stringify(projectSummaries()), () => tell(projectSummaries())))
      },
      registerSection(section: ProjectSection) {
        const mount = guard('a project section', (el: HTMLElement, project: { id: string; name: string }) => section.mount(el, project))
        const entry = {
          key: fullId(section.id),
          section,
          mount: (el: HTMLElement, project: { id: string; name: string }) => {
            const cleanup = mount(el, project)
            return () => {
              if (typeof cleanup === 'function') guard("a project section's cleanup", cleanup)()
              el.replaceChildren()
            }
          },
        }
        return register(() => {
          useProjectSections().add(entry)
          return { dispose: () => useProjectSections().remove(entry) }
        })
      },
      }),
    },

    memory: needs('memory:read', 'memory', {
      async search(query?: string, limit?: number, options?: MemorySearchOptions) {
        const store = useMemory()
        if (!store.loaded) await store.refresh()
        const id = options?.chatProject
        let project: MemoryEntry[] = []
        if (id !== undefined) {
          // The permission names the project, so it is checked before anything is looked up (which would say whether the project exists).
          if (typeof id !== 'string' || !isChatProjectId(id)) throw new Error('api.memory.search: chatProject must be the id of a chat project')
          if (!plugin.builtIn && !granted.has(`memory:project:${id}`)) {
            throw new Error(`api.memory.search for the chat project "${id}" needs "memory:project:${id}" in the "permissions" list of ${plugin.name}/plugin.json`)
          }
          if (!chatProjects.get(id)) throw new Error(`api.memory.search: there is no chat project "${id}"`)
          project = await store.listChatProjectMemories(id)
        }
        return searchMemory(store.groups, query ?? '', limit, project)
      },
    }),

    tasks: needs('tasks', 'tasks', {
      list: () => taskSummaries(useChat().taskSources()),
      onDidChange(listener: (tasks: TaskSummary[]) => void) {
        const tell = guard('a tasks.onDidChange listener', listener)
        // Only what appears, leaves or changes state: not every token count.
        const state = () => JSON.stringify(taskSummaries(useChat().taskSources()).map((t) => [t.id, t.status, t.background]).sort())
        return listen(() => watch(state, () => tell(taskSummaries(useChat().taskSources()))))
      },
      // Each of these needs a permission of its own, on top of "tasks".
      ...needs('tasks:steps', 'tasks', {
        steps: (taskId: string) => taskSteps(useChat().taskSources(), taskId),
        onDidStep(listener: (event: TaskStepEvent) => void) {
          const tell = guard('a tasks.onDidStep listener', listener)
          return listen(() => useChat().onTaskStep((taskId, step) => tell({ taskId, step: taskStep(step) })))
        },
      }),
      ...needs('tasks:stop', 'tasks', {
        stop: (taskId: string) => useChat().stopTaskFor(taskId),
      }),
      ...needs('tasks:send', 'tasks', {
        send: (taskId: string, text: string) => useChat().sendToTask(taskId, text, plugin.name),
      }),
    }),

    pointer: {
      // Not behind the permission check: it's how a plugin finds out what it can do.
      available: () => (plugin.builtIn || granted.has('pointer')) && !!pointerControl()?.supported,
      ...needs('pointer', 'pointer', {
        async moveTo(target: Parameters<TinkrApi['pointer']['moveTo']>[0]) {
          if (disposed) return
          const control = pointerControl()
          if (!control) throw new Error("the pointer isn't ready yet")
          await control.move(target)
        },
      }),
    },

    commands: {
      register: (def) => register(() => registry.registerCommand(plugin.name, fullId(def.id), def)),
      execute: async (id, ...args) => {
        // The open folder is what "fs" is limited to: a plugin doesn't move it by itself.
        if (!plugin.builtIn && !(await mayExecute(displayName, id, args))) return
        return registry.executeCommand(id, ...args)
      },
    },

    actions: {
      register: (def) => {
        // They are told the address and title of the page, like `api.browser.state()`.
        if (String(def.slot).startsWith('browser.') && !plugin.builtIn && !granted.has('browser'))
          throw new Error(`the "${def.slot}" slot needs the "browser" permission in plugin.json`)
        // These are told what a chat says: a message's text, a chat's title.
        if ((def.slot === 'chat.message.menu' || def.slot === 'chat.list.menu') && !plugin.builtIn && !granted.has('agent'))
          throw new Error(`the "${def.slot}" slot needs the "agent" permission in plugin.json`)
        return register(() => registry.registerAction(plugin.name, fullId(def.id), def, fileUrl))
      },
    },

    browser: {
      // Not behind the permission check: it's how a plugin finds out what it can do.
      supported: () => !!useBrowser().supported,
      ...needs('browser', 'browser', {
        async open(url: string) {
          if (disposed) return
          if (!useBrowser().supported) throw new Error("the browser isn't available on this system")
          await useBrowser().show(url)
        },
        back: () => useBrowser().action('back'),
        forward: () => useBrowser().action('forward'),
        reload: () => useBrowser().action('reload'),
        state: () => browserState(),
        onDidChange(listener: (state: BrowserState) => void) {
          return listen(() => watch(() => JSON.stringify(browserState()), guard('a browser.onDidChange listener', () => listener(browserState()))))
        },
      }),
    },

    capture: {
      // Not behind the permission check: it's how a plugin finds out what it can do.
      supported: () => captureSupported(),
      ...needs('capture', 'capture', { pickWindow: pickCapture }),
    },

    layout: {
      show: (id) => useLayout().show(id),
      hide: (id) => useLayout().hide(id),
      toggle: (id) => useLayout().toggle(id),
      float: (id, { scope = 'chat', chatId, width, height } = {}) => {
        const conv = chatId === undefined ? undefined : useChat().openChatBy(chatId)
        if (chatId !== undefined && !conv) return false
        return useLayout().float(id, scope, { width, height, ...(conv ? { chat: { key: conv.key, sessionId: conv.sessionId } } : {}) })
      },
      dock: (id) => useLayout().dock(id),
      isFloating: (id) => !!useLayout().floatOf(id),
      group: (id, other, side) => useLayout().groupWith(id, other, side),
      ungroup: (id) => {
        const group = useLayout().groupOfPanel(id)
        if (group) useLayout().ungroup(group)
      },
      groupOf: (id) => {
        const layout = useLayout()
        const group = layout.groupOfPanel(id)
        return (group && layout.view()?.groups.find((g) => g.id === group)?.panels) || null
      },
      registerPreset: (p) => register(() => registry.registerPreset(plugin.name, `plugin:${fullId(p.id)}`, p.name, p.layout)),
    },

    themes: {
      register(def) {
        const handle = track(() => registry.registerTheme(plugin.name, fullId(def.id), def, fileUrl), noTheme)
        return {
          dispose: () => handle.dispose(),
          set(next) {
            if (next.id !== def.id) throw new Error(`set() can't change a theme's id (from "${def.id}" to "${next.id}"); register another theme`)
            handle.set(next)
          },
        }
      },
      // Safe mode shows the System theme whatever is chosen.
      current: () => (registry.safeMode ? 'system' : useAppearance().theme.id),
      override: (tokens) => track(() => usePluginStyles().addOverride(plugin.name, tokens), { ...nothing, set: () => {} }),
      token: (name) => cssColor(tokenName(name)),
      // The appearance store's `revision` grows after each time the look is applied.
      onDidChange: (listener) => listen(() => watch(() => useAppearance().revision, guard('a themes.onDidChange listener', () => listener()))),
    },

    fileIcons: {
      register: (set) => register(() => registry.registerFileIcons(plugin.name, set, fileUrl)),
    },

    icons: {
      register: (set) => register(() => registry.registerIcons(plugin.name, set)),
    },

    styles: {
      add: (css) => track(() => usePluginStyles().addSheet(plugin.name, css), { ...nothing, set: () => {} }),
    },

    components: components.api,
    skins: createSkinsApi({
      plugin: plugin.name,
      registry: skinRegistry,
      has: (p) => !!plugin.builtIn || granted.has(p),
      register,
      listen,
      url: (css) => themeCssUrls(css, fileUrl),
      choose: (target, id) => useAppearance().setSkin(target, id),
      log: (level, message) => log(level)(message),
    }),
    perf,

    ui: needs('ui', 'ui', { ...createUiApi(scope) }),

    chat: needs('ui', 'chat', {
      registerBlock(def: ReplyBlockDefinition) {
        // Telling Claude something is a power over it, like offering it a tool.
        if ((def.claude || def.help) && !plugin.builtIn && !granted.has('agent:tools')) {
          throw new Error(`api.chat.registerBlock with "claude" or "help" needs "agent:tools" in the "permissions" list of ${plugin.name}/plugin.json`)
        }
        return register(() => registerBlock(plugin.name, !!plugin.builtIn, def))
      },
      registerLayout(def: LayoutDefinition) {
        if (def?.claude && !plugin.builtIn && !granted.has('agent:tools')) {
          throw new Error(`api.chat.registerLayout with "claude" needs "agent:tools" in the "permissions" list of ${plugin.name}/plugin.json`)
        }
        return register(() => registerLayout(plugin.name, !!plugin.builtIn, def))
      },
      onReplyTree: (hook: Parameters<ChatApi['onReplyTree']>[0]) => register(() => addReplyTreeHook(plugin.name, hook)),
      registerInline(def: InlineDefinition) {
        if (def?.claude && !plugin.builtIn && !granted.has('agent:tools')) {
          throw new Error(`api.chat.registerInline with "claude" needs "agent:tools" in the "permissions" list of ${plugin.name}/plugin.json`)
        }
        return register(() => registerInline(plugin.name, def))
      },
      registerChartType: (def: ChartTypeDefinition) => register(() => registerChartType(plugin.name, def)),
      render(el: HTMLElement, markdown: string, options?: ReplyRenderOptions): ReplyRender {
        let drawn: ReplyRender | null = null
        const held = register(() => {
          const files = !!plugin.builtIn || granted.has('fs')
          drawn = renderReply({ plugin: plugin.name, files, failed: (e) => log('error')('a chat.render onEvent listener failed:', e) }, el, markdown, options)
          return { dispose: drawn.dispose }
        })
        return { update: (next, change) => drawn?.update(next, change), dispose: () => held.dispose() }
      },
      registerCardTemplate: (manifest: Record<string, unknown>, html: string) => register(() => registerPluginTemplate(plugin.name, manifest, html)),
      registerDataSource: (def: DataSourceDefinition) =>
        register(() => {
          if (typeof def?.load !== 'function') throw new Error('api.chat.registerDataSource takes { name, load(rest) }')
          return { dispose: addSource(def.name, { plugin: plugin.name, load: (rest) => def.load(rest) }) }
        }),
    }),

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
        readBytes: async (path: string) => fs.readBytes(projectPath(path)),
        writeBytes: async (path: string, bytes: Uint8Array) => fs.writeBytes(projectPath(path), bytes),
        createDir: async (path: string) => fs.ensureDir(projectPath(path)),
        remove: async (path: string) => fs.remove(entryPath(path)),
        rename: async (from: string, to: string) => fs.rename(entryPath(from), entryPath(to)),
      }),
    },

    // No permission: a folder of the plugin's own, and a file the user picks themselves.
    data: createDataApi(plugin.name, fs, (listener, start) => {
      const tell = guard('a data.onDidChange listener', listener)
      return listen(() => start(tell))
    }),
    files: { save: (options) => saveFileAs(fs, options, plugin.name), open: (options) => openFiles(plugin.name, fs, options) },

    editor: {
      open: async (path, options) => {
        const line = options?.line
        if (line !== undefined && !(Number.isInteger(line) && line >= 1)) throw new Error('editor.open: "line" is a whole number, 1 or more')
        await useEditor().open(projectPath(path), line ?? null)
      },
      activePath: activeFile,
      cursor() {
        const root = useWorkspace().root
        const at = currentCursor()
        return at && root && isInside(at.path, root) ? at : null
      },
      onDidChangeActive(listener) {
        const tell = guard('an editor.onDidChangeActive listener', listener)
        return listen(() => watch(activeFile, (path) => tell(path)))
      },
      // These give what a file says, so they need what reading one needs.
      ...needs('fs', 'editor', {
        selection: selectionInProject,
        onDidChangeSelection(listener: (selection: SelectionInfo | null) => void) {
          const tell = guard('an editor.onDidChangeSelection listener', listener)
          return listen(() => {
            let last = JSON.stringify(selectionInProject())
            return onSelectionMaybeChanged(() => {
              const now = selectionInProject()
              const text = JSON.stringify(now)
              if (text === last) return
              last = text
              tell(now)
            })
          })
        },
        text(path: string) {
          const absolute = projectPath(path)
          const tab = useEditor().tabs.find((t) => samePath(t.path, absolute))
          return tab && !tab.unsupported ? tab.text : null
        },
      }),
      ...needs('ui', 'editor', {
        decorate(path: string, decorations: LineDecoration[]): DecorationHandle {
          const absolute = projectPath(path)
          // A click handler is the plugin's code: its errors are the plugin's, in the Console.
          const checked = (given: LineDecoration[]) =>
            checkDecorations(given).map((d) => (d.onGutterClick ? { ...d, onGutterClick: guard('an editor mark click', d.onGutterClick) } : d))
          const list = checked(decorations)
          const nothingMade = { ...nothing, set: () => {}, get: () => list, onMove: () => nothing }
          const made = track(() => useEditorExtras().addDecorations(absolute, list), nothingMade)
          return {
            dispose: () => made.dispose(),
            set: (next) => made.set(checked(next)),
            get: () => made.get().map((d) => ({ ...d })),
            onDidMove(listener) {
              const tell = guard('a decorations onDidMove listener', listener)
              return made.onMove((moved) => tell(moved.map((d) => ({ ...d }))))
            },
          }
        },
        registerMargin: (def: MarginDefinition) => register(() => useEditorExtras().addMargin(margin(def))),
        registerViewer: (viewer: FileViewerDefinition) => register(() => useEditorExtras().addViewer(fileViewer(viewer))),
        setDiagnostics(path: string, problems: EditorProblem[]) {
          if (!Array.isArray(problems)) throw new Error('editor.setDiagnostics needs a list of problems')
          const file = projectPath(path)
          const manager = lspManager()
          if (!manager) return
          const levels = { error: 1, warning: 2, info: 3, hint: 4 } as const
          const list = problems.slice(0, 500).map((p) => ({
            range: { start: { line: Math.max(0, (p.line | 0) - 1), character: Math.max(0, (p.column ?? 1) - 1) }, end: { line: Math.max(0, ((p.endLine ?? p.line) | 0) - 1), character: p.endColumn !== undefined ? Math.max(0, p.endColumn - 1) : Math.max(0, (p.column ?? 1) - 1) } },
            message: String(p.message ?? ''),
            severity: levels[p.severity ?? 'error'] ?? 1,
            source: p.source ?? plugin.name,
          }))
          manager.setExternalDiagnostics(plugin.name, file, list)
          // Gone when the plugin unloads.
          if (list.length) register(() => ({ dispose: () => lspManager()?.setExternalDiagnostics(plugin.name, file, []) }))
        },
        registerDecorator(decorator: TextDecoratorDefinition): TextDecoratorHandle {
          let handle: { refresh(): void; dispose(): void } | null = null
          register(() => {
            handle = useEditorExtras().addDecorator(textDecorator(decorator))
            return { dispose: () => handle?.dispose() }
          })
          return { refresh: () => handle?.refresh(), dispose: () => handle?.dispose() }
        },
        registerFoldLabel: (label: FoldLabelDefinition) => register(() => useEditorExtras().addFoldLabel(foldLabel(label))),
        registerCompletionSource: (source: CompletionSourceDefinition) => register(() => useEditorExtras().addCompleter(completionSource(source))),
        registerHoverProvider: (provider: HoverProviderDefinition) => register(() => useEditorExtras().addHover(hoverProvider(provider))),
        registerLanguageServer: (server: LanguageServerDefinition) => register(() => useLanguageServers().add(languageServer(server))),
      }),
    },

    agent: {
      ...needs('agent', 'agent', {
        ...agentChats({
          listen,
          guard,
          // The same question as running "chat.openIn": it moves what "fs" reaches.
          mayOpen: async (folder, sessionId) => plugin.builtIn || mayExecute(displayName, 'chat.openIn', [folder, sessionId]),
        }),
        // Not the user's own message, so `app.onDidSendMessage` isn't told: no loops.
        send: (text: string, options?: { chatId?: string }) =>
          options?.chatId === undefined ? useChat().send(text, { byUser: false }) : useChat().sendToChat(String(options.chatId), String(text)),
        setDraft: (text: string) => useChat().setDraft(text),
        insertText: (text: string) => useChat().insertDraft(String(text).slice(0, 20000)),
        registerCompletion: (completion: CompletionDefinition) =>
          register(() => {
            // `suggest` runs while the user types: completions.ts catches a mistake in it.
            const off = registerCompletion(plugin.name, completion)
            return { dispose: off }
          }),
        async attach(picture: Blob, name = 'picture.png') {
          if (!(picture instanceof Blob) || !picture.type.startsWith('image/')) throw new Error('agent.attach takes a picture as a Blob (what canvas.toBlob gives)')
          return !!(await useChat().putAttachment(new File([picture], name.slice(0, 120), { type: picture.type })))
        },
        addReference(ref: { path: string; fromLine: number; toLine: number; text: string; purpose?: 'question' | 'change' }) {
          const root = useWorkspace().root
          useChat().addRef({ ...ref, purpose: ref.purpose ?? 'question', relPath: relativeTo(root, ref.path).replaceAll('\\', '/') })
        },
        busy: () => useChat().busy,
        onDidReceive(listener: (e: AgentReply) => void) {
          const tell = guard('an agent.onDidReceive listener', listener)
          return listen(() =>
            useChat().onAgentEvent((e: AgentEvent) => {
              if (e.type !== 'text' && e.type !== 'turnFinished') return
              const from = { ...useChat().turnChat(e.turnId), turnId: e.turnId }
              if (e.type === 'text') tell({ ...from, type: 'text', text: e.text })
              else tell({ ...from, type: 'done', outcome: e.outcome })
            }),
          )
        },
      }),
      // No permission string: the user is asked about each task in plugin.json's "backgroundTasks".
      background: backgroundApi(plugin.name, plugin.manifest, () => disposed),
      // Apart from the rest: a plugin offering tools needn't read the conversation.
      ...needs('agent:tools', 'agent', {
        registerTool: (definition: ClaudeToolDefinition) => register(() => registerClaudeTool(plugin.name, definition)),
        registerJobTools: (definition: JobToolsDefinition) => register(() => registerJobTools(definition, (tool) => registerClaudeTool(plugin.name, tool))),
      }),
    },

    terminal: {
      ...needs('pty', 'terminal', {
        async create() {
          const root = useWorkspace().root
          if (!root) throw new Error('no folder is open')
          const t = useTerminal()
          return terminalHandle(await t.whenStarted(t.create(root)))
        },
        async sendText(text: string) {
          const t = useTerminal()
          if (t.activeKey === null) throw new Error('no terminal is open')
          t.write(t.activeKey, text)
        },
        onDidStart(listener: (terminal: TerminalHandle) => void) {
          const tell = guard('a terminal.onDidStart listener', listener)
          return listen(() => useTerminal().onDidStart((started) => tell(terminalHandle(started))))
        },
        list: () => useTerminal().running().map(terminalHandle),
        onDidExit(listener: (terminal: TerminalHandle, code: number | null) => void) {
          const tell = guard('a terminal.onDidExit listener', listener)
          return listen(() => useTerminal().onDidExit((ended, code) => tell(terminalHandle(ended), code)))
        },
      }),
      // Apart from "pty": reading everything printed is asked about on its own.
      ...needs('pty:read', 'terminal', {
        onDidOutput(listener: (terminal: TerminalHandle, data: string) => void) {
          const tell = guard('a terminal.onDidOutput listener', listener)
          return listen(() => useTerminal().onDidOutput((from, text) => tell(readHandle(from), text)))
        },
        registerLinks(links: TerminalLinkDefinition) {
          const onClick = guard('a terminal.registerLinks onClick', links?.onClick)
          return register(() => ({ dispose: registerTerminalLinks(plugin.name, { ...links, onClick }) }))
        },
      }),
      // Apart from the rest: it has its own permission, which the user is asked about.
      ...needs('pty:startup', 'terminal', {
        registerStartup(startup: TerminalStartup) {
          if (!startup || typeof startup !== 'object') throw new Error('registerStartup takes { powershell?, sh?, env? }')
          const ps1 = startup.powershell === undefined ? null : startupScript(plugin.dir, startup.powershell, 'powershell')
          const sh = startup.sh === undefined ? null : startupScript(plugin.dir, startup.sh, 'sh')
          const env = startupEnv(startup.env)
          return register(() => {
            const added = useTerminal().addStartup(plugin.name, { scripts: [ps1, sh].filter((s) => s !== null), env })
            // A script holds up the prompt: the Console says whose it is.
            if (ps1) log('info')(`runs ${startup.powershell} in new PowerShell terminals`)
            if (sh) log('info')(`runs ${startup.sh} in new terminals on Linux and macOS`)
            return added
          })
        },
      }),
    },

    plugins: {
      list: listPlugins,
      // Compared as text, so only a change a plugin can see counts.
      onDidChange: (listener) => listen(() => watch(() => JSON.stringify(listPlugins()), guard('a plugins.onDidChange listener', () => listener()))),
    },

    programs: {
      run: runProgram,
      // Since 3.0.0: programs that stream their output (programJobs.ts).
      ...createSpawnApi({ plugin: plugin.name, runner, checkProgram, folder: projectPath, register, guard, warn: log('warn'), gone: () => disposed }),
    },

    dependencies: {
      get(name) {
        if (!plugin.dependency) throw new Error(`api.dependencies.get("${name}"): ${plugin.name} lists no dependencies`)
        return plugin.dependency(name)
      },
    },

    settings: {
      get: getSetting as SettingsApi['get'],
      store: ((name: string, defaults: Record<string, unknown>) => settingsStore(name, defaults)) as unknown as SettingsApi['store'],
      set: async (key, value) => useSettings().setPluginValue(plugin.name, key, value),
      setOptions(key, options) {
        if (declared.get(key)?.type !== 'select') throw new Error(`settings.setOptions: plugin.json lists no "select" setting called "${key}"`)
        const choices = checkOptions(options)
        if (!replacedOptions.has(key)) {
          register(() => {
            replacedOptions.add(key)
            return { dispose: () => useSettingOptions().set(plugin.name, key, null) }
          })
        }
        if (!disposed) useSettingOptions().set(plugin.name, key, choices)
      },
      onDidChange: (listener) =>
        listen(() => useSettings().onPluginValueChange((p, key) => {
          // A listener that throws mustn't stop the change, or the other listeners.
          if (p === plugin.name) guard(`settings listener for "${key}"`, listener)(key)
        })),
    },

    notifications: notifications.api,
    alerts: alerts.api,
    debug: debugApi(),
    palette: needs('ui', 'palette', {
      registerSource(def: PaletteSourceDefinition) {
        if (!def || typeof def.id !== 'string' || !def.id.trim()) throw new Error('palette.registerSource needs an "id"')
        if (typeof def.title !== 'string' || !def.title.trim()) throw new Error(`the palette source "${def.id}" needs a "title"`)
        if (typeof def.search !== 'function' || typeof def.run !== 'function') throw new Error(`the palette source "${def.id}" needs "search" and "run" functions`)
        if (def.prefix !== undefined && typeof def.prefix !== 'string') throw new Error(`the palette source "${def.id}": "prefix" is text`)
        return register(() =>
          usePaletteSources().add({
            plugin: plugin.name,
            title: def.title,
            prefix: def.prefix ?? '',
            async search(query) {
              try {
                return await def.search(query)
              } catch (e) {
                log('error')(`palette source "${def.id}" search failed:`, e)
                return []
              }
            },
            run: async (item) => {
              try {
                await def.run(item)
              } catch (e) {
                log('error')(`palette source "${def.id}" run failed:`, e)
              }
            },
          }),
        )
      },
    }),
    sounds: {
      play(source, options) {
        if (!disposed) return sounds.api.play(source, options)
        log('warn')('the api was used after the plugin was unloaded; no sound was played')
        return silentSound()
      },
      register(def) {
        const id = soundId('a sound', def)
        // These mean something else where a sound is named.
        if (def.id === 'default' || Object.hasOwn(BUILT_IN_SOUNDS, def.id)) throw new Error(`a sound can't have the id "${def.id}": Tinkr uses it`)
        const clip = toClip(def.source, fileUrl)
        return register(() => useSounds().addSound({ id, title: def.title, from: displayName, clip }))
      },
      registerEvent(def) {
        const id = soundId('a sound event', def)
        if (isBuiltInEvent(def.id)) throw new Error(`a sound event can't have the id "${def.id}": Tinkr uses it`)
        const clip = ownClip(def.sound)
        const description = def.description ? { description: def.description } : {}
        let added: Disposable | null = null
        const handle = register(() => {
          const entry = useSounds().addEvent({ id, title: def.title, ...description, from: displayName, clip, defaultOn: def.defaultOn ?? true })
          added = {
            dispose() {
              added = null
              entry.dispose()
            },
          }
          return added
        })
        const event: SoundEvent = {
          // Nothing once it has been disposed, or if the plugin was already unloaded.
          play: (options) => (added ? playEvent(id, sounds, { onScreen: options?.onScreen ?? true }) : silentSound()),
          dispose: () => handle.dispose(),
        }
        return event
      },
      setEventSound(event, sound) {
        if (!isBuiltInEvent(event)) throw new Error(`setEventSound: there's no built-in sound event "${event}"`)
        const clip = ownClip(sound)
        return register(() => useSounds().addOverride({ event, plugin: plugin.name, from: displayName, clip }))
      },
    },
    log: { info: log('info'), warn: log('warn'), error: log('error') },
  }

  function disposeAll() {
    disposed = true
    pointerControl()?.releasePlugin(plugin.name, 'unloaded')
    removeClaudeTools(plugin.name)
    for (const session of [...captures]) session.stop()
    cancelRuns(plugin.name)
    components.disposeLive()
    forgetPerf(plugin.name)
    sounds.stopAll()
    notifications.close()
    alerts.close()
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
