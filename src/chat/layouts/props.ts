// What follows a layout's name on its opening line (`:::beside right center`, or
// `:::beside{side=right align=center}`), read against the props the layout declares. It is
// the agent's writing, so it is only ever read as data: a prop nobody declared is dropped,
// and a value that doesn't fit falls back to the default. Pure, tested in test/layoutsProps.test.ts.

/** One prop a layout takes. The kind is told by its key. */
export type LayoutPropSpec =
  /** One of these words. */
  | { enum: readonly string[]; default: string }
  /** A number between the two, clamped into them. */
  | { number: readonly [number, number]; default: number }
  /** On when its name is written (`:::row wrap`), or `name=true`. */
  | { flag: true; default?: boolean }
  /** A short piece of text, at most this many characters. */
  | { text: number; default?: string }

export type LayoutPropValue = string | number | boolean
export type LayoutProps = Record<string, LayoutPropValue>
export type LayoutPropSpecs = Record<string, LayoutPropSpec>

/** Props a layout may declare, at most (a plugin's spec is checked too). */
export const MAX_LAYOUT_PROPS = 12

const TOKEN = /([A-Za-z][\w-]*)=(?:"([^"]*)"|'([^']*)'|([^\s{}]*))|"([^"]*)"|'([^']*)'|([^\s{}]+)/g

/** The words and `key=value` pairs written after a layout's name: `{ words, pairs }`, in order. */
function tokens(raw: string) {
  const words: string[] = []
  const pairs: [string, string][] = []
  for (const m of raw.slice(0, 400).matchAll(TOKEN)) {
    if (m[1] !== undefined) pairs.push([m[1].toLowerCase(), m[2] ?? m[3] ?? m[4] ?? ''])
    else words.push((m[5] ?? m[6] ?? m[7] ?? '').toLowerCase())
  }
  return { words, pairs }
}

const clean = (value: string, max: number) => [...value].filter((c) => c >= ' ' && c !== '\u007f').join('').trim().slice(0, max)

/** A value for one prop, or undefined if it doesn't fit what the prop takes. */
function fit(spec: LayoutPropSpec, value: string): LayoutPropValue | undefined {
  if ('enum' in spec) return spec.enum.find((o) => o.toLowerCase() === value.toLowerCase())
  if ('number' in spec) {
    const n = Number(value)
    return value.trim() !== '' && Number.isFinite(n) ? Math.min(spec.number[1], Math.max(spec.number[0], n)) : undefined
  }
  if ('flag' in spec) return /^(true|yes|on|1)$/i.test(value) ? true : /^(false|no|off|0)$/i.test(value) ? false : undefined
  return clean(value, spec.text)
}

function defaultOf(spec: LayoutPropSpec): LayoutPropValue {
  if ('enum' in spec) return spec.default
  if ('number' in spec) return spec.default
  if ('flag' in spec) return spec.default ?? false
  return spec.default ?? ''
}

/**
 * Every declared prop with a value: what was written where it fits, the default otherwise.
 * A bare word sets the first prop that takes it (`right` sets `side`), or turns on a flag of
 * that name. Written twice, the later wins.
 */
export function resolveProps(raw: string, specs: LayoutPropSpecs = {}): LayoutProps {
  const names = Object.keys(specs).slice(0, MAX_LAYOUT_PROPS)
  const out: LayoutProps = {}
  for (const name of names) out[name] = defaultOf(specs[name]!)
  const { words, pairs } = tokens(raw)
  const set = (name: string, value: string) => {
    const spec = specs[name]
    const fitted = spec ? fit(spec, value) : undefined
    if (fitted !== undefined && names.includes(name)) out[name] = fitted
  }
  for (const word of words) {
    const flag = names.find((n) => n.toLowerCase() === word && 'flag' in specs[n]!)
    if (flag) out[flag] = true
    else {
      const taker = names.find((n) => 'enum' in specs[n]! && fit(specs[n]!, word) !== undefined)
      if (taker) set(taker, word)
    }
  }
  for (const [key, value] of pairs) {
    const name = names.find((n) => n.toLowerCase() === key)
    if (name) set(name, value)
  }
  return out
}
