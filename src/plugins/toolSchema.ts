// The tools a plugin offers Claude (`api.agent.registerTool`): checking what a plugin
// declares, the inputs of a call and the result. All of it is plain data from plugin
// code or from Claude, so nothing is assumed about its type.

import type { ReportAttachment } from '@shared/protocol'
import { base64Length, PICTURE_BASE64_MOST, pictureSize } from '../chat/pictureSize'
import type { ClaudeToolDefinition, ClaudeToolInput, ToolPicture } from './api'

export const TOOL_LIMITS = {
  toolsPerPlugin: 50,
  description: 2000,
  inputs: 30,
  inputDescription: 500,
  /** Characters in one text input: the default, and the most a plugin can ask for. */
  textDefault: 20_000,
  textMax: 2_000_000,
  itemsDefault: 1000,
  itemsMax: 100_000,
  /** All the text of one call together. */
  callMax: 4_000_000,
  timeoutDefaultMs: 20_000,
  timeoutMaxMs: 600_000,
  resultDefault: 20_000,
  resultMax: 2_000_000,
  /** A failure is read as an error message, which Claude Code shortens from about here. */
  errorMax: 10_000,
  attachments: 8,
  /** Base64 characters: one picture, and all of a result's together. */
  pictureMax: PICTURE_BASE64_MOST,
  attachmentsMax: 2 * PICTURE_BASE64_MOST,
  /** A bigger side can get a long chat's every later request refused by the API. */
  pictureEdge: 2000,
  label: 200,
} as const

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/
// No leading "__": names such as "__proto__" mean something else to JavaScript.
const INPUT_NAME = /^(?!__)[A-Za-z_][A-Za-z0-9_]{0,63}$/

export type CheckedInput = Required<Pick<ClaudeToolInput, 'type' | 'description' | 'optional'>> &
  Pick<ClaudeToolInput, 'enum'> & { maxLength: number; maxItems: number; items?: CheckedInput; properties?: Record<string, CheckedInput> }

/** How deep objects and arrays may go. */
const DEPTH = 4

export interface CheckedTool {
  name: string
  description: string
  input: Record<string, CheckedInput>
  timeoutMs: number
  maxResultChars: number
  readOnly: boolean
  run: ClaudeToolDefinition['run']
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** A whole number setting within bounds, or its default. */
function limit(value: unknown, what: string, fallback: number, least: number, most: number): number {
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || (value as number) < least || (value as number) > most) {
    throw new Error(`registerTool: ${what} must be a whole number from ${least} to ${most}`)
  }
  return value as number
}

function text(value: unknown, what: string, most: number): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`registerTool: ${what} must be text`)
  if (value.length > most) throw new Error(`registerTool: ${what} is longer than ${most} characters`)
  return value
}

function checkFields(declared: Record<string, unknown>, at: string, depth: number): Record<string, CheckedInput> {
  const names = Object.keys(declared)
  if (names.length > TOOL_LIMITS.inputs) throw new Error(`registerTool: at most ${TOOL_LIMITS.inputs} ${at}`)
  return Object.fromEntries(
    names.map((name) => {
      if (!INPUT_NAME.test(name)) throw new Error(`registerTool: input "${name}": names are letters, digits and "_", not starting with a digit or "__"`)
      return [name, checkInputDefinition(`input "${name}"`, declared[name], depth, true)]
    }),
  )
}

/** One definition, as a copy. `described`: an array's items may go without a description. */
function checkInputDefinition(at: string, declared: unknown, depth: number, described: boolean): CheckedInput {
  if (!isRecord(declared)) throw new Error(`registerTool: ${at} must be { type, description }`)
  const { type, items, properties, enum: options } = declared as Partial<ClaudeToolInput>
  if (type !== 'string' && type !== 'number' && type !== 'boolean' && type !== 'array' && type !== 'object' && type !== 'picture') {
    throw new Error(`registerTool: ${at}: type must be "string", "number", "boolean", "array", "object" or "picture"`)
  }
  if ((type === 'array' || type === 'object') && depth >= DEPTH) throw new Error(`registerTool: ${at}: at most ${DEPTH} levels of arrays and objects`)
  if (type === 'picture' && depth > 0) throw new Error(`registerTool: ${at}: a picture can't be inside a list or object`)
  let item: CheckedInput | undefined
  if (type === 'array') {
    // The short forms take the array's own limits and choices.
    if (items === 'string' || items === 'number') {
      item = checkInputDefinition(at, { type: items, enum: options, maxLength: declared.maxLength }, depth + 1, false)
    } else if (isRecord(items)) item = checkInputDefinition(`${at}'s items`, items, depth + 1, false)
    else throw new Error(`registerTool: ${at}: an array needs items: "string", "number" or a definition`)
  }
  if (type === 'object' && !isRecord(properties)) throw new Error(`registerTool: ${at}: an object needs properties`)
  if (options !== undefined && type !== 'array') {
    if (!Array.isArray(options) || !options.length || (type !== 'string' && type !== 'number') || !options.every((o) => typeof o === type)) {
      throw new Error(`registerTool: ${at}: enum must be a list of ${type} values`)
    }
  }
  return {
    type,
    description: described || declared.description !== undefined ? text(declared.description, `${at}'s description`, TOOL_LIMITS.inputDescription) : '',
    optional: declared.optional === true,
    ...(item ? { items: item } : {}),
    ...(type === 'object' ? { properties: checkFields(properties as Record<string, unknown>, `fields in ${at}`, depth + 1) } : {}),
    ...(options && type !== 'array' ? { enum: [...options] as CheckedInput['enum'] } : {}),
    maxLength: limit(declared.maxLength, `${at}'s maxLength`, TOOL_LIMITS.textDefault, 1, TOOL_LIMITS.textMax),
    maxItems: limit(declared.maxItems, `${at}'s maxItems`, TOOL_LIMITS.itemsDefault, 1, TOOL_LIMITS.itemsMax),
  }
}

/** Throws, saying what's wrong, for a definition that can't be offered. */
export function checkDefinition(definition: ClaudeToolDefinition): CheckedTool {
  if (!isRecord(definition)) throw new Error('registerTool takes { name, description, input?, run }')
  const { name, run, input = {} } = definition
  if (typeof name !== 'string' || !TOOL_NAME.test(name)) {
    throw new Error('registerTool: name must be lowercase letters, digits and "_", starting with a letter, at most 64')
  }
  if (typeof run !== 'function') throw new Error(`registerTool: "${name}" needs a run function`)
  if (!isRecord(input)) throw new Error('registerTool: input must be an object of inputs by name')
  return {
    name,
    description: text(definition.description, 'description', TOOL_LIMITS.description),
    // A copy: what the user approves mustn't change if the plugin changes its object.
    input: checkFields(input, 'inputs', 0),
    timeoutMs: limit(definition.timeoutMs, 'timeoutMs', TOOL_LIMITS.timeoutDefaultMs, 1000, TOOL_LIMITS.timeoutMaxMs),
    maxResultChars: limit(definition.maxResultChars, 'maxResultChars', TOOL_LIMITS.resultDefault, 100, TOOL_LIMITS.resultMax),
    readOnly: definition.readOnly === true,
    run,
  }
}

/** "attached:2", or a path in the chat's folder that stays in it. */
export const ATTACHED = /^attached:([1-9]\d{0,2})$/

/** `value` checked against its definition, as a copy. */
function checkValue(value: unknown, input: CheckedInput, what: string): unknown {
  const { type } = input
  if (type === 'array') {
    if (!Array.isArray(value)) throw new Error(`${what} must be a list`)
    if (value.length > input.maxItems) throw new Error(`${what} has more than ${input.maxItems} items`)
    return Array.from(value, (item, i) => checkValue(item, input.items!, `${what.replace(/,$/, '')}, item ${i + 1},`))
  }
  if (type === 'object') {
    if (!isRecord(value)) throw new Error(`${what} must be an object`)
    return checkFieldValues(input.properties!, value, (name) => `${what.replace(/,$/, '')}, field "${name}",`)
  }
  const kind = type === 'picture' ? 'string' : type
  if (kind === 'number' ? !Number.isFinite(value) : typeof value !== kind) throw new Error(`${what} must be a ${kind}`)
  if (typeof value === 'string' && value.length > input.maxLength) throw new Error(`${what} is longer than ${input.maxLength} characters`)
  if (input.enum && !(input.enum as unknown[]).includes(value)) throw new Error(`${what} must be one of ${input.enum.map((o) => JSON.stringify(o)).join(', ')}`)
  if (type === 'picture') {
    const path = value as string
    if (!ATTACHED.test(path) && (!/\.(png|jpe?g|gif|webp)$/i.test(path) || /^([\\/]|[A-Za-z]:)|(^|[\\/])\.\.([\\/]|$)|:/.test(path))) {
      throw new Error(`${what} must be "attached:1" (the newest picture the user attached) or the relative path of an image in the chat's folder`)
    }
  }
  return value
}

function checkFieldValues(fields: Record<string, CheckedInput>, values: Record<string, unknown>, what: (name: string) => string): Record<string, unknown> {
  const unknown = Object.keys(values).filter((k) => !Object.hasOwn(fields, k))
  if (unknown.length) throw new Error(`there's no input called ${unknown.map((k) => `"${k.slice(0, 80)}"`).join(', ')}`)
  const checked: Record<string, unknown> = {}
  for (const [name, input] of Object.entries(fields)) {
    const value = Object.hasOwn(values, name) ? values[name] : undefined
    if (value !== undefined) checked[name] = checkValue(value, input, what(name))
    else if (!input.optional) throw new Error(`${what(name)} is missing`)
  }
  return checked
}

/** The inputs of a call, checked against what the tool declared. Throws with a reason Claude can act on. */
export function checkInput(tool: CheckedTool, given: unknown): Record<string, unknown> {
  const values = given === undefined || given === null ? {} : given
  if (!isRecord(values)) throw new Error('input must be an object of values by name')
  const checked = checkFieldValues(tool.input, values, (name) => `input "${name}"`)
  if (JSON.stringify(checked).length > TOOL_LIMITS.callMax) throw new Error(`the inputs together are longer than ${TOOL_LIMITS.callMax} characters`)
  return checked
}

/** A picture's bytes as base64, checked to be one of the kinds Tinkr passes on. */
export function pictureOf(name: string, bytes: Uint8Array): ToolPicture {
  const mediaType = pictureType(bytes) as ToolPicture['mediaType'] | null
  if (!mediaType) throw new Error(`${name} isn't a PNG, JPEG, GIF or WebP picture`)
  if (base64Length(bytes.length) > TOOL_LIMITS.pictureMax) throw new Error(`${name} is too big`)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { name, mediaType, data: btoa(binary) }
}

/** The type a picture's first bytes say it is. */
function pictureType(b: Uint8Array): string | null {
  const head = String.fromCharCode(...b.subarray(0, 12))
  if (head.startsWith('\x89PNG')) return 'image/png'
  if (head.startsWith('\xff\xd8')) return 'image/jpeg'
  if (head.startsWith('GIF8')) return 'image/gif'
  if (head.startsWith('RIFF') && head.slice(8) === 'WEBP') return 'image/webp'
  return null
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

function checkAttachment(given: unknown, what: string): { attachment: ReportAttachment; label: string } {
  if (!isRecord(given)) throw new Error(`${what} must be { type, mediaType, data }`)
  const { type, mediaType, label } = given
  let { data } = given
  if (type !== 'image') throw new Error(`${what}: type must be "image", the only kind there is so far`)
  if (mediaType !== 'image/png' && mediaType !== 'image/jpeg' && mediaType !== 'image/gif' && mediaType !== 'image/webp') {
    throw new Error(`${what}: mediaType must be "image/png", "image/jpeg", "image/gif" or "image/webp"`)
  }
  if (typeof data !== 'string') throw new Error(`${what}: data must be base64 text or a data: URL`)
  const prefix = `data:${mediaType};base64,`
  if (data.startsWith(prefix)) data = data.slice(prefix.length)
  const base64 = data as string
  if (base64.length > TOOL_LIMITS.pictureMax) throw new Error(`${what} is more than ${TOOL_LIMITS.pictureMax} characters of base64`)
  if (base64.length % 4 !== 0 || !BASE64.test(base64)) throw new Error(`${what}: data isn't base64, or is a data: URL of another type than ${mediaType}`)
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  const size = pictureType(bytes) === mediaType ? pictureSize(bytes) : null
  if (!size) throw new Error(`${what}: data isn't an ${mediaType} picture`)
  if (Math.max(size.width, size.height) > TOOL_LIMITS.pictureEdge) {
    throw new Error(`${what} is ${size.width}x${size.height} px; the most is ${TOOL_LIMITS.pictureEdge} px on a side`)
  }
  if (label !== undefined && typeof label !== 'string') throw new Error(`${what}: label must be text`)
  // One line, so a label can't pass itself off as another.
  const said = (label ?? '').replace(/\s+/g, ' ').trim().slice(0, TOOL_LIMITS.label)
  return { attachment: { type: 'image', mediaType, data: base64 }, label: said }
}

export interface CheckedResult {
  ok: boolean
  message: string
  attachments: { attachment: ReportAttachment; label: string }[]
  /** Attachments dropped because the tool reported failure. */
  leftOut: number
}

/**
 * What `run` returned, with the message cut to the tool's limit. Throws if it isn't
 * `{ ok, message, attachments? }` or an attachment is unusable: a result is never sent
 * with some of its pictures silently missing.
 */
export function checkResult(tool: CheckedTool, result: unknown): CheckedResult {
  if (!isRecord(result) || typeof result.ok !== 'boolean' || typeof result.message !== 'string') {
    throw new Error('the tool must return { ok: true or false, message: "text" }')
  }
  const { ok, message } = result as { ok: boolean; message: string }
  const most = ok ? tool.maxResultChars : Math.min(tool.maxResultChars, TOOL_LIMITS.errorMax)
  const cut = message.length > most ? `${message.slice(0, most)}\n[Tinkr cut this off: it was ${message.length} characters, and the limit is ${most}.]` : message

  const given = result.attachments ?? []
  if (!Array.isArray(given)) throw new Error('attachments must be a list')
  // The API takes only text in a failed tool result.
  if (!ok) return { ok, message: cut, attachments: [], leftOut: given.length }
  if (given.length > TOOL_LIMITS.attachments) throw new Error(`at most ${TOOL_LIMITS.attachments} attachments`)
  const attachments = Array.from(given, (a, i) => checkAttachment(a, `attachment ${i + 1}`))
  const total = attachments.reduce((sum, a) => sum + a.attachment.data.length, 0)
  if (total > TOOL_LIMITS.attachmentsMax) throw new Error(`the attachments together are more than ${TOOL_LIMITS.attachmentsMax} characters of base64`)
  return { ok, message: cut, attachments, leftOut: 0 }
}
