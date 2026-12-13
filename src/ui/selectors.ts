// Checking a plugin's stylesheet for rules that do nothing: part names Tinkr doesn't
// have, and selectors that match nothing on screen. The browser has parsed the CSS
// already; this reads the selectors out of its rules. No DOM here, so it can be tested.

import { PARTS } from './parts'

/** What's read of a CSS rule (a real CSSRule fits). */
export interface Rule {
  selectorText?: string
  cssRules?: ArrayLike<Rule>
}

/** Where the quoted string starting at `i` ends (the index after its closing quote). */
function afterString(s: string, i: number) {
  const quote = s[i]
  for (i++; i < s.length; i++) {
    if (s[i] === '\\') i++
    else if (s[i] === quote) return i + 1
  }
  return s.length
}

/** Where the "(" or "[" at `i` is closed (the index after the closing one). */
function afterGroup(s: string, i: number) {
  let depth = 0
  while (i < s.length) {
    const c = s[i]
    if (c === '"' || c === "'") {
      i = afterString(s, i)
      continue
    }
    if (c === '\\') i++
    else if (c === '(' || c === '[') depth++
    else if ((c === ')' || c === ']') && --depth === 0) return i + 1
    i++
  }
  return s.length
}

/** "a, b:is(c, d)" -> ["a", "b:is(c, d)"] */
export function splitSelectors(list: string) {
  const found: string[] = []
  let start = 0
  for (let i = 0; i < list.length; ) {
    const c = list[i]
    if (c === '"' || c === "'") i = afterString(list, i)
    else if (c === '(' || c === '[') i = afterGroup(list, i)
    else if (c === '\\') i += 2
    else {
      if (c === ',') {
        found.push(list.slice(start, i))
        start = i + 1
      }
      i++
    }
  }
  found.push(list.slice(start))
  return found.map((s) => s.trim()).filter(Boolean)
}

/** Enough for any stylesheet written by hand, and a limit on nesting multiplying out. */
const MAX_SELECTORS = 500

/**
 * Every selector in the rules, including those inside `@media` and the like. A nested
 * rule's selector is joined onto its parent's, near enough for finding what matches.
 */
export function selectorsIn(rules: ArrayLike<object>, parents: string[] = [], out: string[] = []) {
  for (const rule of Array.from(rules) as Rule[]) {
    let own = parents
    if (rule.selectorText !== undefined) {
      const written = splitSelectors(rule.selectorText)
      own = parents.length
        ? parents.flatMap((p) => written.map((s) => (s.includes('&') ? s.replaceAll('&', () => p) : `${p} ${s}`)))
        : written
      own = own.slice(0, MAX_SELECTORS - out.length)
      out.push(...own)
    }
    if (rule.cssRules) selectorsIn(rule.cssRules, own, out)
  }
  return out
}

/** Attributes that come and go while the app is used, like `:hover` does. */
const STATE = /^\[\s*data-tk-(state|activity)\b/

/**
 * The selector without what's only sometimes true (pseudo-classes, pseudo-elements and
 * the state attributes), so that what's left can be looked for on screen at any moment.
 * Null if nothing worth looking for is left.
 */
export function withoutStates(selector: string): string | null {
  let out = ''
  /** The compound selector being read ("div.a[b]"), and whether something was taken out of it. */
  let compound = ''
  let removed = false
  const finish = () => {
    // "a > ::before" becomes "a > *", not "a >".
    out += compound || (removed ? '*' : '')
    compound = ''
    removed = false
  }
  for (let i = 0; i < selector.length; ) {
    const c = selector[i]
    if (c === '\\') {
      compound += selector.slice(i, i + 2)
      i += 2
    } else if (c === ':') {
      while (selector[i] === ':') i++
      while (i < selector.length && /[\w-]/.test(selector[i])) i++
      if (selector[i] === '(') i = afterGroup(selector, i)
      removed = true
    } else if (c === '[') {
      const end = afterGroup(selector, i)
      const attribute = selector.slice(i, end)
      if (STATE.test(attribute)) removed = true
      else compound += attribute
      i = end
    } else if (/[\s>+~]/.test(c)) {
      finish()
      out += c
      i++
    } else {
      compound += c
      i++
    }
  }
  finish()
  out = out.trim()
  return /^[\s>+~*]*$/.test(out) ? null : out
}

const PART_ATTRIBUTE = /\[\s*data-tk-part\s*~?=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+))/g

/** Components carry parts named from their ids (`component.tk-segmented.option`), which can't be listed here. */
const isComponentPart = (name: string) => name.startsWith('component.')

/** The part names a selector asks for that Tinkr doesn't have. */
export function unknownParts(selector: string) {
  return [...selector.matchAll(PART_ATTRIBUTE)].flatMap((m) =>
    (m[1] ?? m[2] ?? m[3] ?? '').split(/\s+/).filter((name) => name && !Object.hasOwn(PARTS, name) && !isComponentPart(name)),
  )
}

/**
 * `unknown`: part names that don't exist. `unmatched`: selectors (as written) that match
 * nothing now. `matches` may throw for a selector it can't read; that one is skipped.
 */
export function checkSelectors(selectors: string[], matches: (selector: string) => boolean) {
  const unknown = new Set<string>()
  const unmatched = new Set<string>()
  for (const selector of selectors) {
    const missing = unknownParts(selector)
    for (const name of missing) unknown.add(name)
    // Already explained by the unknown name.
    if (missing.length) continue
    const query = withoutStates(selector)
    if (query === null) continue
    try {
      if (!matches(query)) unmatched.add(selector)
    } catch {
      // Not something that can be looked for.
    }
  }
  return { unknown: [...unknown], unmatched: [...unmatched] }
}
