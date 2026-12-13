// Checking a component's props against its tiny schema (`PropSpec`). Pure logic, no page.
//
// Rules: a wrong type is brought to the right one only if nothing is lost ("3" for a
// number, 1 for a boolean is not), otherwise the default is used and the problem is
// reported. An unknown prop is reported too, once per consumer (the caller dedupes). A
// required prop with no value is a problem and the component isn't built.

import type { PropSpec } from '../plugins/api'

export interface Checked {
  props: Record<string, unknown>
  /** Messages for the Console: what was wrong, and what was done about it. */
  warnings: string[]
  /** Unusable props: the component isn't built (a required prop is missing). */
  errors: string[]
}

const TYPES = new Set(['string', 'number', 'boolean', 'enum', 'array', 'object', 'function', 'any'])

/** Is a definition's schema itself well-formed? Returns what's wrong, or null. */
export function schemaProblem(props: Record<string, PropSpec> | undefined): string | null {
  for (const [name, spec] of Object.entries(props ?? {})) {
    if (!/^[a-zA-Z][a-zA-Z0-9]*$/.test(name)) return `prop "${name}": names are letters and digits, starting with a letter`
    if (!spec || typeof spec !== 'object' || !TYPES.has(spec.type)) return `prop "${name}": type must be one of ${[...TYPES].join(', ')}`
    if (spec.type === 'enum' && (!Array.isArray(spec.values) || !spec.values.length)) return `prop "${name}": an enum needs "values"`
  }
  return null
}

function coerce(name: string, spec: PropSpec, value: unknown): { ok: true; value: unknown; note?: string } | { ok: false; why: string } {
  switch (spec.type) {
    case 'any':
      return { ok: true, value }
    case 'string':
      if (typeof value === 'string') return { ok: true, value }
      if (typeof value === 'number' && Number.isFinite(value)) return { ok: true, value: String(value), note: `${name}: a number was used as text` }
      return { ok: false, why: 'should be text' }
    case 'number': {
      let n = value
      if (typeof n === 'string' && n.trim() !== '' && Number.isFinite(Number(n))) n = Number(n)
      if (typeof n !== 'number' || !Number.isFinite(n)) return { ok: false, why: 'should be a number' }
      let out = n
      if (spec.min !== undefined) out = Math.max(spec.min, out)
      if (spec.max !== undefined) out = Math.min(spec.max, out)
      return { ok: true, value: out }
    }
    case 'boolean':
      if (typeof value === 'boolean') return { ok: true, value }
      if (value === 'true' || value === '') return { ok: true, value: true } // an attribute: <x disabled>
      if (value === 'false') return { ok: true, value: false }
      return { ok: false, why: 'should be true or false' }
    case 'enum':
      return typeof value === 'string' && spec.values!.includes(value) ? { ok: true, value } : { ok: false, why: `should be one of ${spec.values!.join(', ')}` }
    case 'array':
      return Array.isArray(value) ? { ok: true, value } : { ok: false, why: 'should be a list' }
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value) ? { ok: true, value } : { ok: false, why: 'should be an object' }
    case 'function':
      return typeof value === 'function' ? { ok: true, value } : { ok: false, why: 'should be a function' }
  }
}

/**
 * Fill in defaults and check `given`. `eventProps` are the `on<Event>` names the component
 * accepts besides its schema's.
 */
export function checkProps(schema: Record<string, PropSpec> | undefined, given: Record<string, unknown> | undefined, eventProps: string[] = []): Checked {
  const specs = schema ?? {}
  const input = given ?? {}
  const props: Record<string, unknown> = {}
  const warnings: string[] = []
  const errors: string[] = []
  for (const [name, spec] of Object.entries(specs)) {
    const value = input[name]
    if (value === undefined || value === null) {
      if (spec.required && spec.default === undefined) errors.push(`${name} is required`)
      else if (spec.default !== undefined) props[name] = spec.default
      continue
    }
    const result = coerce(name, spec, value)
    if (result.ok) {
      props[name] = result.value
      if (result.note) warnings.push(result.note)
    } else if (spec.default !== undefined) {
      props[name] = spec.default
      warnings.push(`${name} ${result.why}; the default was used`)
    } else if (spec.required) errors.push(`${name} ${result.why}`)
    else warnings.push(`${name} ${result.why}; it was ignored`)
  }
  for (const name of Object.keys(input)) {
    if (name in specs) continue
    if (eventProps.includes(name)) {
      if (typeof input[name] === 'function') props[name] = input[name]
      else warnings.push(`${name} should be a function; it was ignored`)
    } else if (input[name] !== undefined) warnings.push(`${name} isn't a prop of this component; it was ignored`)
  }
  return { props, warnings, errors }
}

/** "change" → "onChange". */
export const eventProp = (event: string) => 'on' + event.replace(/(^|-)([a-z0-9])/g, (_m, _d, c: string) => c.toUpperCase())
