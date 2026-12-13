// Describing a component in words and code, for the Components panel and for Claude's
// list_components: the snippet made from its example, and short forms of its props.
// Pure logic, no page (tested in test/kitGallery.test.ts and test/componentsTool.test.ts).
//
// An example is data: it's only ever turned into JSON text here, never run.

import type { ComponentInfo, PropSpec } from '../plugins/api'
import { eventProp } from './schema'

/** Longer one-line JSON than this is written over several lines. */
const ONE_LINE = 72
/** A snippet longer than this isn't worth pasting; it says so instead. */
const MAX_SNIPPET = 4000

/**
 * Plain data as JSON text: functions, symbols and `undefined` are left out (as JSON does
 * in objects; in lists they become null). Null when it can't be written (a loop, a BigInt).
 */
export function dataJson(value: unknown, indent?: number): string | null {
  try {
    const text = JSON.stringify(value, (_key, v: unknown) => (typeof v === 'function' || typeof v === 'symbol' ? undefined : v), indent)
    return text === undefined ? null : text
  } catch {
    return null
  }
}

/** A fresh copy of an example, as plain data (what the snippet shows is what is used). */
export function exampleProps(example: unknown): Record<string, unknown> {
  const text = dataJson(example ?? {})
  if (text === null) return {}
  const copy: unknown = JSON.parse(text)
  return copy && typeof copy === 'object' && !Array.isArray(copy) ? (copy as Record<string, unknown>) : {}
}

/**
 * Required props an example can't hold: functions (`resolve`, `suggest`...). The snippet
 * writes a stub for each, and the Components panel gives its example a stand-in.
 */
export function missingFunctions(props: Record<string, PropSpec> | undefined, example: Record<string, unknown>): [string, PropSpec][] {
  return Object.entries(props ?? {}).filter(([name, spec]) => spec.type === 'function' && spec.required && example[name] === undefined)
}

/** The props as code: one line when short, else indented, with a stub for each required function. */
function propsText(example: unknown, specs: Record<string, PropSpec> | undefined): string {
  const props = exampleProps(example)
  const stubs = missingFunctions(specs, props).map(([name, spec]) => {
    // The description goes in a comment, so it mustn't be able to end it.
    const note = clip((spec.description ?? 'a function').replace(/\*\//g, '* /').replace(/\s+/g, ' '), 120)
    return `  ${name}: (...args) => { /* ${note} */ },`
  })
  if (!stubs.length) {
    if (!Object.keys(props).length) return '{}'
    const flat = dataJson(props)!
    return flat.length <= ONE_LINE ? flat : dataJson(props, 2)!
  }
  // JSON's own lines without the closing brace, then the stubs (a trailing comma is fine in code).
  const open = Object.keys(props).length ? `${dataJson(props, 2)!.slice(0, -2)},\n` : '{\n'
  return `${open}${stubs.join('\n')}\n}`
}

/** Code that makes the component as its example does, ready to paste into a plugin. */
export function snippet(info: Pick<ComponentInfo, 'id' | 'kind' | 'example'> & { props?: Record<string, PropSpec> }): string {
  const props = propsText(info.example, info.props)
  const code =
    info.kind === 'behavior'
      ? `api.components.attach('${info.id}', element, ${props})`
      : `const ${handleName(info.id)} = api.components.create('${info.id}', ${props})\nparent.append(${handleName(info.id)}.el)`
  if (code.length > MAX_SNIPPET) {
    return info.kind === 'behavior' ? `api.components.attach('${info.id}', element, { /* its example is too long to show */ })` : `api.components.create('${info.id}', { /* its example is too long to show */ })`
  }
  return code
}

/** "tk-segmented" → "segmented", "weather-wind-rose" → "windRose": a variable name for the handle. */
function handleName(id: string): string {
  const words = id.split('-').slice(1)
  const name = words.map((w, i) => (i ? w[0]!.toUpperCase() + w.slice(1) : w)).join('')
  // Words may start with a digit ("tk-3d"), which can't start a name.
  return /^[a-z]/.test(name) ? name : `c${name}`
}

/** A prop's type in short: "string", "s|m" for an enum, "number 0..10". */
export function propType(spec: PropSpec): string {
  if (spec.type === 'enum') return (spec.values ?? []).join('|')
  if (spec.type === 'number' && (spec.min !== undefined || spec.max !== undefined)) return `number ${spec.min ?? ''}..${spec.max ?? ''}`
  return spec.type
}

/** The default as code, or '' for none. */
export function propDefault(spec: PropSpec): string {
  if (spec.default === undefined) return ''
  return dataJson(spec.default) ?? String(spec.default)
}

/** "size: s|m = \"m\"", "options: array (required)". */
export function propSummary(name: string, spec: PropSpec): string {
  const fallback = propDefault(spec)
  return `${name}: ${propType(spec)}${fallback ? ` = ${fallback}` : ''}${spec.required ? ' (required)' : ''}`
}

/** Each event as its callback prop and its DOM event: { event: 'change', prop: 'onChange', dom: 'tk-change' }. */
export function eventRows(events: string[]): { event: string; prop: string; dom: string }[] {
  return events.map((event) => ({ event, prop: eventProp(event), dom: `tk-${event}` }))
}

/** Every word of `query` is in the component's id, provider, docs, props or events (any case). */
export function matchesQuery(info: ComponentInfo, query: string, providerTitle = ''): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const text = [info.id, info.provider, providerTitle, info.docs, info.kind, info.status, ...Object.keys(info.props), ...info.events].join(' ').toLowerCase()
  return words.every((w) => text.includes(w))
}

/** `text` cut to `max` characters, with an ellipsis. */
export function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…` : text
}
