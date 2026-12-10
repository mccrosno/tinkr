// Builds the `TinkrApi` object a plugin's `activate` receives. Each plugin gets its own:
// ids it registers are prefixed with its name (built-ins keep bare ids), everything it
// registers is tracked so unloading removes it, and the "agent", "agent:tools", "tasks", "fs", "pty",
// "pty:startup", "ui", "pointer" and "run:<program>" parts only work if plugin.json asks for them.

import { watch } from 'vue'
import type { AgentEvent } from '../agent/types'
import { prefs } from '../app/preferences'
import { projectSummaries } from '../app/chatProjects'
import { taskSummaries } from '../app/tasksTool'
import { useProjectSections } from '../stores/projectSections'
import { registerBlock } from '../chat/blocks/registry'
import { registerChartType } from '../chat/blocks/chartTypes'
import { registerSkin } from '../chat/blocks/skins'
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
import { joinPath, relativeTo, samePath, tauriFs, type FileSystem } from '../workspace/fs'
import { createAlerts } from './alerts'
import { isAgentId } from '@shared/agents'
import { agentReport } from './agentUsage'
import type { AgentReply, BrowserState, CaptureSession, ClaudeToolDefinition, Disposable, Permission, PluginDependency, PluginInfo, PluginManifest, ProgramsApi, SkinDefinition, ChartTypeDefinition, DataSourceDefinition,
  ReplyBlockDefinition, SettingsApi, SoundEvent, SoundSource, SlashContext, ProjectSection, ProjectSummary, TaskSummary,TerminalHandle, TerminalStartup, ThemeHandle, TinkrApi, UsageApi } from './api'
import { backgroundApi, cancelRuns } from './backgroundTasks'
import { registerClaudeTool, removeClaudeTools } from './claudeTools'
import { createDataApi, saveFileAs } from './pluginFiles'
import { createNotifications } from './notifications'
import { tauriRunner, type ProgramRunner } from './programs'
import { declaredSettings, settingValue } from './settingsSchema'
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

/** Is `path` the folder `root` or inside it? Either slash, any case on Windows (like `samePath`). */
function isInside(path: string, root: string) {
  return samePath(path, root) || relativeTo(root, path) !== path
}

/** The part of the Browser panel's state plugins see. */
function browserState(): BrowserState {
  const { url, title, loading } = useBrowser()
  return { url, title, loading }
}

export function createApi(
  plugin: PluginIdentity,
  fs: FileSystem = tauriFs,
  runner: ProgramRunner = tauriRunner,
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
  const listen = (subscribe: () => () => void) => register(() => ({ dispose: subscribe() }))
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

  /** A source, or the id of a sound this plugin registered. */
  function ownClip(sound: SoundSource | (string & {})) {
    const own = typeof sound === 'string' ? useSounds().sound(fullId(sound)) : null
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
    const setting = declared.get(key)
    if (!setting) return useSettings().pluginValue<unknown>(plugin.name, key, fallback)
    return settingValue(setting, useSettings().pluginValue<unknown>(plugin.name, key, undefined))
  }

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

  /** A theme handle that does nothing, for calls made after unload. */
  const noTheme: ThemeHandle = { ...nothing, set: () => {} }

  const api: TinkrApi = {
    version: 1,
    plugin: { name: plugin.name, dir: plugin.dir, manifest: plugin.manifest, url: fileUrl },

    panels: {
      register: (def) => register(() => registry.registerPanel(plugin.name, fullId(def.id), def, fileUrl)),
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

    projects: needs('projects', 'projects', {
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

    tasks: needs('tasks', 'tasks', {
      list: () => taskSummaries(useChat().taskSources()),
      onDidChange(listener: (tasks: TaskSummary[]) => void) {
        const tell = guard('a tasks.onDidChange listener', listener)
        // Only what appears, leaves or changes state: not every token count.
        const state = () => JSON.stringify(taskSummaries(useChat().taskSources()).map((t) => [t.id, t.status, t.background]).sort())
        return listen(() => watch(state, () => tell(taskSummaries(useChat().taskSources()))))
      },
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
      execute: (id, ...args) => registry.executeCommand(id, ...args),
    },

    actions: {
      register: (def) => {
        // They are told the address and title of the page, like `api.browser.state()`.
        if (String(def.slot).startsWith('browser.') && !plugin.builtIn && !granted.has('browser'))
          throw new Error(`the "${def.slot}" slot needs the "browser" permission in plugin.json`)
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

    styles: {
      add: (css) => track(() => usePluginStyles().addSheet(plugin.name, css), { ...nothing, set: () => {} }),
    },

    ui: needs('ui', 'ui', { ...createUiApi(scope) }),

    chat: needs('ui', 'chat', {
      registerBlock(def: ReplyBlockDefinition) {
        // Telling Claude something is a power over it, like offering it a tool.
        if ((def.claude || def.help) && !plugin.builtIn && !granted.has('agent:tools')) {
          throw new Error(`api.chat.registerBlock with "claude" or "help" needs "agent:tools" in the "permissions" list of ${plugin.name}/plugin.json`)
        }
        return register(() => registerBlock(plugin.name, !!plugin.builtIn, def))
      },
      registerChartType: (def: ChartTypeDefinition) => register(() => registerChartType(plugin.name, def)),
      registerSkin: (def: SkinDefinition) => register(() => registerSkin(plugin.name, def)),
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
    data: createDataApi(plugin.name, fs),
    files: { save: (options) => saveFileAs(fs, options) },

    editor: {
      open: async (path) => {
        await useEditor().open(projectPath(path))
      },
      // A new file that hasn't been saved has no path to give.
      activePath: () => (useEditor().active?.untitled ? null : useEditor().activePath),
    },

    agent: {
      ...needs('agent', 'agent', {
        send: (text: string) => useChat().send(text),
        setDraft: (text: string) => useChat().setDraft(text),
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

    programs: { run: runProgram },

    dependencies: {
      get(name) {
        if (!plugin.dependency) throw new Error(`api.dependencies.get("${name}"): ${plugin.name} lists no dependencies`)
        return plugin.dependency(name)
      },
    },

    settings: {
      get: getSetting as SettingsApi['get'],
      set: async (key, value) => useSettings().setPluginValue(plugin.name, key, value),
      onDidChange: (listener) =>
        listen(() => useSettings().onPluginValueChange((p, key) => {
          // A listener that throws mustn't stop the change, or the other listeners.
          if (p === plugin.name) guard(`settings listener for "${key}"`, listener)(key)
        })),
    },

    notifications: notifications.api,
    alerts: alerts.api,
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
