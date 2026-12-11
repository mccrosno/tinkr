// A card template's card.json, and the settings its cards are given. The file is written by
// hand or by an agent, so everything in it is checked. The pure parts are tested in
// test/cardTemplates.test.ts.

import { STEPS } from '../../../shared/data/query'
import type { PluginManifest } from '../../plugins/api'
import { declaredSettings, usableValue, type ScalarSetting } from '../../plugins/settingsSchema'
import { BLOCK_NAME } from '../blocks/registry'

/** A setting of a template. `user`: it is also in the card's looks menu. */
export type TemplateParam = ScalarSetting & { user?: boolean }
export type ParamValue = boolean | string | number
export type ParamValues = Record<string, ParamValue>

export interface TemplateManifest {
  name: string
  title: string
  description: string
  /** What the user did in a card is forgotten when this changes. */
  version: number
  height: { min: number; max: number }
  /** The card takes data lines (`from:`, `rows:` and the steps). */
  data: boolean
  params: TemplateParam[]
}

export const TEMPLATE_LIMITS = { manifest: 20_000, html: 600_000, minHeight: 40, maxHeight: 1200, params: 30 }

// Lines every card takes for itself, so no setting can have these names. ("rows" and "query"
// take the rest of a card, so they end the search for styling lines.) A card with data also
// takes every data line's name.
const TAKEN = new Set(['skin', 'style', 'css', 'rows', 'query'])
// Letters only, as the data lines' reader expects.
const PARAM_KEY = /^[a-z]{1,30}$/

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const oneLine = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** The manifest, or an error saying what is wrong with it. `folder` is the name it must have. */
export function parseManifest(text: string, folder: string): TemplateManifest {
  if (text.length > TEMPLATE_LIMITS.manifest) throw new Error('card.json is too long')
  let json: unknown
  try {
    json = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch (e) {
    throw new Error(`card.json isn't JSON: ${(e as Error).message}`)
  }
  return readManifest(json, folder)
}

export function readManifest(json: unknown, folder: string): TemplateManifest {
  if (!isRecord(json)) throw new Error('card.json should be an object')
  const name = json.name ?? folder
  if (typeof name !== 'string' || !BLOCK_NAME.test(name)) throw new Error('"name" should be lowercase letters, digits and "-", starting with a letter')
  if (name !== folder) throw new Error(`"name" is "${name}", but the folder is "${folder}": they have to match`)
  const version = json.version ?? 1
  if (typeof version !== 'number' || !Number.isInteger(version)) throw new Error('"version" should be a whole number')

  const height = { min: 120, max: 560 }
  if (json.height !== undefined) {
    if (!isRecord(json.height)) throw new Error('"height" should be { "min": number, "max": number }')
    for (const side of ['min', 'max'] as const) {
      const value = json.height[side]
      if (value === undefined) continue
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`"height.${side}" should be a number`)
      height[side] = Math.round(Math.min(TEMPLATE_LIMITS.maxHeight, Math.max(TEMPLATE_LIMITS.minHeight, value)))
    }
    if (height.min > height.max) throw new Error('"height.min" is more than "height.max"')
  }

  if (json.data !== undefined && typeof json.data !== 'boolean') throw new Error('"data" should be true or false')
  const listed = json.params ?? []
  if (!Array.isArray(listed)) throw new Error('"params" should be a list')
  if (listed.length > TEMPLATE_LIMITS.params) throw new Error(`at most ${TEMPLATE_LIMITS.params} params`)
  for (const p of listed) {
    const key = isRecord(p) ? p.key : undefined
    if (typeof key !== 'string' || !PARAM_KEY.test(key)) throw new Error(`a param's "key" should be lowercase letters only${typeof key === 'string' ? `, not "${key}"` : ''}`)
    if (TAKEN.has(key) || (json.data === true && STEPS.includes(key))) throw new Error(`a param can't be called "${key}": cards already use that line`)
    if (isRecord(p) && p.user !== undefined && typeof p.user !== 'boolean') throw new Error(`the "${key}" param's "user" should be true or false`)
  }
  // Checked as plugin settings are.
  const { settings, problems } = declaredSettings({ settings: listed } as unknown as PluginManifest, { tables: false })
  if (problems.length) throw new Error(problems[0]!.replace(/^plugin\.json: setting/, 'param'))

  return {
    name,
    title: oneLine(json.title, 80) || name,
    description: oneLine(json.description, 300),
    version,
    height,
    data: json.data === true,
    params: settings as TemplateParam[],
  }
}

/** A word on a card's line as this setting's value, or an error. */
export function writtenValue(param: TemplateParam, text: string): ParamValue {
  let value: unknown = text
  if (param.type === 'boolean') value = /^(true|yes|on)$/i.test(text) ? true : /^(false|no|off)$/i.test(text) ? false : text
  if (param.type === 'number') value = text.trim() === '' ? text : Number(text)
  const usable = usableValue(param, value)
  if (usable !== undefined) return usable
  const wants =
    param.type === 'boolean'
      ? 'yes or no'
      : param.type === 'number'
        ? 'a number'
        : param.type === 'select'
          ? param.options.map((o) => (typeof o === 'string' ? o : o.value)).join(', ')
          : param.type === 'color'
            ? 'a color like #3366cc'
            : 'text'
  throw new Error(`"${param.key}: ${text}" should be ${wants}.`)
}

const takes = (manifest: TemplateManifest) =>
  manifest.params.length ? `It takes: ${manifest.params.map((p) => p.key).join(', ')}.` : 'It takes no settings.'

/** The `key: value` lines of a card without data. */
export function paramLines(source: string, manifest: TemplateManifest): Record<string, string> {
  const written: Record<string, string> = {}
  for (const raw of source.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const m = /^([a-z]+)\s*:\s*(.*)$/i.exec(line)
    const key = m?.[1]!.toLowerCase()
    if (!key || !manifest.params.some((p) => p.key === key)) throw new Error(`"${line}" isn't a setting of this card. ${takes(manifest)}`)
    written[key] = m![2]!.trim()
  }
  return written
}

/**
 * What the card is given. From strongest: what the user chose in its menu, the card's own
 * lines, the user's saved default for the template, the template's default.
 */
export function paramValues(manifest: TemplateManifest, written: Record<string, string>, saved: unknown, chosen: unknown): ParamValues {
  const values: ParamValues = {}
  for (const param of manifest.params) {
    const kept = (from: unknown) => (isRecord(from) && Object.hasOwn(from, param.key) ? usableValue(param, from[param.key]) : undefined)
    const line = Object.hasOwn(written, param.key) ? writtenValue(param, written[param.key]!) : undefined
    values[param.key] = (param.user ? kept(chosen) : undefined) ?? line ?? kept(saved) ?? param.default
  }
  return values
}
