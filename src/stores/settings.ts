// Tinkr's settings file, ~/.config/tinkr/settings.json (JSON in the
// config folder). It holds which plugins are allowed to run and each plugin's own
// settings. Read at startup and again when the file changes on disk (it can be edited
// by hand); changes made in the app are written 300 ms after the last one.
//
// Shape: { "app": { "<key>": <json> },                       Tinkr's own (e.g. the theme)
//          "plugins": { "approved": { "<name>": true|false },
//                       "permissions": { "<name>": ["ui", "run:gh"] },  what was agreed to
//                       "programs": { "<name>": ["gh"] },    older form of the "run:" ones
//                       "sources": { "<name>": {...} },      installed from git: url and version
//                       "backgroundTasks": { "<name>": { "<id>": {...} } },  the answer about each
//                       "toolsAllowed": { "<name>": { "<tool>": "<fingerprint>" } } },  never asked about
//          "plugin": { "<name>": { "<key>": <json> } },        each plugin's own
//          "cards": { "approved": { "<name>": "<fingerprint>" },  card templates allowed to run
//                     "defaults": { "<name>": { "<key>": <json> } } } }

import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { InstalledFrom } from '../plugins/git'
import type { FileSystem } from '../workspace/fs'

interface SettingsFile {
  app?: Record<string, unknown>
  plugins?: {
    approved?: Record<string, boolean>
    permissions?: Record<string, string[]>
    programs?: Record<string, string[]>
    sources?: Record<string, InstalledFrom>
    backgroundTasks?: Record<string, Record<string, BackgroundAnswer>>
    toolsAllowed?: Record<string, Record<string, string>>
  }
  plugin?: Record<string, Record<string, unknown>>
  cards?: { approved?: Record<string, string>; defaults?: Record<string, Record<string, unknown>> }
}

/** The user's answer about one background task; `as` is the declaration they answered about. */
export interface BackgroundAnswer {
  allowed: boolean
  as: string
}

const WRITE_DELAY_MS = 300

export const useSettings = defineStore('settings', () => {
  const data = ref<SettingsFile>({})
  const loaded = ref(false)
  const error = ref<string | null>(null)
  let fs: FileSystem | null = null
  /** Where the file is (null until `load`). The Settings panel shows and opens it. */
  const file = ref<string | null>(null)
  /** The file can't be parsed. Nothing is written until it can be, so hand edits aren't lost. */
  let broken = false
  /** The file as last read or written, to tell our own writes from someone else's. */
  let lastText: string | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<(plugin: string, key: string) => void>()

  const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

  /** The file's text as settings. Throws if it isn't a JSON object with object sections. */
  function parse(text: string): SettingsFile {
    const parsed: unknown = JSON.parse(text)
    if (!isRecord(parsed)) throw new Error('it should hold a JSON object')
    for (const section of ['app', 'plugins', 'plugin'])
      if (parsed[section] !== undefined && !isRecord(parsed[section])) throw new Error(`"${section}" should be a JSON object`)
    return parsed as SettingsFile
  }

  function markBroken(e: unknown) {
    broken = true
    error.value = `Couldn't read ${file.value}: ${String(e)}. Settings won't be saved until it's fixed.`
  }

  function markRead(text: string) {
    lastText = text
    broken = false
    error.value = null
  }

  /** Read the file. A missing file is an empty one; an unreadable one is reported and left alone. */
  async function load(fileSystem: FileSystem, path: string) {
    fs = fileSystem
    file.value = path
    try {
      const text = await fs.readText(path)
      data.value = parse(text)
      markRead(text)
    } catch (e) {
      const missing = /not found|no such file|cannot find|os error 2/i.test(String(e))
      data.value = {}
      // Don't overwrite a file we couldn't parse: someone may be editing it by hand.
      if (!missing) markBroken(e)
    }
    loaded.value = true
  }

  /**
   * The file changed on disk: take the new values. The "plugins" section (which plugins
   * are allowed to run, and what they may run) is only read at startup, so editing the
   * file while Tinkr runs can't turn a plugin on.
   */
  async function reload() {
    if (!fs || !file.value) return
    let text: string
    try {
      text = await fs.readText(file.value)
    } catch {
      return // deleted, or mid-save by another program: keep what we have
    }
    // Our own write coming back (or a change that was undone): nothing to take.
    if (text === lastText) return markRead(text)
    let next: SettingsFile
    try {
      next = parse(text)
    } catch (e) {
      return markBroken(e)
    }
    const before = data.value.plugin ?? {}
    if (data.value.plugins) next.plugins = data.value.plugins
    else delete next.plugins
    data.value = next
    markRead(text)
    // Tell plugins about their own settings that changed.
    const after = next.plugin ?? {}
    for (const plugin of new Set([...Object.keys(before), ...Object.keys(after)]))
      for (const key of new Set([...Object.keys(before[plugin] ?? {}), ...Object.keys(after[plugin] ?? {})]))
        if (JSON.stringify(before[plugin]?.[key]) !== JSON.stringify(after[plugin]?.[key])) for (const l of listeners) l(plugin, key)
  }

  function scheduleWrite() {
    if (!fs || !file.value || broken) return
    clearTimeout(timer)
    timer = setTimeout(() => void flush(), WRITE_DELAY_MS)
  }

  async function flush() {
    clearTimeout(timer)
    timer = undefined
    // Until the file has been read, `data` is empty: writing it would erase everything.
    if (!fs || !file.value || !loaded.value || broken) return
    const text = JSON.stringify(data.value, null, 2) + '\n'
    lastText = text
    await fs.writeText(file.value, text)
  }

  /** Write a change that's still waiting for its delay (when the window closes). Nothing pending, nothing written. */
  async function flushPending() {
    if (timer !== undefined) await flush()
  }

  /** null = never asked; true/false = the user's answer. */
  function approval(plugin: string): boolean | null {
    return data.value.plugins?.approved?.[plugin] ?? null
  }

  /** `permissions`, if given, replaces the list the user agreed to for the plugin. */
  function setApproval(plugin: string, approved: boolean, permissions?: string[]) {
    data.value.plugins ??= {}
    data.value.plugins.approved ??= {}
    data.value.plugins.approved[plugin] = approved
    if (permissions) {
      data.value.plugins.permissions ??= {}
      // Kept even when empty: it records that this plugin was agreed to asking for nothing.
      data.value.plugins.permissions[plugin] = [...permissions]
      delete data.value.plugins.programs?.[plugin]
    }
    scheduleWrite()
  }

  /** Forget the user's yes or no, so they're asked again. */
  function clearApproval(plugin: string) {
    delete data.value.plugins?.approved?.[plugin]
    scheduleWrite()
  }

  /** The permissions the user agreed to; undefined if none were ever recorded. */
  function approvedPermissions(plugin: string): string[] | undefined {
    return data.value.plugins?.permissions?.[plugin]
  }

  /** Programs agreed to before Tinkr recorded all permissions (before version 0.2.0). */
  function approvedPrograms(plugin: string): string[] {
    return data.value.plugins?.programs?.[plugin] ?? []
  }

  /** Where a plugin installed from git came from; undefined for any other. */
  function source(plugin: string): InstalledFrom | undefined {
    return data.value.plugins?.sources?.[plugin]
  }

  /** Record (or, with undefined, drop) where a plugin came from. */
  function setSource(plugin: string, from: InstalledFrom | undefined) {
    if (from) {
      data.value.plugins ??= {}
      data.value.plugins.sources ??= {}
      data.value.plugins.sources[plugin] = { ...from }
    } else delete data.value.plugins?.sources?.[plugin]
    scheduleWrite()
  }

  /** The fingerprint of the card template the user allowed by this name. */
  function cardApproval(name: string): string | undefined {
    return data.value.cards?.approved?.[name]
  }

  function setCardApproval(name: string, fingerprint: string | undefined) {
    data.value.cards ??= {}
    data.value.cards.approved ??= {}
    if (fingerprint) data.value.cards.approved[name] = fingerprint
    else delete data.value.cards.approved[name]
    scheduleWrite()
  }

  /** What the user saved as their own defaults for a card template. */
  function cardDefaults(name: string): Record<string, unknown> | undefined {
    return data.value.cards?.defaults?.[name]
  }

  function setCardDefaults(name: string, values: Record<string, unknown> | undefined) {
    data.value.cards ??= {}
    data.value.cards.defaults ??= {}
    if (values) data.value.cards.defaults[name] = JSON.parse(JSON.stringify(values))
    else delete data.value.cards.defaults[name]
    scheduleWrite()
  }

  function backgroundAnswer(plugin: string, task: string): BackgroundAnswer | undefined {
    return data.value.plugins?.backgroundTasks?.[plugin]?.[task]
  }

  function setBackgroundAnswer(plugin: string, task: string, answer: BackgroundAnswer) {
    data.value.plugins ??= {}
    data.value.plugins.backgroundTasks ??= {}
    data.value.plugins.backgroundTasks[plugin] ??= {}
    data.value.plugins.backgroundTasks[plugin][task] = answer
    scheduleWrite()
  }

  /** The plugin tools the user always allows, each with the declaration they allowed (its fingerprint). */
  function allowedTools(plugin: string): Record<string, string> {
    return data.value.plugins?.toolsAllowed?.[plugin] ?? {}
  }

  /** Always allow a plugin's tool, or (with undefined) ask about it again. */
  function setAllowedTool(plugin: string, tool: string, fingerprint: string | undefined) {
    data.value.plugins ??= {}
    data.value.plugins.toolsAllowed ??= {}
    const tools = (data.value.plugins.toolsAllowed[plugin] ??= {})
    if (fingerprint) tools[tool] = fingerprint
    else delete tools[tool]
    if (!Object.keys(tools).length) delete data.value.plugins.toolsAllowed[plugin]
    scheduleWrite()
  }

  function pluginValue<T>(plugin: string, key: string, fallback: T): T {
    const v = data.value.plugin?.[plugin]?.[key]
    return v === undefined ? fallback : (v as T)
  }

  function setPluginValue(plugin: string, key: string, value: unknown) {
    // Through JSON, so only JSON-safe values are stored (and copies, not live objects).
    const json = value === undefined ? undefined : JSON.parse(JSON.stringify(value))
    data.value.plugin ??= {}
    data.value.plugin[plugin] ??= {}
    if (json === undefined) delete data.value.plugin[plugin][key]
    else data.value.plugin[plugin][key] = json
    scheduleWrite()
    for (const l of listeners) l(plugin, key)
  }

  function onPluginValueChange(listener: (plugin: string, key: string) => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  /** One of Tinkr's own settings (e.g. "appearance.theme"). */
  function appValue<T>(key: string, fallback: T): T {
    const v = data.value.app?.[key]
    return v === undefined ? fallback : (v as T)
  }

  function setAppValue(key: string, value: unknown) {
    data.value.app ??= {}
    if (value === undefined) delete data.value.app[key]
    else data.value.app[key] = JSON.parse(JSON.stringify(value))
    scheduleWrite()
  }

  /** Drop everything stored about a plugin (approval, source and settings), e.g. when it's removed. */
  function forgetPlugin(plugin: string) {
    delete data.value.plugins?.approved?.[plugin]
    delete data.value.plugins?.permissions?.[plugin]
    delete data.value.plugins?.programs?.[plugin]
    delete data.value.plugins?.sources?.[plugin]
    delete data.value.plugins?.backgroundTasks?.[plugin]
    delete data.value.plugins?.toolsAllowed?.[plugin]
    delete data.value.plugin?.[plugin]
    scheduleWrite()
  }

  return { data, loaded, error, file, load, reload, flush, flushPending, cardApproval, setCardApproval, cardDefaults, setCardDefaults, approval, setApproval, clearApproval, approvedPermissions, approvedPrograms, source, setSource, backgroundAnswer, setBackgroundAnswer, allowedTools, setAllowedTool, forgetPlugin, appValue, setAppValue, pluginValue, setPluginValue, onPluginValueChange }
})
