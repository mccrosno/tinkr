// Answers Claude's tools for managing the app (list_plugins, list_settings,
// change_setting and set_plugin_enabled) in text Claude can act on. By the time a change
// gets here, the sidecar has asked the user wherever Tinkr's rules say to (see
// `decide` and `describeChange` in sidecar/src/tools.ts).

import { skinRegistry } from '../kit/skin/registry'
import { GUARDED_SETTINGS, type ReportAttachment, type ReportImage, ReportStill, type SettingValue } from '@shared/protocol'
import type { PluginSetting } from '../plugins/api'
import { permissionsOf } from '../plugins/approval'
import type { PluginLoader } from '../plugins/loader'
import { choicesOf, declaredSettings, sameValue, settingValue, usableValue } from '../plugins/settingsSchema'
import { useAppearance } from '../stores/appearance'
import { usePlugins, type PluginRecord, type PluginState } from '../stores/plugins'
import { useSettingOptions } from '../stores/settingOptions'
import { useSettings } from '../stores/settings'
import { PANEL_PREFIX, SKIN_PREFIX, catalogSettings, describeAccepts, findSetting, problemWith, type Accepts } from './settingsCatalog'

export interface Report {
  text: string
  isError: boolean
  /** What a plugin's tool sends the agent besides text. */
  attachments?: ReportAttachment[]
  /** A picture Claude is to see too (the screenshot). */
  image?: ReportImage
  /** The file the record tool made, and frames of it for Claude to see. */
  recording?: ReportImage
  stills?: ReportStill[]
}

const done = (text: string): Report => ({ text, isError: false })
const failure = (text: string): Report => ({ text, isError: true })
const show = (value: unknown) => JSON.stringify(value) ?? 'null'
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))
const unknownPlugin = (name: string) => failure(`Tinkr knows no plugin named "${name}". list_plugins shows the ones there are.`)

const STATE_WORDS: Record<PluginState, string> = {
  loading: 'loading',
  active: 'on',
  error: 'failed to load',
  disabled: 'off',
  'awaiting-approval': "waiting for the user's OK",
  paused: 'off while Tinkr is in safe mode',
  blocked: 'on, but not running because of its dependencies',
}

function describePlugin(p: PluginRecord) {
  const settings = declaredSettings(p.manifest).settings.length
  const permissions = permissionsOf(p.manifest)
  const facts = [
    p.builtIn ? 'built in, always on' : STATE_WORDS[p.state],
    ...(settings ? [`${settings} setting${settings === 1 ? '' : 's'}`] : []),
    ...(permissions.length ? [`permissions: ${permissions.join(', ')}`] : []),
  ]
  // plugin.json is written by hand, so these may be missing or not text.
  const title = [p.manifest.displayName, p.manifest.version].filter((t) => typeof t === 'string' && t).join(' ')
  const about = typeof p.manifest.description === 'string' ? ` ${p.manifest.description}` : ''
  return `- ${p.name}${title ? ` (${title})` : ''}: ${facts.join('; ')}.${p.error ? (p.state === 'blocked' ? ` It ${p.error}.` : ` Error: ${p.error}`) : ''}${about}`
}

export function listPlugins(): Report {
  const all = usePlugins().plugins
  const lines = (builtIn: boolean) => all.filter((p) => p.builtIn === builtIn).map(describePlugin)
  const mine = lines(false)
  return done(['Plugins on disk:', ...(mine.length ? mine : ['(none)']), '', 'Part of Tinkr:', ...lines(true)].join('\n'))
}

const settingLine = (key: string, value: unknown, changed: boolean, label: string, accepts: string, asks = false) =>
  `- ${key} = ${show(value)}${changed ? ' (changed)' : ''}: ${label}. Takes ${accepts}.${asks ? ' The user is always asked.' : ''}`

/** What a plugin's own setting accepts, in the same terms as Tinkr's. */
function pluginAccepts(s: PluginSetting): Accepts | null {
  if (s.type === 'boolean') return { kind: 'boolean' }
  if (s.type === 'number') return { kind: 'number', min: s.min ?? -Infinity, max: s.max ?? Infinity }
  if (s.type === 'select') return { kind: 'choice', options: choicesOf(s).map((c) => c.value) }
  return null // any text
}

function describePluginAccepts(s: PluginSetting) {
  if (s.type === 'table') return `a table of rows (${s.columns.map((c) => c.key).join(', ')}) that only the user edits, in Settings`
  if (s.type === 'color') return 'a color as "#rrggbb"'
  if (s.type === 'file' || s.type === 'folder') return `a ${s.type}'s full path, or "" for none`
  const accepts = pluginAccepts(s)
  if (!accepts) return 'text'
  if (accepts.kind === 'number' && !(Number.isFinite(accepts.min) && Number.isFinite(accepts.max))) {
    return `a number${Number.isFinite(accepts.min) ? ` of at least ${accepts.min}` : ''}${Number.isFinite(accepts.max) ? ` of at most ${accepts.max}` : ''}`
  }
  return describeAccepts(accepts)
}

const stored = (plugin: string, key: string) => useSettings().pluginValue<unknown>(plugin, key, undefined)

/** A plugin's settings, with any options it replaced while running. */
const settingsOf = (record: PluginRecord) => useSettingOptions().apply(record.name, declaredSettings(record.manifest).settings)

export function listSettings(plugin?: string): Report {
  if (plugin !== undefined) {
    const record = usePlugins().record(plugin)
    if (!record) return unknownPlugin(plugin)
    const settings = settingsOf(record)
    if (!settings.length) return done(`The plugin "${plugin}" lists no settings.`)
    const lines = settings.map((s) => {
      const value = settingValue(s, stored(plugin, s.key))
      const label = s.description ? `${s.label} (${s.description})` : s.label
      return settingLine(s.key, value, !sameValue(value, s.default), label, describePluginAccepts(s))
    })
    return done([`Settings of the plugin "${plugin}" (pass plugin: "${plugin}" to change_setting):`, ...lines].join('\n'))
  }
  const lines = catalogSettings().map((s) =>
    settingLine(s.key, s.value(), s.changed(), s.label, describeAccepts(s.accepts), GUARDED_SETTINGS.includes(s.key)),
  )
  const panels = [...usePlugins().panels.keys()].join(', ')
  return done(
    [
      "Tinkr's settings:",
      ...lines,
      '',
      `One panel's see-through amount is "${PANEL_PREFIX}<panel id>" (0 to 0.9). Panel ids: ${panels}.`,
      `Which skin draws a control, reply card or part of the window is "${SKIN_PREFIX}<target>" ("default" for Tinkr's look). Targets: ${skinRegistry.targetIds().join(', ')}, card:* (every reply card) and card:<kind>.`,
      'A plugin\'s own settings: call list_settings with its name.',
      'The settings of Tinkr\'s own themes (gap, corners, colors): call list_settings with "themes". Keys are "<theme id>.<name>".',
    ].join('\n'),
  )
}

/** Added to an answer when what changed won't survive: settings.json can't be written. */
function unsaved() {
  const error = useSettings().error
  return error ? `\nNote: it only lasts until Tinkr is closed. ${error}` : ''
}

function changePluginSetting(plugin: string, key: string, value: SettingValue): Report {
  const record = usePlugins().record(plugin)
  if (!record) return unknownPlugin(plugin)
  const setting = settingsOf(record).find((s) => s.key === key)
  if (!setting) return failure(`The plugin "${plugin}" lists no setting "${key}". list_settings with its name shows the ones it has.`)
  // A table is the user's to edit: it needs rows, not one value.
  if (setting.type === 'table') return failure(`"${key}" wasn't changed: it is a table, which only the user edits, in Settings.`)
  // A number outside its limits would be pulled back inside them; say so instead.
  if (value !== null && value !== setting.default && usableValue(setting, value) !== value) {
    return failure(`"${key}" wasn't changed: it takes ${describePluginAccepts(setting)}, not ${show(value)}.`)
  }
  const before = settingValue(setting, stored(plugin, key))
  // The default isn't written to the file.
  void useSettings().setPluginValue(plugin, key, value === null || value === setting.default ? undefined : value)
  return done(`${plugin}: ${key} is now ${show(settingValue(setting, stored(plugin, key)))} (was ${show(before)}).${unsaved()}`)
}

/** `value` null = back to the default. */
export function changeSetting(key: string, value: SettingValue = null, plugin?: string): Report {
  if (plugin !== undefined) return changePluginSetting(plugin, key, value)
  const setting = findSetting(key)
  if (!setting) return failure(`Tinkr has no setting "${key}". list_settings shows the keys.`)
  if (value !== null) {
    const why = problemWith(setting.accepts, value)
    if (why) return failure(`"${key}" wasn't changed: ${why}.`)
  }
  const before = setting.value()
  try {
    if (value === null) setting.reset()
    else setting.set(value)
  } catch (e) {
    return failure(`"${key}" wasn't changed: ${errorText(e)}`)
  }
  const safe = key === 'appearance.theme' && usePlugins().safeMode ? '\nTinkr is in safe mode, so it shows the System theme until that ends.' : ''
  const scoped = key === 'appearance.theme' ? useAppearance().scoped : null
  const over = scoped ? `\nThis is the theme used everywhere else: here the ${scoped.scope}'s own theme, ${show(scoped.id)}, stays on. The user changes that in Appearance.` : ''
  return done(`${key} is now ${show(setting.value())} (was ${show(before)}).${safe}${over}${unsaved()}`)
}

/**
 * Turn a plugin on or off. Resolves with a failure, or null once done. How it went is
 * for the caller to report (a plugin turned on may fail to load, or the user may say no
 * to the approval dialog).
 */
export async function setPluginEnabled(loader: PluginLoader | null, name: string, enabled: boolean): Promise<Report | null> {
  if (!loader) return failure('Plugins are not available.')
  const record = usePlugins().record(name)
  if (!record) return unknownPlugin(name)
  if (record.builtIn) return failure(`"${name}" is part of Tinkr and is always on.`)
  if (enabled) {
    if (record.state !== 'active') await loader.turnOn(name)
  } else if (record.state !== 'disabled') {
    await loader.setEnabled(name, false)
  }
  return null
}
