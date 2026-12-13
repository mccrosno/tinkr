// How a card looks, from its own lines (section 5 of docs/card-templates.md):
//
//   skin: blood          (one a plugin added)
//   style box "Roll": fill accent, glow soft
//   css:
//     [data-node="Roll"] text { letter-spacing: 1px; }
//
// These are taken out before the card reads its text, so every card takes them the same way.
// Style lines are Tinkr's own words and become CSS here. A `css:` section is anyone's CSS,
// so it is held to the card: every rule is put under the card's element, and nothing in it
// may load from anywhere (Tinkr's window has no content policy to stop it).

import { splitList } from '../../../shared/data/query'
import { CARD_ICONS } from './cardIcons'
import { cardSkin, skinNames } from './skins'

export interface StyleRule {
  target: 'card' | 'box' | 'line' | 'series' | 'column' | 'rows' | 'legend'
  /** The names it is for; none means every one. */
  names: string[]
  settings: string
  /** For `rows`: the condition its rows meet. */
  where?: string
}

export interface Styling {
  /** The card's text without its styling lines. */
  source: string
  skin: string
  rules: StyleRule[]
  css: string
}

const STYLE = /^style\s+(card|box|line|series|column|legend)\b((?:"[^"]*"|[^:"])*):\s*(\S.*)$/i
/** The condition ends at the first colon that a setting follows, so times in it are fine. */
const ROWS = /^style\s+rows\s+where\s+(.+?):\s*([a-z].*)$/i
const SKIN = /^skin\s*:\s*([a-z][a-z0-9-]*)\s*$/i
const CSS_HEAD = /^css\s*:\s*$/i
/** Lines whose every following line is theirs. */
const TAIL = /^\s*(rows|query)\s*:/i

/** Take the styling lines out of a card's text. In a dashboard, only those above its sections. */
export function takeStyling(source: string, dashboard = false): Styling {
  const lines = source.split('\n')
  const kept: string[] = []
  const rules: StyleRule[] = []
  const css: string[] = []
  const formats: string[] = []
  let skin = ''
  let i = 0
  for (; i < lines.length; i++) {
    const line = lines[i]!.replace(/\r$/, '')
    if (TAIL.test(line) || (dashboard && /^\s*===/.test(line))) break
    const style = STYLE.exec(line)
    const rows = ROWS.exec(line)
    const named = SKIN.exec(line)
    if (rows) {
      rules.push({ target: 'rows', names: [], where: rows[1]!.trim(), settings: rows[2]! })
    } else if (style) {
      const text = style[2]!.trim()
      const quoted = [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]!)
      const names = quoted.length ? quoted : text ? [text] : []
      const rule = { target: style[1]!.toLowerCase() as StyleRule['target'], names, settings: style[3]! }
      rules.push(rule)
      // A column's format changes the words, not the looks, so it is read as a data line.
      if (rule.target === 'column') {
        for (const [key, value] of settingsOf(rule)) if (key === 'format') formats.push(...names.map((n) => `format: ${n} = ${value}`))
      }
    } else if (named) {
      // One nothing offers (its plugin is off) leaves the card in the theme, not in error.
      const name = named[1]!.toLowerCase()
      skin = skinNames().includes(name) ? name : ''
    } else if (CSS_HEAD.test(line)) {
      // The indented lines under it, and no more.
      while (i + 1 < lines.length && /^(\s+\S|\s*$)/.test(lines[i + 1]!)) css.push(lines[++i]!.replace(/\r$/, ''))
    } else kept.push(lines[i]!)
  }
  kept.push(...lines.slice(i))
  const body = kept.length < lines.length ? kept.join('\n') : source
  const data = /^\s*(from|rows)\s*:/im.test(body)
  return { source: data && formats.length ? [...formats, body].join('\n') : body, skin, rules, css: css.join('\n').trim() }
}

/** A rule's settings as [word, rest] pairs. A comma inside a format such as "0,0" stays. */
export function settingsOf({ settings }: StyleRule): [string, string][] {
  const parts: string[] = []
  for (const part of splitList(settings)) {
    if (/^[0#]/.test(part) && parts.length) parts[parts.length - 1] += `,${part}`
    else parts.push(part)
  }
  return parts.map((part) => {
    const [word = '', ...rest] = part.split(/\s+/)
    return [word.toLowerCase(), rest.join(' ')]
  })
}

/** What the rules say about one piece, for the settings a card draws itself. Later wins. */
export function looksFor(rules: StyleRule[] | undefined, target: StyleRule['target'], ...names: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rule of rules ?? []) {
    if (rule.target !== target) continue
    const wanted = target === 'line' && rule.names.length === 1 ? rule.names[0]!.split('->').map((s) => s.trim()) : rule.names
    const mine = !wanted.length || (target === 'line' ? wanted[0] === names[0] && wanted[1] === names[1] : wanted.includes(names[0]!))
    if (mine) for (const [key, value] of settingsOf(rule)) out[key] = value
  }
  return out
}

/** The mark a table puts on rows that meet a condition, made from the condition's words. */
export function rowMark(where: string) {
  let hash = 5381
  for (const c of where) hash = ((hash * 33) ^ c.codePointAt(0)!) >>> 0
  return `w${hash.toString(36)}`
}

const TOKENS: Record<string, string> = {
  accent: '--tk-accent',
  ok: '--tk-ok',
  warn: '--tk-warn',
  danger: '--tk-danger',
  text: '--tk-text',
  muted: '--tk-text-muted',
  surface: '--tk-surface',
  border: '--tk-border',
  ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`chart-${i + 1}`, `--tk-chart-${i + 1}`])),
}
const COLOR = /^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(rgb|rgba|hsl|hsla|oklch|oklab)\([\d\s.,%/+-]*\)|[a-z]{3,24})$/i

/** A theme color by name, or any CSS color; "soft" after it makes a tint. */
export function color(value: string): string {
  const soft = /^(.*?)\s+soft$/i.exec(value)
  const name = (soft ? soft[1]! : value).trim()
  const token = TOKENS[name.toLowerCase()]
  if (!token && !COLOR.test(name)) throw new Error(`"${value}" isn't a color: use a theme color (${Object.keys(TOKENS).slice(0, 8).join(', ')}, chart-1…), a name or #hex.`)
  const paint = token ? `var(${token})` : name
  return soft ? `color-mix(in srgb, ${paint} 22%, transparent)` : paint
}

function amount(value: string, normal: number): number {
  if (!value) return normal
  if (value === 'soft' || value === 'gentle') return 25
  if (value === 'strong') return 80
  const n = Number(value)
  if (!(n >= 0 && n <= 100)) throw new Error(`"${value}" isn't a strength: use soft, strong or 0 to 100.`)
  return n
}

function within(value: string, low: number, high: number, what: string) {
  const n = Number(value.replace(/px$/, ''))
  if (!value || !(n >= low && n <= high)) throw new Error(`"${what}" takes ${low} to ${high}, not "${value}".`)
  return n
}

type Target = StyleRule['target']
/** Where each target's pieces are. `at` picks the card. */
function selectors({ target, names, where }: StyleRule, at: string) {
  const quote = (s: string) => `"${s.replace(/["\\]/g, '\\$&').replace(/\n/g, ' ')}"`
  if (target === 'line') {
    if (!names.length) return [`${at} .tkb-edge`]
    const ends = names.length === 1 ? names[0]!.split('->').map((s) => s.trim().replace(/^"|"$/g, '')) : names
    if (ends.length !== 2) throw new Error('A line is named by both its ends: style line "A" -> "B": …')
    return [`${at} .tkb-edge[data-from=${quote(ends[0]!)}][data-to=${quote(ends[1]!)}]`]
  }
  if (target === 'card') return [at]
  if (target === 'rows') return [`${at} tr[data-tk-match~="${rowMark(where!)}"] td`]
  if (target === 'legend') return [`${at} .tkb-legend`]
  const attribute = { box: 'data-node', series: 'data-series', column: 'data-column' }[target]
  return names.length ? names.map((n) => `${at} [${attribute}=${quote(n)}]`) : [`${at} [${attribute}]`]
}

/** One rule per selector and declaration block, all `!important`: a style line means it. */
function compileRule(rule: StyleRule, scope: string): string[] {
  const { target } = rule
  const out: string[] = []
  const at = selectors(rule, scope)
  const add = (inside: string[], declarations: string) =>
    out.push(`${at.flatMap((s) => inside.map((i) => (i ? `${s}${i}` : s))).join(', ')} { ${declarations.split(';').map((d) => d.trim()).filter(Boolean).map((d) => `${d} !important`).join('; ')} }`)
  /** The part of a target that carries each kind of paint. */
  const surface = { card: [''], box: [' rect', ' polygon', ' ellipse'], line: [''], series: [':not([fill="none"]):not(span)', ' i'], column: [''], rows: [''], legend: [''] }[target]
  const words = { card: ['', ' svg text'], box: [' text', ' .tkb-icon'], line: [''], series: [''], column: [''], rows: [''], legend: [''] }[target]
  const stroke = target === 'series' ? ['[fill="none"]'] : surface
  /** Dashes would break up an arrow's head, so they leave it alone. */
  const dashed = target === 'line' ? [':not(.tkb-head)'] : stroke
  const wrong = (setting: string) => new Error(`"${setting}" doesn't apply to a ${target}.`)
  const only = (setting: string, ...targets: Target[]) => {
    if (!targets.includes(target)) throw wrong(setting)
  }

  const paintAsked = settingsOf(rule).find(([key]) => key === 'color')?.[1]
  for (const [key, value] of settingsOf(rule)) {
    const rest = value ? value.split(/\s+/) : []
    switch (key) {
      case 'fill':
      case 'background':
        only(key, 'card', 'box', 'series', 'column', 'rows')
        if (target === 'column' || target === 'card' || target === 'rows') add([''], `background: ${color(value)}`)
        else {
          add(surface, `fill: ${color(value)}; background-color: ${color(value)}`)
        }
        break
      case 'color':
        if (target === 'series') {
          add(surface, `fill: ${color(value)}; background-color: ${color(value)}`)
          add(stroke, `stroke: ${color(value)}`)
        } else if (target === 'line') add([''], `stroke: ${color(value)}`)
        else add(words, `color: ${color(value)}; fill: ${color(value)}`)
        break
      case 'text':
        only(key, 'card', 'box', 'column', 'rows', 'legend')
        add(words, target === 'box' ? `fill: ${color(value)}` : `color: ${color(value)}; fill: ${color(value)}`)
        break
      case 'border':
        only(key, 'card', 'box', 'column')
        if (target === 'box') add(surface, `stroke: ${color(value)}`)
        else add([''], `border-color: ${color(value)}`)
        break
      case 'gradient': {
        only(key, 'card')
        const stops = value.split(/\s+(?:to\s+)?(?![^()]*\))/).filter(Boolean)
        if (stops.length < 2) throw new Error('"gradient" takes two or more colors.')
        add([''], `background: linear-gradient(160deg, ${stops.map(color).join(', ')})`)
        break
      }
      case 'glow':
      case 'shadow': {
        const words2 = rest.filter((w) => /^(soft|gentle|strong|\d+(\.\d+)?)$/i.test(w))
        const paint = rest.filter((w) => !words2.includes(w)).join(' ')
        const px = Math.round((amount(words2[0]?.toLowerCase() ?? '', 40) / 100) * 18)
        const tone = paint ? color(paint) : key === 'glow' ? 'var(--tk-accent)' : '#000a'
        const down = key === 'shadow' ? Math.round(px / 3) : 0
        if (target === 'card') add([''], `box-shadow: 0 ${down}px ${px}px ${tone}`)
        else add([''], `filter: drop-shadow(0 ${down}px ${Math.ceil(px / 2)}px ${tone})`)
        break
      }
      case 'opacity':
        add([''], `opacity: ${within(value, 0, 100, key) / 100}`)
        break
      case 'square':
        only(key, 'line')
        break
      case 'solid':
      case 'dashed':
      case 'dotted': {
        // On a line, "square" is its corners (the usual ones), not a dash.
        only(key, 'card', 'box', 'line', 'series')
        if (target === 'card') add([''], `border-style: ${key}`)
        else add(dashed, `stroke-dasharray: ${key === 'solid' ? 'none' : key === 'dashed' ? '6 4' : '2 3'}`)
        break
      }
      case 'thickness':
      case 'width': {
        only(key, 'card', 'box', 'line', 'series')
        const n = value === 'thin' ? 1 : value === 'thick' ? 4 : within(value, 0, 10, key)
        if (target === 'card') add([''], `border-width: ${n}px`)
        else add(stroke, `stroke-width: ${n}px`)
        break
      }
      case 'corner':
        only(key, 'card', 'box')
        add(surface, target === 'card' ? `border-radius: ${within(value, 0, 30, key)}px` : `rx: ${within(value, 0, 30, key)}px`)
        break
      case 'shape': {
        only(key, 'box')
        if (!BOX_SHAPES.includes(value)) throw new Error(`"shape" takes ${BOX_SHAPES.join(', ')}.`)
        // Corners are CSS; the other shapes are drawn by the diagram.
        const rx = { pill: 17, round: 8, square: 0 }[value]
        if (rx !== undefined) add([' rect'], `rx: ${rx}px`)
        break
      }
      case 'icon':
        only(key, 'box', 'column')
        if (!Object.hasOwn(CARD_ICONS, value)) throw new Error(`There is no "${value}" icon: use ${Object.keys(CARD_ICONS).join(', ')}.`)
        break
      case 'position':
        only(key, 'box', 'legend')
        if (target === 'legend') {
          if (value !== 'top' && value !== 'bottom') throw new Error('A legend\'s "position" is top or bottom.')
          if (value === 'bottom') {
            // Whatever holds a legend lays it out last, a dashboard's sections included.
            out.push(`${scope}:has(> .tkb-legend), ${scope} :has(> .tkb-legend) { display: flex !important; flex-direction: column !important }`)
            out.push(`${scope} .tkb-legend { order: 1 !important; margin: 8px 0 0 !important }`)
            out.push(`${scope} .tkb-source { order: 2 !important }`)
          }
        } else boxPosition(value)
        break
      case 'curved':
        only(key, 'line')
        break
      case 'arrows':
        only(key, 'line')
        if (value === 'none') add(['.tkb-head'], 'display: none')
        else if (value === 'filled') add(['.tkb-head'], `fill: ${paintAsked ? color(paintAsked) : 'var(--tk-text-muted)'}`)
        else if (value !== 'open') throw new Error('"arrows" takes open, filled or none.')
        break
      case 'label':
        only(key, 'line')
        // Pointing at the line still says it.
        if (value !== 'hide') throw new Error('"label" takes hide. To change the words, write them on the arrow: A ->|words| B.')
        out.push(`${at.map((s) => s.replace('.tkb-edge', '.tkb-edge-label')).join(', ')} { display: none !important }`)
        break
      case 'bar': {
        only(key, 'column')
        const tone = value ? color(value) : 'var(--tk-accent)'
        add(['[data-tk-share]'], `background: linear-gradient(90deg, color-mix(in srgb, ${tone} 38%, transparent) var(--tk-share), transparent var(--tk-share))`)
        break
      }
      case 'format':
        only(key, 'column')
        break
      case 'count':
        only(key, 'card')
        if (value !== 'up') throw new Error('Write "count up".')
        break
      case 'enter': {
        const seconds = value === 'slow' ? 1.1 : value === 'fast' ? 0.25 : 0.55
        add([''], `animation: tk-card-enter calc(${seconds}s * var(--tk-motion)) ease-out backwards`)
        break
      }
      case 'gap':
        only(key, 'card', 'legend')
        add(target === 'card' ? [' .tkb-stats', ' .tkb-dash-grid', ' .tkb-legend'] : [''], `gap: ${within(value, 0, 40, key)}px`)
        break
      case 'show':
        only(key, 'legend')
        add([''], 'display: flex')
        break
      case 'font': {
        const name = value.replace(/^["']|["']$/g, '')
        if (!/^[\w -]{1,60}$/.test(name)) throw new Error(`"${value}" isn't a font name.`)
        add(words, `font-family: "${name}", var(--tk-font)`)
        break
      }
      case 'size':
        // Never under 11px, whatever is asked.
        add(words, `font-size: ${within(value, 11, 32, key)}px`)
        break
      case 'weight':
        if (!/^(normal|bold|[1-9]00)$/.test(value)) throw new Error('"weight" takes normal, bold or 100 to 900.')
        add(words, `font-weight: ${value}`)
        break
      case 'italic':
        add(words, 'font-style: italic')
        break
      case 'padding':
        only(key, 'card', 'column')
        add([''], `padding: ${within(value, 0, 40, key)}px`)
        break
      case 'align':
        only(key, 'column')
        if (!/^(left|center|right)$/.test(value)) throw new Error('"align" takes left, center or right.')
        add([''], `text-align: ${value}`)
        break
      case 'pulse': {
        only(key, 'card', 'box', 'series')
        const seconds = value === 'slow' ? 2.4 : value === 'fast' ? 0.8 : 1.4
        add([''], `animation: tk-card-pulse calc(${seconds}s * var(--tk-motion-loop)) ease-in-out infinite; transform-box: fill-box; transform-origin: center`)
        break
      }
      case 'animate': {
        only(key, 'line', 'series')
        const seconds = value === 'slow' ? 1.6 : value === 'fast' ? 0.4 : 0.8
        add(dashed, `stroke-dasharray: 6 4; animation: tk-card-flow calc(${seconds}s * var(--tk-motion-loop)) linear infinite`)
        break
      }
      case 'points':
        only(key, 'series')
        if (value !== 'off') throw new Error('"points" takes off.')
        // The dot under the pointer stays: it is how a value is read off the line.
        add(['.tkb-mark.tkb-dot'], 'display: none')
        break
      case 'hide':
        only(key, 'box', 'line', 'series', 'column', 'rows', 'legend')
        add([''], 'display: none')
        break
      default:
        throw new Error(`There is no "${key}" setting.`)
    }
  }
  return out
}

export const BOX_SHAPES = ['pill', 'round', 'square', 'diamond', 'hexagon', 'ellipse', 'slant']

/** Where along its row a box is asked to be, from 0 to 1. */
export function boxPosition(value: string) {
  const named = { left: 0, center: 0.5, right: 1 }[value]
  return named ?? within(value, 0, 100, 'position') / 100
}

/** The style lines as CSS for the card `scope` picks. Throws on a setting it doesn't know. */
export const compileStyles = (rules: StyleRule[], scope: string) => rules.flatMap((rule) => compileRule(rule, scope)).join('\n')

/** A selector list split at its own commas, not those inside brackets or quotes. */
export function splitSelectors(list: string): string[] {
  const out: string[] = []
  let depth = 0
  let quote = ''
  let from = 0
  for (let i = 0; i < list.length; i++) {
    const c = list[i]!
    if (c === '\\') i++
    else if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (c === ',' && !depth) {
      out.push(list.slice(from, i))
      from = i + 1
    }
  }
  return [...out, list.slice(from)].map((s) => s.trim()).filter(Boolean)
}

/** The combinator after a selector's first compound: ' ', '>', '+', '~' or '' for none. */
function firstCombinator(selector: string) {
  let depth = 0
  let quote = ''
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i]!
    if (c === '\\') i++
    else if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '(' || c === '[') depth++
    else if (c === ')' || c === ']') depth--
    else if (!depth && /[\s>+~]/.test(c)) return /^\s*([>+~])/.exec(selector.slice(i))?.[1] ?? ' '
  }
  return ''
}

/**
 * Put a selector under the card, so what it picks is always inside. `:scope` is the card.
 * One that steps from the card to what is beside it (`:scope ~ x`) is left out.
 */
export function underScope(selector: string, scope: string) {
  return splitSelectors(selector)
    .flatMap((s) => {
      if (!/^:scope(?![\w-])/.test(s)) return [`${scope} ${s}`]
      return '+~'.includes(firstCombinator(s) || ' ') ? [] : [`${scope}${s.slice(6)}`]
    })
    .join(', ')
}

const unescapeCss = (text: string) =>
  text.replace(/\\([0-9a-f]{1,6})\s?|\\([\s\S])/gi,(_, hex: string | undefined, char: string) => (hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : char))

/** Whether declarations could fetch something. Pictures written into the CSS itself are fine. */
export function loads(declarations: string) {
  // Strings are read one by one, so nothing written inside quotes can hide what is outside them.
  const code = declarations.replace(/\/\*[\s\S]*?\*\/|(["'])((?:\\[\s\S]|(?!\1)[^\\\n])*)\1?/g, (_, quote: string | undefined, inside: string | undefined) =>
    quote ? (/^\s*data:/i.test(unescapeCss(inside!)) ? ' DATA ' : ' TEXT ') : ' ',
  )
  const plain = unescapeCss(code)
    .replace(/url\(\s*DATA\s*\)/gi, '')
    .replace(/url\(\s*data:[^()"']*\)/gi, '')
  return /(url|image-set|image|cross-fade|element|src)\s*\(|@import/i.test(plain)
}

/** The parts of the browser's parsed rules this reads. */
export interface ParsedRule {
  cssText: string
  selectorText?: string
  keyText?: string
  name?: string
  conditionText?: string
  style?: { cssText: string; animationName?: string; setProperty(name: string, value: string, priority?: string): void; getPropertyPriority(name: string): string }
  cssRules?: ArrayLike<ParsedRule>
}

/**
 * Rewrite parsed rules so they hold for one card only: selectors under it, animations named
 * for it, and anything that would load left out. Other at-rules are dropped.
 */
export function scopeRules(rules: ArrayLike<ParsedRule>, scope: string, tag: string): { css: string; left: number } {
  let left = 0
  const frames = new Set<string>()
  const isFrames = (rule: ParsedRule) => rule.cssText.startsWith('@keyframes') && /^[\w-]+$/.test(rule.name ?? '')
  const collect = (list: ArrayLike<ParsedRule>) => {
    for (const rule of Array.from(list)) {
      if (isFrames(rule)) frames.add(rule.name!)
      else if (rule.cssRules && /^@(media|container|supports)\b/.test(rule.cssText)) collect(rule.cssRules)
    }
  }
  collect(rules)

  const one = (rule: ParsedRule): string => {
    if (rule.selectorText !== undefined && rule.style && !rule.cssText.startsWith('@')) {
      const names = rule.style.animationName?.split(',').map((n) => n.trim()) ?? []
      if (names.some((n) => frames.has(n))) rule.style.setProperty('animation-name', names.map((n) => (frames.has(n) ? `${tag}-${n}` : n)).join(', '), rule.style.getPropertyPriority('animation-name'))
      const selector = underScope(rule.selectorText, scope)
      if (!selector || loads(rule.style.cssText)) {
        left++
        return ''
      }
      return `${selector} { ${rule.style.cssText} }`
    }
    if (isFrames(rule) && rule.cssRules) {
      const steps = Array.from(rule.cssRules)
      if (steps.some((s) => loads(s.style?.cssText ?? ''))) {
        left++
        return ''
      }
      return `@keyframes ${tag}-${rule.name} { ${steps.map((s) => `${s.keyText} { ${s.style?.cssText ?? ''} }`).join(' ')} }`
    }
    if (rule.cssRules && /^@(media|container|supports)\b/.test(rule.cssText)) {
      const prelude = rule.cssText.slice(0, rule.cssText.indexOf('{')).trim()
      return `${prelude} { ${Array.from(rule.cssRules).map(one).filter(Boolean).join('\n')} }`
    }
    left++
    return ''
  }

  return { css: Array.from(rules).map(one).filter(Boolean).join('\n'), left }
}

let cards = 0

/**
 * Dress a card: `frame` is the card itself (its skin and `style card:`), `host` is what its
 * renderer draws into, inside `frame`. Returns how to undo it. Throws on a mistake in the lines.
 */
export function applyStyling(styling: Styling, frame: HTMLElement, host: HTMLElement, note: (text: string) => void): () => void {
  const { rules, css } = styling
  // The card's own `skin:` line, else the user's or the theme's choice for this kind of card.
  const worn = cardSkin(frame.dataset.tkKind, styling.skin, frame)
  const skin = worn?.name ?? ''
  if (!skin && !rules.length && !css) return () => {}
  const tag = `tk-card-${++cards}`
  const scope = `[data-tk-styled="${tag}"]`
  const card = rules.filter((r) => r.target === 'card')
  const parts = [
    compileStyles(card, `[data-tk-dressed="${tag}"]`),
    compileStyles(rules.filter((r) => r.target !== 'card'), scope),
  ]
  /** A skin's CSS, then the card's own, both held to the card the same way. */
  const held = [worn?.css, css].filter(Boolean) as string[]
  held.forEach((text, n) => {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(text)
    const safe = scopeRules(sheet.cssRules as unknown as ArrayLike<ParsedRule>, scope, `${tag}-${n}`)
    // The skin goes first, so the card's own lines win over it.
    if (n === 0 && worn?.css) parts.unshift(safe.css)
    else parts.push(safe.css)
    if (safe.left) note(`${safe.left} CSS ${safe.left === 1 ? 'rule was' : 'rules were'} left out: a card's CSS can't load anything or reach outside the card.`)
  })
  const style = document.createElement('style')
  style.textContent = parts.filter(Boolean).join('\n')
  document.head.append(style)
  frame.dataset.tkDressed = tag
  host.dataset.tkStyled = tag
  if (skin) frame.dataset.tkSkin = skin
  // What holds drawing inside the card is on the element around the one CSS can reach.
  const wall = host.parentElement
  if (held.length && wall) wall.style.contain = 'layout paint'
  return () => {
    style.remove()
    delete frame.dataset.tkDressed
    delete frame.dataset.tkSkin
    delete host.dataset.tkStyled
    if (held.length && wall) wall.style.contain = ''
  }
}
