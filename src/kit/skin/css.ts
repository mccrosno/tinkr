// A skin's CSS: kept to the skin's own elements, put in its cascade layer, and held to the
// same web-address rule as theme CSS (D2). docs/design/skins-3.1.0.md §1.7 and §2.1.
//
// Scoping. `@scope` would do this in the browser, but whether WebKitGTK has it isn't
// verified (Chromium 118+ and Safari 17.4+ do), so every selector is prefixed here instead:
// `.orr-opt` becomes `:where(.tk-skin-orrery-ring) .orr-opt`. `:where()` adds no specificity, so
// the author's selectors weigh what they look like. The skin's root is inside the scope
// element (a `display: contents` wrapper), so a plain `.orr-ring` matches it.
//
// Layers. Tinkr's own CSS is `@layer tinkr`, components' `tinkr-components`, skins'
// `tinkr-skins`: each beats the one before, and unlayered CSS (themes, `api.styles`) beats all.

import { cssRemoteProblem, type RemoteHosts } from '../../theme/remote'

export const SKIN_LAYERS = '@layer tinkr, tinkr-components, tinkr-skins;'

/** The class on a skin's scope element: "orrery.ring" → "tk-skin-orrery-ring". */
export const skinClass = (id: string) => `tk-skin-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`
/**
 * The scope element's class for its target: "view:rail" → "tk-skin-for-view-rail". Every
 * target's own skin is "default", so CSS is scoped to the id and the target together, or one
 * target's `.card` would reach another's.
 */
export const targetClass = (target: string) => `tk-skin-for-${target.replace(/[^A-Za-z0-9_-]/g, '-')}`

/** At-rules whose blocks hold rules, to scope inside. */
const NESTING = /^@(media|supports|container|layer|document)\b/i
/** At-rules left as written (they hold no selectors). */
const AS_IS = /^@(keyframes|-webkit-keyframes|font-face|property|counter-style|font-feature-values|page)\b/i
/** Selectors a skin can't reach: the page outside it. */
const OUTSIDE = /(^|[\s>+~,(])(:root|html|body)(?![\w-])/i

export class SkinCssError extends Error {}

/** Split at top-level commas (not inside parentheses, brackets or strings). */
function splitList(text: string): string[] {
  const out: string[] = []
  let depth = 0
  let quote = ''
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (c === ',' && depth === 0) {
      out.push(text.slice(start, i))
      start = i + 1
    }
  }
  out.push(text.slice(start))
  return out
}

/** The index of the `}` that closes the block opened just before `from`. */
function blockEnd(css: string, from: number): number {
  let depth = 1
  let quote = ''
  for (let i = from; i < css.length; i++) {
    const c = css[i]!
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i
  }
  throw new SkinCssError('A "{" is never closed')
}

function scopeRules(css: string, scope: string): string {
  let out = ''
  let i = 0
  while (i < css.length) {
    const open = css.indexOf('{', i)
    const semi = css.indexOf(';', i)
    // A statement at-rule (`@layer a, b;`, `@import …;`).
    if (semi >= 0 && (open < 0 || semi < open)) {
      const statement = css.slice(i, semi).trim()
      if (/^@import\b/i.test(statement)) throw new SkinCssError('A skin\'s CSS can\'t @import: put it all in the skin')
      if (/^@charset\b|^@layer\b/i.test(statement)) out += `${statement};\n`
      else if (statement) throw new SkinCssError(`"${statement.slice(0, 40)}" isn't a rule`)
      i = semi + 1
      continue
    }
    if (open < 0) {
      if (css.slice(i).trim()) throw new SkinCssError(`"${css.slice(i).trim().slice(0, 40)}" isn't a rule`)
      break
    }
    const head = css.slice(i, open).trim()
    const end = blockEnd(css, open + 1)
    const body = css.slice(open + 1, end)
    if (AS_IS.test(head)) out += `${head} {${body}}\n`
    else if (NESTING.test(head)) out += `${head} {\n${scopeRules(body, scope)}}\n`
    else if (head.startsWith('@')) throw new SkinCssError(`A skin's CSS can't use ${head.split(/\s/)[0]}`)
    else {
      const selectors = splitList(head).map((s) => s.trim()).filter(Boolean)
      if (!selectors.length) throw new SkinCssError('A rule has no selector')
      for (const s of selectors) if (OUTSIDE.test(s)) throw new SkinCssError(`"${s.slice(0, 40)}" reaches outside the skin: a skin's CSS styles only what it draws`)
      out += `${selectors.map((s) => `:where(.${scope}) ${s}`).join(', ')} {${body}}\n`
    }
    i = end + 1
  }
  return out
}

/**
 * A skin's CSS, scoped to `id`'s elements and in `@layer tinkr-skins`, or a SkinCssError. URLs
 * follow the theme rule: the theme's own files (`./`) and the hosts it lists in `remote`.
 */
export function scopeSkinCss(css: string, id: string, hosts: RemoteHosts = { exact: new Set(), under: [] }, target?: string): string {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const problem = cssRemoteProblem(text, hosts)
  if (problem) throw new SkinCssError(`The skin's CSS loads ${problem}`)
  return `${SKIN_LAYERS}\n@layer tinkr-skins {\n${scopeRules(text, target ? `${skinClass(id)}.${targetClass(target)}` : skinClass(id))}}\n`
}

const sheets = new Map<string, { el: HTMLStyleElement; users: number }>()

/** Put a skin's scoped CSS in the page while something uses it. Returns what takes it out again. */
export function useSkinCss(id: string, scoped: string): () => void {
  let sheet = sheets.get(id)
  if (!sheet) {
    const el = document.createElement('style')
    el.setAttribute('data-tk-skin-css', id)
    el.textContent = scoped
    document.head.append(el)
    sheet = { el, users: 0 }
    sheets.set(id, sheet)
  } else if (sheet.el.textContent !== scoped) sheet.el.textContent = scoped
  sheet.users++
  let done = false
  return () => {
    if (done) return
    done = true
    const s = sheets.get(id)
    if (s && --s.users <= 0) {
      s.el.remove()
      sheets.delete(id)
    }
  }
}

/** Whether this engine has `@scope` (reported by the dev hook; the prefixing above doesn't need it). */
export const hasCssScope = () => typeof window !== 'undefined' && 'CSSScopeRule' in window
