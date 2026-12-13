// Skin templates, step one: source text → a checked tree. A template is HTML-like text that
// says how a control or a part of the window is drawn (docs/design/skins-3.1.0.md §2.1).
//
// Nothing in the source is ever handed to the page as markup. A small scanner reads tags,
// attributes and text into a tree, and every element and attribute is checked against an
// allowlist on the way in: layout and text elements, <button> (only for a control's bundles),
// the svg card's drawing set, and Tinkr's own <tk-icon>, <tk-text>, <tk-port> and <tk-base>.
// A template can't write ids, names, tooltips, roles, states, handlers, links or real styles:
// everything that means something to the user or to a screen reader comes from the control.
//
// Bindings are a tiny grammar parsed here into paths and conditions, never evaluated as code.
// Whether a path exists, and what it may be bound to, is the compiler's job (compile.ts),
// because that needs the target's contract. No DOM: tested directly (test/skinTemplate.test.ts).

import { svgPresentationValue } from '../../../chat/blocks/svgSanitize'

export const MAX_TEMPLATE_CHARS = 20_000
export const MAX_TEMPLATE_ELEMENTS = 400
export const MAX_TEMPLATE_DEPTH = 32
/** Words written into a template itself, all together (not counting `{{ }}`). */
export const MAX_STATIC_TEXT = 200
const MAX_CLASSES = 8
const MAX_ATTRIBUTES = 30

export interface Pos {
  line: number
  col: number
}

/** A template that can't be used, with where (1-based line and column) and in which file. */
export class TemplateError extends Error {
  constructor(
    readonly reason: string,
    readonly pos: Pos | null,
    readonly file: string,
  ) {
    super(pos ? `${reason} (${file} ${pos.line}:${pos.col})` : `${reason} (${file})`)
    this.name = 'TemplateError'
  }
}

/** `opt.button`, `count`, `$index`: dotted names, nothing else. */
export interface PathExpr {
  readonly segs: readonly string[]
  readonly text: string
  readonly pos: Pos
}

export type Literal = number | string | boolean | null
export type CompareOp = '==' | '!=' | '<' | '<=' | '>' | '>='

/** `path`, `!path` or `path OP literal`. */
export interface Cond {
  readonly path: PathExpr
  readonly not: boolean
  readonly op: CompareOp | null
  readonly value: Literal
  readonly text: string
}

export interface TElement {
  readonly kind: 'element'
  /** The element's name as the page spells it (`linearGradient`, `tk-icon`). */
  readonly tag: string
  readonly pos: Pos
  readonly classes: readonly string[]
  /** Static `data-*` attributes. */
  readonly data: readonly (readonly [string, string])[]
  readonly ariaHidden: boolean
  readonly role: 'presentation' | 'none' | null
  /** Custom properties from `style` (`--x: 3`). */
  readonly vars: readonly (readonly [string, string])[]
  /** Checked svg presentation attributes. */
  readonly svg: readonly (readonly [string, string])[]
  /** <tk-port name>. */
  readonly name: string | null
  readonly bind: PathExpr | null
  readonly each: { readonly item: string; readonly path: PathExpr } | null
  readonly cond: Cond | null
  readonly otherwise: boolean
  readonly attrs: readonly { readonly name: string; readonly path: PathExpr }[]
  readonly classBinds: readonly { readonly name: string; readonly cond: Cond }[]
  readonly styles: readonly { readonly name: string; readonly path: PathExpr }[]
  readonly children: readonly TNode[]
}

export interface TText {
  readonly kind: 'text'
  readonly pos: Pos
  /** Literal text and `{{ path }}` in order. */
  readonly parts: readonly (string | PathExpr)[]
}

export type TNode = TElement | TText

export interface Parsed {
  readonly nodes: readonly TNode[]
  readonly elements: number
  /** Characters of literal text in the template. */
  readonly staticText: number
}

const LAYOUT = ['div', 'span', 'p', 'header', 'footer', 'nav', 'section', 'article', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'hr', 'strong', 'em', 'small', 'kbd', 'button']
const DRAWING = ['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'title', 'desc']
export const TINKR_ELEMENTS = ['tk-icon', 'tk-text', 'tk-port', 'tk-base']
const ELEMENTS = new Map([...LAYOUT, ...DRAWING, ...TINKR_ELEMENTS].map((name) => [name.toLowerCase(), name]))
export const SVG_ELEMENTS: ReadonlySet<string> = new Set(DRAWING)
/** Svg elements that may hold text. */
const SVG_TEXT = new Set(['text', 'tspan', 'title', 'desc'])
/** Elements with no content and no closing tag. */
const VOID = new Set(['hr'])

/** Why some elements are left out, for the error. */
const REFUSED: Record<string, string> = {
  a: 'navigation is a bundle handler, not a link',
  img: 'pictures come from the theme\'s CSS, not from a template',
  picture: 'pictures come from the theme\'s CSS, not from a template',
  image: 'pictures come from the theme\'s CSS, not from a template',
  video: 'a template can\'t load anything',
  audio: 'a template can\'t load anything',
  iframe: 'a template can\'t load anything',
  object: 'a template can\'t load anything',
  embed: 'a template can\'t load anything',
  input: 'every input is a port Tinkr fills (<tk-port>)',
  textarea: 'every input is a port Tinkr fills (<tk-port>)',
  select: 'every input is a port Tinkr fills (<tk-port>)',
  form: 'every input is a port Tinkr fills (<tk-port>)',
  label: 'names come from the control\'s bundles',
  script: 'a template can\'t run code',
  style: 'a skin\'s CSS goes in its css or cssFile',
  link: 'a template can\'t load anything',
  meta: 'a template can\'t load anything',
  base: 'a template can\'t load anything',
  template: 'a template is already one',
  slot: 'use <tk-port name="…">',
  foreignobject: 'a template\'s svg is drawing only',
  use: 'a template\'s svg can\'t point at other elements',
  marker: 'a template\'s svg can\'t point at other elements',
}

/** Attributes that carry meaning, and so come only from bundles. */
const FROM_BUNDLES = new Set(['id', 'title', 'tabindex', 'disabled', 'type', 'name', 'value', 'for', 'href', 'src', 'srcset', 'action', 'formaction', 'lang', 'dir', 'hidden', 'draggable', 'contenteditable', 'autofocus', 'accesskey', 'popover', 'inert', 'slot', 'is', 'part'])

const CLASS_NAME = /^[A-Za-z_-][\w-]*$/
const DATA_NAME = /^data-[a-z0-9-]{1,30}$/
const VAR_NAME = /^--[A-Za-z_][\w-]{0,40}$/
const PORT_NAME = /^[A-Za-z][\w-]{0,40}$/
const IDENT = /^[A-Za-z_$][\w$]*$/
const LOOP_VAR = /^[A-Za-z_][\w]*$/
const SPECIAL = new Set(['$index', '$count'])

/** A custom property's value: a number, length, percentage, angle, time, colour or a theme token. */
const NUMBER_UNIT = /^-?(\d+\.?\d*|\.\d+)(px|em|rem|%|ch|ex|vw|vh|vmin|vmax|deg|rad|grad|turn|s|ms|fr)?$/i
const HEX = /^#[0-9a-f]{3,8}$/i
const COLOR_FN = /^(rgb|rgba|hsl|hsla)\(\s*[-\d.%\s,/]{1,60}\)$/i
const TOKEN = /^var\(--tk-[a-z0-9-]{1,40}\)$/
const KEYWORD = /^[a-z]{3,20}$/i

/** Is this a value a template's `style` may give a custom property? Never anything that can load. */
export function varValue(value: string): boolean {
  const v = value.trim()
  return v.length <= 60 && (NUMBER_UNIT.test(v) || HEX.test(v) || COLOR_FN.test(v) || TOKEN.test(v) || KEYWORD.test(v))
}

/** Is this a value a `data-*` attribute may hold (static, or from the VM)? */
export const dataValue = (value: string) => value.length <= 60 && !/[:(]/.test(value)

function decode(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos|nbsp|#\d{1,6}|#x[0-9a-f]{1,6});/gi, (_all, entity: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }
    const lower = entity.toLowerCase()
    if (lower in named) return named[lower]!
    const code = lower[1] === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
    return code > 0 && code < 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ''
  })
}

const sticky = (pattern: RegExp, text: string, at: number) => {
  pattern.lastIndex = at
  return pattern.exec(text)?.[0] ?? null
}
const TAG_NAME = /[A-Za-z][A-Za-z0-9-]*/y
const ATTR_NAME = /[A-Za-z_:][-A-Za-z0-9_:.$]*/y
const WS = /\s/

interface RawTag {
  closing: boolean
  name: string
  attrs: { name: string; value: string | null; at: number }[]
  selfClosing: boolean
  end: number
}

/**
 * Read a template into a checked tree, or throw a TemplateError with the line and column.
 * `file` names it in errors ("ring.html").
 */
export function parseTemplate(source: string, file = 'template'): Parsed {
  if (source.length > MAX_TEMPLATE_CHARS) throw new TemplateError(`The template is longer than ${MAX_TEMPLATE_CHARS.toLocaleString('en-US')} characters`, null, file)

  // Where each line starts, for positions.
  const lineStarts = [0]
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') lineStarts.push(i + 1)
  const posAt = (offset: number): Pos => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (lineStarts[mid]! <= offset) lo = mid
      else hi = mid - 1
    }
    return { line: lo + 1, col: offset - lineStarts[lo]! + 1 }
  }
  const fail = (reason: string, offset: number | null): never => {
    throw new TemplateError(reason, offset === null ? null : posAt(offset), file)
  }

  // ---- bindings ------------------------------------------------------------------

  function path(text: string, at: number, what: string): PathExpr {
    const t = text.trim()
    const segs = t.split('.')
    if (!t || !segs.every((s) => IDENT.test(s))) fail(`${what} "${text.trim().slice(0, 40)}" isn't a path: write dotted names, like opt.label`, at)
    if (segs.slice(1).some((s) => s.startsWith('$'))) fail(`${what} "${t}": only the first name may start with $`, at)
    if (segs[0]!.startsWith('$') && !SPECIAL.has(segs[0]!)) fail(`${what} "${t}": the names starting with $ are $index and $count`, at)
    if (SPECIAL.has(segs[0]!) && segs.length > 1) fail(`${what} "${t}": ${segs[0]} is a number`, at)
    return { segs, text: t, pos: posAt(at) }
  }

  function literal(text: string, at: number): Literal {
    const t = text.trim()
    if (t === 'true') return true
    if (t === 'false') return false
    if (t === 'null') return null
    if (/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return Number(t)
    const quoted = /^'([^'\\]{0,60})'$/.exec(t)
    if (quoted) return quoted[1]!
    return fail(`"${t.slice(0, 40)}" isn't a value a condition can compare with: a number, 'text' in single quotes, true, false or null`, at)
  }

  function cond(text: string, at: number, what: string): Cond {
    const t = text.trim()
    const compare = /^(.*?)\s*(==|!=|<=|>=|<|>)\s*(.*)$/.exec(t)
    if (compare) {
      const [, left, op, right] = compare
      if (left!.trim().startsWith('!')) fail(`${what} "${t}": write either !path or a comparison, not both`, at)
      return { path: path(left!, at, what), not: false, op: op as CompareOp, value: literal(right!, at), text: t }
    }
    if (t.startsWith('!')) return { path: path(t.slice(1), at, what), not: true, op: null, value: null, text: t }
    return { path: path(t, at, what), not: false, op: null, value: null, text: t }
  }

  // ---- text ----------------------------------------------------------------------

  let staticText = 0

  function textNode(raw: string, start: number): TText | null {
    // Line breaks and the indentation around them are layout of the source, not text.
    let text = raw
    let at = start
    const lead = /^\s*/.exec(text)![0]
    if (lead.includes('\n')) {
      text = text.slice(lead.length)
      at += lead.length
    }
    const trail = /\s*$/.exec(text)![0]
    if (trail.includes('\n')) text = text.slice(0, text.length - trail.length)
    if (!text) return null
    const parts: (string | PathExpr)[] = []
    let i = 0
    while (i < text.length) {
      const open = text.indexOf('{{', i)
      const chunk = text.slice(i, open < 0 ? text.length : open)
      if (chunk) {
        if (chunk.includes('}}')) fail('A "}}" has no "{{" before it', at + i + chunk.indexOf('}}'))
        const words = decode(chunk).replace(/\s+/g, ' ')
        staticText += words.trim().length
        parts.push(words)
      }
      if (open < 0) break
      const close = text.indexOf('}}', open + 2)
      if (close < 0) fail('A "{{" is never closed with "}}"', at + open)
      parts.push(path(text.slice(open + 2, close), at + open + 2, 'The binding'))
      i = close + 2
    }
    if (staticText > MAX_STATIC_TEXT) fail(`The template has more than ${MAX_STATIC_TEXT} characters of its own text: words come from the control`, at)
    return { kind: 'text', pos: posAt(at), parts }
  }

  // ---- tags ----------------------------------------------------------------------

  function readTag(start: number): RawTag {
    let p = start + 1
    const closing = source[p] === '/'
    if (closing) p++
    const name = sticky(TAG_NAME, source, p)
    if (!name) fail('A "<" is not followed by a tag name (write &lt; for the character)', start)
    p += name!.length
    const attrs: RawTag['attrs'] = []
    for (;;) {
      while (WS.test(source[p] ?? '')) p++
      const c = source[p]
      if (c === undefined) fail(`The <${name}> tag is never closed`, start)
      if (c === '>') return { closing, name: name!, attrs, selfClosing: false, end: p + 1 }
      if (c === '/' && source[p + 1] === '>') return { closing, name: name!, attrs, selfClosing: true, end: p + 2 }
      if (closing) fail(`The closing tag </${name}> has something extra in it`, p)
      const at = p
      const attr = sticky(ATTR_NAME, source, p)
      if (!attr) fail(`The <${name}> tag has something that isn't an attribute`, p)
      p += attr!.length
      while (WS.test(source[p] ?? '')) p++
      if (source[p] !== '=') {
        attrs.push({ name: attr!, value: null, at })
      } else {
        p++
        while (WS.test(source[p] ?? '')) p++
        const quote = source[p]
        if (quote !== '"' && quote !== "'") fail(`The value of "${attr}" on <${name}> needs quotes`, p)
        const end = source.indexOf(quote!, p + 1)
        if (end < 0) fail(`The value of "${attr}" on <${name}> is never closed`, p)
        const value = source.slice(p + 1, end)
        if (value.includes('<')) fail(`The value of "${attr}" on <${name}> has a "<" in it`, p)
        attrs.push({ name: attr!, value: decode(value), at })
        p = end + 1
      }
      if (attrs.length > MAX_ATTRIBUTES) fail(`<${name}> has more than ${MAX_ATTRIBUTES} attributes`, at)
    }
  }

  /** Check one element's attributes and directives into its node (children come later). */
  function element(raw: RawTag, start: number): Omit<TElement, 'children'> {
    const lower = raw.name.toLowerCase()
    const tag = ELEMENTS.get(lower)
    if (!tag) {
      const why = REFUSED[lower]
      fail(why ? `<${raw.name}> isn't allowed in a skin template: ${why}` : `<${raw.name}> isn't an element skin templates know. Use layout elements (div, span, p, header, footer, nav, section, article, h1–h6, ul, ol, li, hr, strong, em, small, kbd), button, svg drawing, or tk-icon, tk-text, tk-port and tk-base`, start)
    }
    const svgEl = SVG_ELEMENTS.has(tag!)
    const tinkr = tag!.startsWith('tk-')
    const node = {
      kind: 'element' as const,
      tag: tag!,
      pos: posAt(start),
      classes: [] as string[],
      data: [] as [string, string][],
      ariaHidden: false,
      role: null as TElement['role'],
      vars: [] as [string, string][],
      svg: [] as [string, string][],
      name: null as string | null,
      bind: null as PathExpr | null,
      each: null as TElement['each'],
      cond: null as Cond | null,
      otherwise: false,
      attrs: [] as { name: string; path: PathExpr }[],
      classBinds: [] as { name: string; cond: Cond }[],
      styles: [] as { name: string; path: PathExpr }[],
    }
    const seen = new Set<string>()
    for (const { name, value, at } of raw.attrs) {
      if (seen.has(name)) fail(`"${name}" is on <${tag}> twice`, at)
      seen.add(name)
      const need = (): string => {
        if (value === null) fail(`"${name}" on <${tag}> needs a value`, at)
        return value!
      }
      // Directives first: they have their own grammar.
      if (name === 'tk-else') {
        if (value !== null && value !== '') fail('tk-else takes no value', at)
        node.otherwise = true
        continue
      }
      if (name === 'tk-if') {
        node.cond = cond(need(), at, 'tk-if')
        continue
      }
      if (name === 'tk-bind') {
        node.bind = path(need(), at, 'tk-bind')
        continue
      }
      if (name === 'tk-for') {
        const m = /^\s*([A-Za-z_][\w]*)\s+in\s+(.+)$/.exec(need())
        if (!m) fail('tk-for is written "item in path", like tk-for="opt in options"', at)
        if (!LOOP_VAR.test(m![1]!)) fail(`"${m![1]}" can't be a loop's name`, at)
        node.each = { item: m![1]!, path: path(m![2]!, at, 'tk-for') }
        continue
      }
      if (name.startsWith('tk-attr:')) {
        const attr = name.slice('tk-attr:'.length)
        if (!DATA_NAME.test(attr) || attr.startsWith('data-tk-')) fail(`tk-attr can only set data-* attributes (not data-tk-*), not "${attr}": everything else comes from bundles`, at)
        node.attrs.push({ name: attr, path: path(need(), at, name) })
        continue
      }
      if (name.startsWith('tk-class:')) {
        const cls = name.slice('tk-class:'.length)
        if (!CLASS_NAME.test(cls)) fail(`"${cls}" isn't a class name`, at)
        node.classBinds.push({ name: cls, cond: cond(need(), at, name) })
        continue
      }
      if (name.startsWith('tk-style:')) {
        const prop = name.slice('tk-style:'.length)
        if (!VAR_NAME.test(prop)) fail(`tk-style can only set custom properties (--name), not "${prop}"`, at)
        node.styles.push({ name: prop, path: path(need(), at, name) })
        continue
      }
      if (name.startsWith('tk-')) fail(`"${name}" isn't a template directive. They are tk-if, tk-else, tk-for, tk-bind, tk-attr:data-*, tk-class:* and tk-style:--*`, at)
      if (/^on/i.test(name)) fail(`Templates can't have handlers ("${name}"): what a control does comes from its bundles`, at)

      const lowerName = name.toLowerCase()
      if (name === 'name' && tag === 'tk-port') {
        if (!PORT_NAME.test(need())) fail(`"${value}" isn't a port's name`, at)
        node.name = value
        continue
      }
      if (name === 'class') {
        const classes = need().split(/\s+/).filter(Boolean)
        for (const c of classes) if (!CLASS_NAME.test(c)) fail(`"${c.slice(0, 40)}" isn't a class name`, at)
        node.classes.push(...classes)
        continue
      }
      if (lowerName.startsWith('data-')) {
        if (lowerName.startsWith('data-tk-')) fail(`"${name}" is Tinkr's: data-tk-* attributes come from bundles`, at)
        if (!DATA_NAME.test(name)) fail(`"${name}" isn't a data attribute a template may write (data- and up to 30 lowercase letters, digits or dashes)`, at)
        if (!dataValue(need())) fail(`The value of "${name}" is too long or has a ":" or "(" in it`, at)
        node.data.push([name, value!])
        continue
      }
      if (lowerName === 'aria-hidden') {
        if (value !== 'true') fail('aria-hidden may only be "true" (for decoration)', at)
        node.ariaHidden = true
        continue
      }
      if (lowerName === 'role') {
        if (value !== 'presentation' && value !== 'none') fail(`role may only be "presentation" or "none" in a template: every other role comes from the control's bundles`, at)
        node.role = value as 'presentation' | 'none'
        continue
      }
      if (lowerName === 'style') {
        for (const declaration of need().split(';')) {
          if (!declaration.trim()) continue
          const colon = declaration.indexOf(':')
          const prop = declaration.slice(0, colon).trim()
          const v = declaration.slice(colon + 1).trim()
          if (colon < 0 || !VAR_NAME.test(prop)) fail(`style may only set custom properties (--name: value), not "${declaration.trim().slice(0, 40)}": put the rest in the skin's CSS`, at)
          if (!varValue(v)) fail(`"${v.slice(0, 40)}" isn't a value a template's style may give ${prop}: a number, length, angle, colour or var(--tk-…)`, at)
          node.vars.push([prop, v])
        }
        continue
      }
      if (lowerName.startsWith('aria-')) fail(`Templates can't write "${name}": names and states come from the control's bundles`, at)
      if (FROM_BUNDLES.has(lowerName) || lowerName === 'xlink:href') fail(`Templates can't write "${name}": it comes from the control's bundles, or isn't allowed`, at)
      if (svgEl) {
        const checked = svgPresentationValue(name, need())
        if (checked === null) fail(`"${name}" isn't allowed on <${tag}>, or "${value!.slice(0, 40)}" isn't a value it takes`, at)
        node.svg.push([name, checked!])
        continue
      }
      fail(`"${name}" isn't an attribute templates may write. They may write class, data-*, aria-hidden="true", role="presentation", style with --custom-properties, and svg drawing attributes`, at)
    }

    if (node.classes.length + node.classBinds.length > MAX_CLASSES) fail(`<${tag}> has more than ${MAX_CLASSES} classes`, start)
    if (node.otherwise && node.cond) fail('tk-if and tk-else can\'t be on one element', start)
    if (node.each && (node.cond || node.otherwise)) fail('tk-for and tk-if (or tk-else) can\'t be on one element: put the condition on an element inside', start)
    if (tinkr) {
      const extra = node.data.length || node.vars.length || node.attrs.length || node.styles.length || node.ariaHidden || node.role || node.each
      if (tag === 'tk-port') {
        if (!node.name) fail('<tk-port> needs a name, like <tk-port name="actions">', start)
        if (extra || node.classes.length || node.classBinds.length || node.bind || node.cond || node.otherwise) fail('<tk-port> takes only a name: Tinkr places it as it is', start)
      } else if (tag === 'tk-base') {
        if (extra || node.classes.length || node.classBinds.length || node.bind) fail('<tk-base> takes only tk-if or tk-else', start)
      } else {
        if (!node.bind) fail(`<${tag}> needs tk-bind, like <${tag} tk-bind="opt.${tag === 'tk-icon' ? 'icon' : 'label'}">`, start)
        if (extra) fail(`<${tag}> takes only tk-bind, class, tk-class and tk-if or tk-else`, start)
      }
    } else if (node.name !== null) fail(`"name" is only for <tk-port>`, start)
    if (svgEl && (node.bind || node.attrs.length)) fail(`Bundles and data go on HTML elements, not on <${tag}>`, start)
    return node
  }

  // ---- the tree ------------------------------------------------------------------

  type Open = { node: Omit<TElement, 'children'>; children: TNode[]; start: number }
  const top: TNode[] = []
  const stack: Open[] = []
  let elements = 0
  const into = () => (stack.length ? stack[stack.length - 1]!.children : top)

  /** tk-else goes right after a tk-if (only spaces and comments between). */
  function checkElse(node: TElement, siblings: TNode[], start: number) {
    if (!node.otherwise) return
    // Spaces between the two branches would show in only one of them: drop them.
    while (siblings.length) {
      const last = siblings[siblings.length - 1]!
      if (last.kind !== 'text' || last.parts.some((p) => typeof p !== 'string' || p.trim())) break
      siblings.pop()
    }
    const before = siblings[siblings.length - 1]
    if (!before || before.kind !== 'element' || !before.cond) fail('tk-else has to come right after an element with tk-if', start)
  }

  let i = 0
  while (i < source.length) {
    const lt = source.indexOf('<', i)
    const chunk = source.slice(i, lt < 0 ? source.length : lt)
    if (chunk) {
      const parent = stack[stack.length - 1]?.node.tag
      if (chunk.trim()) {
        if (parent && SVG_ELEMENTS.has(parent) && !SVG_TEXT.has(parent)) fail(`Text inside <${parent}> has to be in <text>, <tspan>, <title> or <desc>`, i + chunk.search(/\S/))
        if (parent === 'tk-icon' || parent === 'tk-text' || parent === 'tk-port' || parent === 'tk-base') fail(`<${parent}> holds nothing: Tinkr fills it`, i + chunk.search(/\S/))
      }
      const text = textNode(chunk, i)
      if (text && !(parent && SVG_ELEMENTS.has(parent) && !SVG_TEXT.has(parent))) {
        // A lone space between elements stays: it separates inline content.
        into().push(text)
      }
    }
    if (lt < 0) break
    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4)
      if (end < 0) fail('A comment is never closed with -->', lt)
      i = end + 3
      continue
    }
    if (source[lt + 1] === '!' || source[lt + 1] === '?') fail('A doctype, CDATA or <? … ?> isn\'t allowed in a template', lt)
    const raw = readTag(lt)
    i = raw.end
    const lower = raw.name.toLowerCase()
    if (raw.closing) {
      const open = stack.pop()
      if (!open || open.node.tag.toLowerCase() !== lower) fail(`</${raw.name}> doesn't match the tag that is open${open ? ` (<${open.node.tag}>)` : ''}`, lt)
      const done: TElement = { ...open!.node, children: open!.children }
      const siblings = into()
      checkElse(done, siblings, open!.start)
      siblings.push(done)
      continue
    }
    if (++elements > MAX_TEMPLATE_ELEMENTS) fail(`The template has more than ${MAX_TEMPLATE_ELEMENTS} elements`, lt)
    const node = element(raw, lt)
    if (raw.selfClosing || VOID.has(node.tag)) {
      const done: TElement = { ...node, children: [] }
      const siblings = into()
      checkElse(done, siblings, lt)
      siblings.push(done)
    } else {
      if (stack.length >= MAX_TEMPLATE_DEPTH) fail(`The template nests deeper than ${MAX_TEMPLATE_DEPTH} elements`, lt)
      stack.push({ node, children: [], start: lt })
    }
  }
  if (stack.length) fail(`<${stack[stack.length - 1]!.node.tag}> is never closed`, stack[stack.length - 1]!.start)
  if (!elements) fail('The template has no elements', null)
  return { nodes: dropBlankEdges(top), elements, staticText }
}

/** Spaces between top-level elements mean nothing: the top level isn't inline content. */
function dropBlankEdges(nodes: TNode[]): TNode[] {
  return nodes.filter((n) => n.kind !== 'text' || n.parts.some((p) => typeof p !== 'string' || p.trim()))
}
