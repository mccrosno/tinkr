// The tools a plugin offers Claude (`api.agent.registerTool`): checking what a plugin
// declares, the inputs of a call and the result. All of it is plain data from plugin
// code or from Claude, so nothing is assumed about its type.

import type { ClaudeToolDefinition, ClaudeToolInput } from './api'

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
} as const

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/
// No leading "__": names such as "__proto__" mean something else to JavaScript.
const INPUT_NAME = /^(?!__)[A-Za-z_][A-Za-z0-9_]{0,63}$/

export type CheckedInput = Required<Pick<ClaudeToolInput, 'type' | 'description' | 'optional'>> &
  Pick<ClaudeToolInput, 'items' | 'enum'> & { maxLength: number; maxItems: number }

export interface CheckedTool {
  name: string
  description: string
  input: Record<string, CheckedInput>
  timeoutMs: number
  maxResultChars: number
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

function checkInputDefinition(name: string, declared: unknown): CheckedInput {
  const at = `input "${name}"`
  if (!INPUT_NAME.test(name)) throw new Error(`registerTool: ${at}: names are letters, digits and "_", not starting with a digit or "__"`)
  if (!isRecord(declared)) throw new Error(`registerTool: ${at} must be { type, description }`)
  const { type, items, enum: options } = declared as Partial<ClaudeToolInput>
  if (type !== 'string' && type !== 'number' && type !== 'boolean' && type !== 'array') {
    throw new Error(`registerTool: ${at}: type must be "string", "number", "boolean" or "array"`)
  }
  if (type === 'array' && items !== 'string' && items !== 'number') throw new Error(`registerTool: ${at}: an array needs items: "string" or "number"`)
  const of = type === 'array' ? items : type
  if (options !== undefined && (!Array.isArray(options) || !options.length || of === 'boolean' || !options.every((o) => typeof o === of))) {
    throw new Error(`registerTool: ${at}: enum must be a list of ${String(of)} values`)
  }
  return {
    type,
    description: text(declared.description, `${at}'s description`, TOOL_LIMITS.inputDescription),
    optional: declared.optional === true,
    ...(type === 'array' ? { items } : {}),
    ...(options ? { enum: [...options] as CheckedInput['enum'] } : {}),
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
  const names = Object.keys(input)
  if (names.length > TOOL_LIMITS.inputs) throw new Error(`registerTool: at most ${TOOL_LIMITS.inputs} inputs`)
  return {
    name,
    description: text(definition.description, 'description', TOOL_LIMITS.description),
    // A copy: what the user approves mustn't change if the plugin changes its object.
    input: Object.fromEntries(names.map((n) => [n, checkInputDefinition(n, input[n])])),
    timeoutMs: limit(definition.timeoutMs, 'timeoutMs', TOOL_LIMITS.timeoutDefaultMs, 1000, TOOL_LIMITS.timeoutMaxMs),
    maxResultChars: limit(definition.maxResultChars, 'maxResultChars', TOOL_LIMITS.resultDefault, 100, TOOL_LIMITS.resultMax),
    run,
  }
}

function checkValue(value: unknown, type: 'string' | 'number' | 'boolean', input: CheckedInput, what: string): void {
  if (type === 'number' ? !Number.isFinite(value) : typeof value !== type) throw new Error(`${what} must be a ${type}`)
  if (typeof value === 'string' && value.length > input.maxLength) throw new Error(`${what} is longer than ${input.maxLength} characters`)
  if (input.enum && !(input.enum as unknown[]).includes(value)) throw new Error(`${what} must be one of ${input.enum.map((o) => JSON.stringify(o)).join(', ')}`)
}

/** The inputs of a call, checked against what the tool declared. Throws with a reason Claude can act on. */
export function checkInput(tool: CheckedTool, given: unknown): Record<string, unknown> {
  const values = given === undefined || given === null ? {} : given
  if (!isRecord(values)) throw new Error('input must be an object of values by name')
  const unknown = Object.keys(values).filter((k) => !Object.hasOwn(tool.input, k))
  if (unknown.length) throw new Error(`there's no input called ${unknown.map((k) => `"${k.slice(0, 80)}"`).join(', ')}`)
  const checked: Record<string, unknown> = {}
  for (const [name, input] of Object.entries(tool.input)) {
    const value = Object.hasOwn(values, name) ? values[name] : undefined
    const what = `input "${name}"`
    if (value === undefined) {
      if (!input.optional) throw new Error(`${what} is missing`)
      continue
    }
    if (input.type === 'array') {
      if (!Array.isArray(value)) throw new Error(`${what} must be a list`)
      if (value.length > input.maxItems) throw new Error(`${what} has more than ${input.maxItems} items`)
      value.forEach((item, i) => checkValue(item, input.items!, input, `${what}, item ${i + 1},`))
      checked[name] = [...value]
    } else {
      checkValue(value, input.type, input, what)
      checked[name] = value
    }
  }
  if (JSON.stringify(checked).length > TOOL_LIMITS.callMax) throw new Error(`the inputs together are longer than ${TOOL_LIMITS.callMax} characters`)
  return checked
}

/** What `run` returned, cut to the tool's limit. Throws if it isn't `{ ok, message }`. */
export function checkResult(tool: CheckedTool, result: unknown): { ok: boolean; message: string } {
  if (!isRecord(result) || typeof result.ok !== 'boolean' || typeof result.message !== 'string') {
    throw new Error('the tool must return { ok: true or false, message: "text" }')
  }
  const { ok, message } = result as { ok: boolean; message: string }
  const most = ok ? tool.maxResultChars : Math.min(tool.maxResultChars, TOOL_LIMITS.errorMax)
  return { ok, message: message.length > most ? `${message.slice(0, most)}\n[Tinkr cut this off: it was ${message.length} characters, and the limit is ${most}.]` : message }
}
