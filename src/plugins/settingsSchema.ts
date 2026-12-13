// A plugin's settings: what plugin.json lists under "settings". The Settings panel draws
// a control for each, and `api.settings.get` takes their defaults from here. Both
// plugin.json and settings.json are written by hand (or by Claude), so both are checked.

import type { PluginManifest, PluginSetting, TableColumn, TableRow } from './api'

/** Every kind of setting but a table: what a card template's params may be, and what Claude's change_setting can set. */
export type ScalarSetting = Exclude<PluginSetting, { type: 'table' }>
export type TableSetting = Extract<PluginSetting, { type: 'table' }>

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
const TYPES = ['boolean', 'text', 'number', 'select', 'color', 'file', 'folder', 'table']
const COLOR = /^#[0-9a-fA-F]{6}$/
const EXTENSION = /^[A-Za-z0-9_-]+$/
const COLUMN_KEY = /^[A-Za-z][A-Za-z0-9_]*$/
const COLUMN_TYPES = ['text', 'number', 'color', 'boolean', 'select']
const MAX_COLUMNS = 8
const DEFAULT_ROWS = 100
const MAX_ROWS = 500
const MAX_CELL_TEXT = 200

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

/** One cell as its column takes it (a number is kept in range), or undefined if it can't be. */
function cellValue(column: TableColumn, value: unknown): string | number | boolean | undefined {
  switch (column.type) {
    case 'text':
      return typeof value === 'string' ? value.slice(0, MAX_CELL_TEXT) : undefined
    case 'number':
      return isNumber(value) ? Math.min(column.max ?? Infinity, Math.max(column.min ?? -Infinity, value)) : undefined
    case 'color':
      return typeof value === 'string' && COLOR.test(value) ? value : undefined
    case 'boolean':
      return typeof value === 'boolean' ? value : undefined
    case 'select':
      return typeof value === 'string' && column.options?.includes(value) ? value : undefined
  }
}

/** What a new row has in a column. */
function cellDefault(column: TableColumn): string | number | boolean {
  const given = column.default === undefined ? undefined : cellValue(column, column.default)
  if (given !== undefined) return given
  switch (column.type) {
    case 'text':
      return ''
    case 'number':
      return cellValue(column, column.min ?? 0) ?? 0
    case 'color':
      return '#000000'
    case 'boolean':
      return false
    case 'select':
      return column.options?.[0] ?? ''
  }
}

/** The most rows a table setting may have. */
export const maxRowsOf = (setting: TableSetting) => Math.min(MAX_ROWS, Math.max(1, Math.floor(setting.maxRows ?? DEFAULT_ROWS)))

/** A row for the Add button: every column at its default. */
export const newRow = (setting: TableSetting): TableRow => Object.fromEntries(setting.columns.map((c) => [c.key, cellDefault(c)]))

/** The rows kept: at most `maxRows`, objects only, and each exactly the columns, with a default where a cell isn't usable. */
function usableRows(setting: TableSetting, saved: unknown): TableRow[] | undefined {
  if (!Array.isArray(saved)) return undefined
  return saved.slice(0, maxRowsOf(setting)).flatMap((row: unknown) =>
    isRecord(row) ? [Object.fromEntries(setting.columns.map((c) => [c.key, cellValue(c, row[c.key]) ?? cellDefault(c)])) as TableRow] : [],
  )
}

/** Two setting values are the same: a table's rows are new arrays every time, so they are compared by content. */
export const sameValue = (a: unknown, b: unknown) => a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b))

/** `saved` as a value this setting can have (a number is kept in range), or undefined if it can't be. */
export function usableValue(setting: ScalarSetting, saved: unknown): boolean | string | number | undefined
export function usableValue(setting: PluginSetting, saved: unknown): boolean | string | number | TableRow[] | undefined
export function usableValue(setting: PluginSetting, saved: unknown): boolean | string | number | TableRow[] | undefined {
  switch (setting.type) {
    case 'table':
      return usableRows(setting, saved)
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
export function settingValue(setting: ScalarSetting, saved: unknown): boolean | string | number
export function settingValue(setting: PluginSetting, saved: unknown): boolean | string | number | TableRow[]
export function settingValue(setting: PluginSetting, saved: unknown): boolean | string | number | TableRow[] {
  return usableValue(setting, saved) ?? setting.default
}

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
  if (s.type === 'table') {
    const why = tableProblem(s)
    if (why) return why
  }
  const setting = s as unknown as PluginSetting
  if (s.default === undefined || !sameValue(usableValue(setting, s.default), s.default)) return DEFAULT_SHOULD[setting.type]
  return null
}

/** Why a table's columns can't be used, or null. */
function tableProblem(s: Record<string, unknown>): string | null {
  const columns = s.columns
  if (!Array.isArray(columns) || !columns.length || columns.length > MAX_COLUMNS) return `"columns" should list from 1 to ${MAX_COLUMNS} columns`
  const seen = new Set<string>()
  for (const column of columns as unknown[]) {
    if (!isRecord(column) || typeof column.key !== 'string' || !COLUMN_KEY.test(column.key)) return 'every column needs a "key": a letter, then letters, digits or "_"'
    if (seen.has(column.key)) return `the column "${column.key}" is listed twice`
    seen.add(column.key)
    if (typeof column.label !== 'string' || !column.label) return `the column "${column.key}" needs a "label"`
    if (!COLUMN_TYPES.includes(column.type as string)) return `the column "${column.key}" has "type" that should be one of ${COLUMN_TYPES.join(', ')}`
    if (column.type === 'select' && (!Array.isArray(column.options) || !column.options.length || !column.options.every((o) => typeof o === 'string'))) {
      return `the select column "${column.key}" needs "options", a list of texts`
    }
    for (const name of ['min', 'max']) if (column[name] !== undefined && !isNumber(column[name])) return `the column "${column.key}" has "${name}" that should be a number`
  }
  if (s.maxRows !== undefined && !(isNumber(s.maxRows) && s.maxRows >= 1)) return '"maxRows" should be a number of at least 1'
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
  table: '"default" should be a list of rows, each with a value for every column',
}

/**
 * The settings a plugin.json declares. Entries that can't be used are left out and explained.
 * `tables: false` for a list that has no room for a table (a card template's params).
 */
export function declaredSettings(manifest: PluginManifest, { tables = true }: { tables?: boolean } = {}): DeclaredSettings {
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
    if (!tables && entry.type === 'table') return at('was left out: a table can’t be used here')
    const why = problemWith(entry)
    if (why) return at(`was left out: ${why}`)
    seen.add(entry.key)
    settings.push(entry as unknown as PluginSetting)
  })
  return { settings, problems }
}
