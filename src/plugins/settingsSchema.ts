// A plugin's settings: what plugin.json lists under "settings". The Settings panel draws
// a control for each, and `api.settings.get` takes their defaults from here. Both
// plugin.json and settings.json are written by hand (or by Claude), so both are checked.

import type { PluginManifest, PluginSetting } from './api'

export interface SettingChoice {
  value: string
  label: string
}

export interface DeclaredSettings {
  /** The settings that can be used, in the order they're listed. */
  settings: PluginSetting[]
  /** What was wrong with the others, for the Console. */
  problems: string[]
}

const KEY = /^[A-Za-z][A-Za-z0-9_.-]*$/
const TYPES = ['boolean', 'text', 'number', 'select', 'color', 'file', 'folder']
const COLOR = /^#[0-9a-fA-F]{6}$/
const EXTENSION = /^[A-Za-z0-9_-]+$/

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/**
 * Options a plugin gave while running (`api.settings.setOptions`): a copy, each value once.
 * Throws for anything that isn't a text or a { value, label } pair.
 */
export function checkOptions(options: unknown): SettingChoice[] {
  if (!Array.isArray(options)) throw new Error('settings.setOptions takes a list of texts, or { value, label } pairs')
  const found = new Map<string, SettingChoice>()
  for (const o of options as unknown[]) {
    if (typeof o === 'string') found.set(o, { value: o, label: o })
    else if (isRecord(o) && typeof o.value === 'string' && typeof o.label === 'string') found.set(o.value, { value: o.value, label: o.label })
    else throw new Error('settings.setOptions takes a list of texts, or { value, label } pairs')
  }
  return [...found.values()]
}

/** A select's options, each with a value and a label (a plain string is both). */
export function choicesOf(setting: Extract<PluginSetting, { type: 'select' }>): SettingChoice[] {
  return setting.options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o))
}

/** `saved` as a value this setting can have (a number is kept in range), or undefined if it can't be. */
export function usableValue(setting: PluginSetting, saved: unknown): boolean | string | number | undefined {
  switch (setting.type) {
    case 'boolean':
      return typeof saved === 'boolean' ? saved : undefined
    case 'text':
    case 'file':
    case 'folder':
      return typeof saved === 'string' ? saved : undefined
    case 'color':
      return typeof saved === 'string' && COLOR.test(saved) ? saved : undefined
    case 'number':
      return isNumber(saved) ? Math.min(setting.max ?? Infinity, Math.max(setting.min ?? -Infinity, saved)) : undefined
    case 'select':
      return choicesOf(setting).find((c) => c.value === saved)?.value
  }
}

/** The setting's value, given what's saved: its default unless something usable is. */
export const settingValue = (setting: PluginSetting, saved: unknown) => usableValue(setting, saved) ?? setting.default

/** What the system's dialog is asked for when the user presses Browse… on a path setting. */
export function browseOptions(setting: Extract<PluginSetting, { type: 'file' | 'folder' }>) {
  const options = { title: setting.label, directory: setting.type === 'folder', multiple: false as const }
  if (setting.type !== 'file' || !setting.extensions) return options
  return { ...options, filters: [{ name: 'Allowed files', extensions: [...setting.extensions] }] }
}

/** Why one entry can't be used, or null if it can. */
function problemWith(s: Record<string, unknown>): string | null {
  if (typeof s.label !== 'string' || !s.label) return 'needs a "label"'
  if (s.description !== undefined && typeof s.description !== 'string') return '"description" should be text'
  if (!TYPES.includes(s.type as string)) return `"type" should be one of ${TYPES.join(', ')}`
  if (s.type === 'number') {
    for (const name of ['min', 'max', 'step']) if (s[name] !== undefined && !isNumber(s[name])) return `"${name}" should be a number`
    if (isNumber(s.min) && isNumber(s.max) && s.min > s.max) return '"min" is more than "max"'
    if (isNumber(s.step) && s.step <= 0) return '"step" should be more than 0'
  }
  if (s.type === 'select') {
    const ok = (o: unknown) => typeof o === 'string' || (isRecord(o) && typeof o.value === 'string' && typeof o.label === 'string')
    if (!Array.isArray(s.options) || !s.options.length || !s.options.every(ok)) return '"options" should list texts, or { "value", "label" } pairs'
  }
  if (s.type === 'file' && s.extensions !== undefined) {
    const ok = (e: unknown) => typeof e === 'string' && EXTENSION.test(e)
    if (!Array.isArray(s.extensions) || !s.extensions.length || !s.extensions.every(ok)) return '"extensions" should list file types without the dot, like ["mp3", "wav"]'
  }
  const setting = s as unknown as PluginSetting
  if (s.default === undefined || usableValue(setting, s.default) !== s.default) return DEFAULT_SHOULD[setting.type]
  return null
}

const DEFAULT_SHOULD: Record<PluginSetting['type'], string> = {
  boolean: '"default" should be true or false',
  text: '"default" should be text',
  number: '"default" should be a number between "min" and "max"',
  select: '"default" should be one of the options',
  color: '"default" should be a color like "#3366cc"',
  file: '"default" should be text (a path, or "")',
  folder: '"default" should be text (a path, or "")',
}

/** The settings a plugin.json declares. Entries that can't be used are left out and explained. */
export function declaredSettings(manifest: PluginManifest): DeclaredSettings {
  const listed: unknown = manifest.settings
  if (listed === undefined) return { settings: [], problems: [] }
  if (!Array.isArray(listed)) return { settings: [], problems: ['plugin.json: "settings" should be a list'] }
  const settings: PluginSetting[] = []
  const problems: string[] = []
  const seen = new Set<string>()
  listed.forEach((entry, i) => {
    const at = (what: string) => problems.push(`plugin.json: setting ${isRecord(entry) && typeof entry.key === 'string' ? `"${entry.key}"` : i + 1} ${what}`)
    if (!isRecord(entry)) return at('should be an object')
    if (typeof entry.key !== 'string' || !KEY.test(entry.key)) return at('needs a "key": a letter, then letters, digits, "_", "-" or "."')
    if (seen.has(entry.key)) return at('is listed twice')
    const why = problemWith(entry)
    if (why) return at(`was left out: ${why}`)
    seen.add(entry.key)
    settings.push(entry as unknown as PluginSetting)
  })
  return { settings, problems }
}
