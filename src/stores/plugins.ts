// The plugin registry: the plugins Tinkr knows (built-in and on disk), everything they
// registered (panels, commands, actions, layout presets), and the log shown in the
// Console panel. The loader (src/plugins/loader.ts) fills it; the UI reads it.
//
// Panels are framework-agnostic: each gets a container element, created once, which
// its `mount` fills. The dock moves that element into the panel's place (PanelHost.vue)
// and back to a hidden "parking" box when the panel leaves the layout, so a panel's
// content is never rebuilt by layout changes.

import { isHidden } from '../plugins/hidden'
import { lookId, readStyles, styleDefinition } from '../theme/styles'
import { prefs } from '../app/preferences'
import { defineStore } from 'pinia'
import { computed, markRaw, reactive, ref, shallowReactive, shallowRef } from 'vue'
import type { ActionDefinition, ActionSlot, CommandDefinition, Disposable, PanelDefinition, PanelLocation, PluginManifest, PluginState, FileIconSet, ThemeDefinition, ThemeHandle } from '../plugins/api'
import { normalizeKeybinding } from '../app/keys'
import { resolveIcon, type Icon } from '../plugins/icons'
import { resolveFileIcons, type FileIcons } from '../workspace/fileIcons'
import { registerIcons as addIcons } from '../kit/icons'
import { useSettings } from './settings'
import type { ResolvedTheme } from '../theme/apply'
import { themeCssUrls } from '../theme/cssUrls'
import { themeSkins } from '../theme/skins'
import { skinRegistry } from '../kit/skin/registry'
import type { SkinDef } from '../kit/skin/types'
import { cssRemoteProblem, readRemote } from '../theme/remote'
import { MAX_TRANSLUCENCY, amount, amounts, isBackdrop } from '../theme/transparency'

export type { PluginState }

/** Why Tinkr is in safe mode: the user asked, or it twice didn't finish starting. */
export type SafeModeReason = 'asked' | 'crashes'

export interface PluginRecord {
  name: string
  manifest: PluginManifest
  builtIn: boolean
  /** Folder on disk; null for built-ins. */
  dir: string | null
  state: PluginState
  error?: string
}

export interface PanelEntry {
  id: string
  plugin: string
  title: string
  location: PanelLocation
  icon: Icon | null
  isEnabled?: () => boolean
  badge?: () => boolean
  buttons?: NonNullable<PanelDefinition['buttons']>
  /** The persistent container; `mount` filled it. */
  el: HTMLElement
  visible: boolean
  /** The panel can be opened more than once (`PanelDefinition.multiple`). */
  multiple?: boolean
  /** An extra copy of the panel with this id; the first one has no `base`. */
  base?: string
}

/** Where the ids of the extra copies that are open are kept (settings.json). */
const KEY_INSTANCES = 'panels.instances'
/** A copy's id: the panel's, then "#" and its number (2 or more). */
const instanceId = (base: string, n: number) => `${base}#${n}`
const instanceNumber = (id: string, base: string) => {
  const rest = id.startsWith(`${base}#`) ? id.slice(base.length + 1) : ''
  return /^[0-9]+$/.test(rest) ? Number(rest) : null
}
/** How many copies of one panel may be open: each is a whole panel with its own content. */
export const MAX_PANEL_COPIES = 8

/** What a panel that can be opened more than once needs to make another copy. */
interface MultiplePanel {
  plugin: string
  def: PanelDefinition
  url: (path: string) => string
}

export interface CommandEntry {
  id: string
  plugin: string
  title: string
  keybinding?: string
  hidden: boolean
  run: (...args: unknown[]) => unknown
}

export interface ActionEntry {
  key: string
  plugin: string
  def: ActionDefinition
  /** As registered: the permission check was for this one, whatever `def.slot` says later. */
  slot: ActionSlot
  icon: Icon | null
}

export interface PresetEntry {
  id: string
  plugin: string
  name: string
  layout: unknown
}

export interface LogEntry {
  id: number
  time: number
  plugin: string
  level: 'info' | 'warn' | 'error'
  text: string
}

let nextLog = 1

export const usePlugins = defineStore('plugins', () => {
  /** The plugins folder on disk; null until it's known (or if plugins on disk are off). */
  const dir = ref<string | null>(null)
  /** Set while plugins on disk are kept off (the loader sets it). */
  const safeMode = ref<SafeModeReason | null>(null)
  const plugins = ref<PluginRecord[]>([])
  const panels = shallowReactive(new Map<string, PanelEntry>())
  const commands = shallowReactive(new Map<string, CommandEntry>())
  const actions = ref<ActionEntry[]>([])
  const presets = ref<PresetEntry[]>([])
  const themes = ref<ResolvedTheme[]>([])
  /** Plugins' icons for the Files tree, oldest first. */
  const fileIcons = shallowRef<(FileIcons & { plugin: string })[]>([])
  const log = ref<LogEntry[]>([])
  /** Plugins being reloaded: their panels stay in the dock while they re-register. */
  const reloading = new Set<string>()
  const panelCleanups = new Map<string, () => void>()
  const visibilityListeners = new Map<string, Set<(v: boolean) => void>>()
  const panelRemovedListeners = new Set<(id: string) => void>()
  const multiples = new Map<string, MultiplePanel>()

  const errors = computed(() => plugins.value.filter((p) => p.state === 'error'))

  function record(name: string) {
    return plugins.value.find((p) => p.name === name)
  }

  function upsertPlugin(p: PluginRecord) {
    const i = plugins.value.findIndex((x) => x.name === p.name)
    if (i >= 0) plugins.value[i] = p
    else plugins.value.push(p)
  }

  function setState(name: string, state: PluginState, error?: string) {
    const p = record(name)
    if (p) {
      p.state = state
      p.error = error
    }
  }

  function removePlugin(name: string) {
    plugins.value = plugins.value.filter((p) => p.name !== name)
  }

  function addLog(plugin: string, level: LogEntry['level'], text: string) {
    log.value.push({ id: nextLog++, time: Date.now(), plugin, level, text })
    const most = prefs.consoleLines.get()
    if (log.value.length > most) log.value.splice(0, log.value.length - most)
  }

  function clearLog() {
    log.value = []
  }

  // --- Panels ---------------------------------------------------------------

  /** The icon for a plugin's `icon` string; one that's neither path data nor an .svg file is reported and ignored. */
  function iconFor(plugin: string, what: string, icon: string | undefined, url: (path: string) => string) {
    const resolved = resolveIcon(icon, url)
    if (icon && !resolved) addLog(plugin, 'warn', `${what}: "icon" must be SVG path data (like "M4 6h16") or the path of an .svg file`)
    return resolved
  }

  /** A panel; `url` turns a path inside the plugin's folder into a URL (for an icon file). */
  function registerPanel(plugin: string, id: string, def: PanelDefinition, url: (path: string) => string = (p) => p, copiesByDefault = false): Disposable {
    if (panels.has(id)) throw new Error(`a panel with id "${id}" is already registered`)
    if (id.includes('#')) throw new Error(`a panel id can't hold "#" (${id}): it names the copies of a panel`)
    // A plugin's panel can be opened more than once unless it says `multiple: false`;
    // Tinkr's own panels (chat, editor...) only if they ask.
    const multiple = def.multiple ?? copiesByDefault
    makePanel(plugin, id, def, url, def.title, undefined, multiple)
    if (!multiple) return { dispose: () => unregisterPanel(id) }
    multiples.set(id, { plugin, def, url })
    // A command beside the panel's own: the copies are opened from the palette too.
    const command = registerCommand(plugin, `${id}.another`, { id: `${id}.another`, title: `${def.title}: open another`, run: () => openInstance(id) })
    reopenInstances(id)
    return {
      dispose() {
        command.dispose()
        unregisterPanel(id)
      },
    }
  }

  /** Build one panel (the first, or a copy): its element, entry and `mount`. */
  function makePanel(plugin: string, id: string, def: PanelDefinition, url: (path: string) => string, title: string, base?: string, multiple = !!def.multiple) {
    const el = document.createElement('div')
    el.className = 'tk-panel-root'
    el.dataset.panelRoot = id
    el.dataset.tkPart = 'panel'
    el.dataset.tkPanel = id
    const entry: PanelEntry = reactive({
      id,
      plugin,
      title,
      location: def.location ?? 'right',
      icon: iconFor(plugin, `panel "${id}"`, def.icon, url),
      // Called on `def`, so a plugin can use `this` in them.
      isEnabled: def.isEnabled && (() => def.isEnabled!()),
      badge: def.badge && (() => def.badge!()),
      // A plugin's own objects, so anything unusable is dropped rather than drawn.
      ...(Array.isArray(def.buttons)
        ? { buttons: def.buttons.filter((b) => typeof b?.title === 'string' && typeof b.icon === 'string' && typeof b.run === 'function').slice(0, 3) }
        : {}),
      el: markRaw(el),
      visible: false,
      ...(multiple ? { multiple: true } : {}),
      ...(base ? { base } : {}),
    })
    panels.set(id, entry)
    const listeners = new Set<(v: boolean) => void>()
    visibilityListeners.set(id, listeners)
    const ctx = {
      id,
      get visible() {
        return entry.visible
      },
      onDidChangeVisibility(l: (v: boolean) => void) {
        listeners.add(l)
        return { dispose: () => listeners.delete(l) }
      },
      setTitle(title: string) {
        entry.title = title
      },
    }
    try {
      const cleanup = def.mount(el, ctx)
      if (typeof cleanup === 'function') panelCleanups.set(id, cleanup)
    } catch (e) {
      el.textContent = `This panel failed to start: ${e instanceof Error ? e.message : String(e)}`
      addLog(plugin, 'error', `panel "${id}" failed to mount: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`)
    }
  }

  // --- Copies of a panel ------------------------------------------------------

  const settings = () => useSettings()
  const savedInstances = (): string[] => {
    const saved = settings().appValue<unknown>(KEY_INSTANCES, [])
    return Array.isArray(saved) ? saved.filter((s): s is string => typeof s === 'string') : []
  }
  const keepInstances = (ids: string[]) => settings().setAppValue(KEY_INSTANCES, ids.length ? ids : undefined)

  /** The copies of a panel that are open, as ids. */
  const instancesOf = (base: string) => [...panels.values()].filter((p) => p.base === base).map((p) => p.id)

  /** Open another copy of a panel that allows it; its id, or null if it doesn't or there are too many. */
  function openInstance(base: string): string | null {
    const from = multiples.get(base)
    if (!from) return null
    const used = new Set(instancesOf(base).map((id) => instanceNumber(id, base)))
    let n = 2
    while (used.has(n)) n++
    if (used.size + 1 >= MAX_PANEL_COPIES) return null
    const id = instanceId(base, n)
    makePanel(from.plugin, id, from.def, from.url, `${from.def.title} ${n}`, base, true)
    keepInstances([...savedInstances().filter((s) => s !== id), id])
    return id
  }

  /** Is this the id of a copy (not the first panel)? */
  const isInstance = (id: string) => !!panels.get(id)?.base

  /** Take a copy away for good: its content is cleaned up and it is forgotten. */
  function removeInstance(id: string) {
    if (!isInstance(id)) return
    unregisterPanel(id)
    keepInstances(savedInstances().filter((s) => s !== id))
  }

  /** The copies open when Tinkr last ran come back with their panel (the layout keeps their places). */
  function reopenInstances(base: string) {
    const was = savedInstances()
      .map((id) => [id, instanceNumber(id, base)] as const)
      .filter((x): x is readonly [string, number] => x[1] !== null && !panels.has(x[0]))
      .sort((a, b) => a[1] - b[1])
    const from = multiples.get(base)
    if (!from) return
    for (const [id, n] of was.slice(0, MAX_PANEL_COPIES - 1)) makePanel(from.plugin, id, from.def, from.url, `${from.def.title} ${n}`, base, true)
  }

  function unregisterPanel(id: string) {
    // The copies of a panel go with it (they run its code).
    if (multiples.delete(id)) for (const copy of instancesOf(id)) unregisterPanel(copy)
    const entry = panels.get(id)
    if (!entry) return
    try {
      panelCleanups.get(id)?.()
    } catch (e) {
      addLog(entry.plugin, 'warn', `panel "${id}" cleanup failed: ${String(e)}`)
    }
    panelCleanups.delete(id)
    visibilityListeners.delete(id)
    entry.el.remove()
    panels.delete(id)
    // During a reload the plugin will register it again: keep its place in the dock.
    if (!reloading.has(entry.plugin)) for (const l of panelRemovedListeners) l(id)
  }

  /** A plugin's `isEnabled` or `badge`. A broken one must not break the rail: a throw is the default. */
  function ask(fn: (() => boolean) | undefined, fallback: boolean) {
    try {
      return fn ? !!fn() : fallback
    } catch {
      return fallback
    }
  }
  /** A press of a panel's header button. A throw is logged against its plugin. */
  function pressPanelButton(id: string, index: number) {
    const panel = panels.get(id)
    const button = panel?.buttons?.[index]
    if (!panel || !button) return
    const failed = (e: unknown) => addLog(panel.plugin, 'error', `"${button.title}" in panel "${id}" failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`)
    try {
      void Promise.resolve(button.run()).catch(failed)
    } catch (e) {
      failed(e)
    }
  }
  const panelEnabled = (id: string) => ask(panels.get(id)?.isEnabled, true)
  const panelBadge = (id: string) => ask(panels.get(id)?.badge, false)

  /** The dock reports what's on screen; panels hear about their own changes. */
  function setPanelVisible(id: string, visible: boolean) {
    const entry = panels.get(id)
    if (!entry || entry.visible === visible) return
    entry.visible = visible
    for (const l of visibilityListeners.get(id) ?? []) {
      try {
        l(visible)
      } catch (e) {
        addLog(entry.plugin, 'error', `visibility listener of "${id}" threw: ${String(e)}`)
      }
    }
  }

  /** The dock closes panels that are gone for good (not just reloading). */
  function onPanelRemoved(listener: (id: string) => void) {
    panelRemovedListeners.add(listener)
    return () => panelRemovedListeners.delete(listener)
  }

  // --- Commands -------------------------------------------------------------

  function registerCommand(plugin: string, id: string, def: CommandDefinition): Disposable {
    if (commands.has(id)) throw new Error(`a command with id "${id}" is already registered`)
    commands.set(id, { id, plugin, title: def.title, keybinding: def.keybinding ? normalizeKeybinding(def.keybinding) : undefined, hidden: def.hidden ?? false, run: def.run })
    return { dispose: () => commands.delete(id) }
  }

  async function executeCommand(id: string, ...args: unknown[]) {
    const c = commands.get(id)
    if (!c) throw new Error(`no command "${id}"`)
    try {
      return await c.run(...args)
    } catch (e) {
      addLog(c.plugin, 'error', `command "${id}" failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`)
      throw e
    }
  }

  // --- Actions and presets ----------------------------------------------------

  function registerAction(plugin: string, key: string, def: ActionDefinition, url: (path: string) => string = (p) => p): Disposable {
    if (actions.value.some((a) => a.key === key)) throw new Error(`an action with id "${key}" is already registered`)
    actions.value.push({ key, plugin, def: markRaw(def), slot: def.slot, icon: iconFor(plugin, `action "${key}"`, def.icon, url) })
    return { dispose: () => (actions.value = actions.value.filter((a) => a.key !== key)) }
  }

  function actionsIn(slot: ActionSlot) {
    return actions.value.filter((a) => a.slot === slot && !isHidden(a.plugin)).sort((a, b) => (a.def.order ?? 100) - (b.def.order ?? 100))
  }

  function registerPreset(plugin: string, id: string, name: string, layout: unknown): Disposable {
    presets.value.push({ id, plugin, name, layout: markRaw(layout as object) })
    return { dispose: () => (presets.value = presets.value.filter((p) => p.id !== id)) }
  }

  /** A definition as the theme Tinkr uses, with what can't be used left out or kept in range. */
  function resolveTheme(plugin: string, id: string, def: ThemeDefinition, url: (path: string) => string, skinDefs: SkinDef[] = []): ResolvedTheme {
    if (def.kind !== 'dark' && def.kind !== 'light' && def.kind !== 'system') throw new Error(`theme "${id}": "kind" must be "dark", "light" or "system"`)
    // What it may load from the web: its own files, and the hosts it lists (theme/remote.ts).
    const remote = readRemote(def.remote)
    if (remote.problems.length) throw new Error(`theme "${id}": ${remote.problems[0]}`)
    const mayLoad = (where: string, problem: string | null) => {
      if (problem) throw new Error(`theme "${id}", ${where}: ${problem}`)
    }
    mayLoad('css', cssRemoteProblem(def.css ?? '', remote.hosts))
    for (const [where, tokens] of [['tokens', def.tokens], ['light tokens', def.light?.tokens], ['dark tokens', def.dark?.tokens]] as const) {
      for (const [name, value] of Object.entries(tokens ?? {})) if (typeof value === 'string') mayLoad(`${where} ${name}`, cssRemoteProblem(value, remote.hosts))
    }
    // A background or icon is one fixed picture: it can't carry what's on screen, so any URL is fine.
    const isUrl = (s: string) => /^(https?:|data:|blob:|tinkr-plugin:|\/)/.test(s)
    // Theme files are written by hand: a value that isn't text is dropped.
    const texts = (tokens: ThemeDefinition['tokens']) => Object.fromEntries(Object.entries(tokens ?? {}).filter(([, v]) => typeof v === 'string'))
    const picture = (bg: ThemeDefinition['background']) =>
      bg?.image
        ? {
            url: isUrl(bg.image) ? bg.image : url(bg.image),
            size: bg.size ?? 'cover',
            position: bg.position ?? 'center',
            opacity: Math.min(1, Math.max(0, bg.opacity ?? 1)),
          }
        : null
    const icon = (path: unknown) => (typeof path === 'string' && path ? (isUrl(path) ? path : url(path)) : null)
    // Only a "system" theme has two sides. A side's picture is laid over the theme's.
    const variant = (side: ThemeDefinition['light']) =>
      def.kind === 'system' && side
        ? { tokens: texts(side.tokens), background: picture(side.background ? { ...def.background, ...side.background } : def.background), icon: icon(side.icon) }
        : undefined
    // Its skins: a bad one is left out, with a Console line, and the rest of the theme still loads.
    const skins = themeSkins(id, def.skins, { registry: skinRegistry, hosts: remote.hosts, url: (css) => themeCssUrls(css, url), problem: (m) => addLog(plugin, 'warn', `theme "${id}", ${m}`), name: def.name })
    skinDefs.push(...skins.defs)
    const theme: ResolvedTheme = {
      id,
      plugin,
      name: def.name || id,
      kind: def.kind === 'system' ? null : def.kind,
      tokens: texts(def.tokens),
      icons: def.icons && typeof def.icons === 'object' && !Array.isArray(def.icons) ? { ...def.icons } : undefined,
      remote: remote.list.length ? remote.list : undefined,
      skins: Object.keys(skins.choices).length ? skins.choices : undefined,
      background: picture(def.background),
      icon: icon(def.icon),
      iconPixelated: def.iconPixelated === true,
      light: variant(def.light),
      dark: variant(def.dark),
      translucency: Math.min(MAX_TRANSLUCENCY, Math.max(0, def.translucency ?? 0)),
      backdrop: isBackdrop(def.backdrop) ? def.backdrop : null,
      windowTranslucency: amount(def.windowTranslucency),
      panelTranslucency: amounts(def.panelTranslucency),
      blur: Math.max(0, def.blur ?? 0),
      css: themeCssUrls(def.css ?? '', url),
    }
    return theme
  }

  /** A theme with its styles resolved: the entry is the first look, and lists them all. */
  function resolveStyled(plugin: string, id: string, def: ThemeDefinition, url: (path: string) => string, skinDefs: SkinDef[]): ResolvedTheme {
    const styles = readStyles(def.styles, (m) => addLog(plugin, 'warn', `theme "${id}": ${m}`))
    if (!styles.length) return resolveTheme(plugin, id, def, url, skinDefs)
    // The skins are the theme's: resolved once, and every look uses them.
    const base = resolveTheme(plugin, id, def, url, skinDefs)
    const looks: ResolvedTheme[] = []
    for (const [i, style] of styles.entries()) {
      try {
        const look = resolveTheme(plugin, id, { ...styleDefinition(def, style), skins: undefined }, url)
        looks.push({ ...look, id: lookId(id, style.id, i), skins: base.skins, styleName: typeof style.name === 'string' && style.name ? style.name : style.id })
      } catch (e) {
        addLog(plugin, 'warn', `style "${style.id}" of ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    // A first style that failed leaves no look with the theme's plain id.
    if (!looks.length) return base
    looks[0] = { ...looks[0]!, id }
    return { ...looks[0], styles: looks }
  }

  /** A theme; `url` turns a path inside the plugin's folder into a URL (built-ins pass URLs already). */
  function registerTheme(plugin: string, id: string, def: ThemeDefinition, url: (path: string) => string): ThemeHandle {
    if (themes.value.some((t) => t.id === id)) throw new Error(`a theme with id "${id}" is already registered`)
    // The skins it writes itself are offered while it is registered.
    let offered: (() => void)[] = []
    const offer = (defs: SkinDef[]) => {
      for (const undo of offered) undo()
      offered = defs.map((d) => skinRegistry.register(d))
    }
    const defs: SkinDef[] = []
    themes.value.push(resolveStyled(plugin, id, def, url, defs))
    offer(defs)
    let removed = false
    return {
      dispose() {
        // Only once: the same id may have been registered again since.
        if (removed) return
        removed = true
        themes.value = themes.value.filter((t) => t.id !== id)
        offer([])
      },
      set(next) {
        const i = themes.value.findIndex((t) => t.id === id)
        if (removed || i < 0) return
        const nextDefs: SkinDef[] = []
        themes.value[i] = resolveStyled(plugin, id, next, url, nextDefs)
        offer(nextDefs)
      },
    }
  }

  /** Icons by name for components and cards (kit/icons.ts keeps them; this only reports what's wrong to the plugin's log). */
  function registerIcons(plugin: string, set: Record<string, string>): Disposable {
    return { dispose: addIcons(plugin, set, (message) => addLog(plugin, 'warn', message)) }
  }

  function registerFileIcons(plugin: string, set: FileIconSet, url: (path: string) => string): Disposable {
    const resolved = { plugin, ...resolveFileIcons(set, url, (message) => addLog(plugin, 'warn', message)) }
    fileIcons.value = [...fileIcons.value, resolved]
    return { dispose: () => void (fileIcons.value = fileIcons.value.filter((s) => s !== resolved)) }
  }

  function beginReload(plugin: string) {
    reloading.add(plugin)
  }

  /** After a reload: panels the plugin didn't register again are closed. */
  function endReload(plugin: string, before: string[]) {
    reloading.delete(plugin)
    for (const id of before) if (!panels.has(id)) for (const l of panelRemovedListeners) l(id)
  }

  return {
    dir, safeMode, plugins, panels, commands, actions, presets, themes, fileIcons, log, errors,
    record, upsertPlugin, setState, removePlugin, addLog, clearLog,
    registerPanel, unregisterPanel, openInstance, removeInstance, isInstance, instancesOf, setPanelVisible, onPanelRemoved, panelEnabled, panelBadge, pressPanelButton,
    registerCommand, executeCommand,
    registerAction, actionsIn, registerPreset, registerTheme, registerFileIcons, registerIcons, beginReload, endReload,
  }
})
