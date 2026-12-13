// The svg block: Claude draws a picture as SVG, and it goes into the page. Nothing from the
// source is ever passed through. The source is read by a small scanner into tags and
// attributes, and the output is built again from an allowlist: plain shapes and text, a fixed
// set of attributes, and a value for each checked against the kind of thing it has to be (a
// number, a color, a path...). So there is no script, no event handler, no picture or page
// fetched (an `<image>`, an external `href` or `url(...)` doesn't exist here), no `<style>`
// and no `<foreignObject>`. Colors may be a theme variable (`var(--tk-accent)`), so a
// picture follows the theme. This file has no DOM, so it is tested directly (test/svgBlock.test.ts).

export const MAX_SVG_CHARS = 20_000
const MAX_ELEMENTS = 300
const MAX_ATTRIBUTES = 40

const ELEMENTS = ['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'marker', 'use', 'title', 'desc']
const BY_LOWER = new Map(ELEMENTS.map((name) => [name.toLowerCase(), name]))
/** Only these may hold text. */
const TEXT_PARENTS = new Set(['text', 'tspan', 'title', 'desc'])

const NUMBER = /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i
const LENGTH = /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?(px|%|em|rem)?$/i
const ID = /^[A-Za-z][\w-]{0,40}$/

type Kind = 'length' | 'number' | 'opacity' | 'paint' | 'path' | 'points' | 'transform' | 'viewBox' | 'dash' | 'fontFamily' | 'id' | 'url' | 'href' | 'label' | { one: string[] }

const ATTRIBUTES: Record<string, Kind> = {
  x: 'length', y: 'length', cx: 'length', cy: 'length', r: 'length', rx: 'length', ry: 'length', x1: 'length', y1: 'length', x2: 'length', y2: 'length',
  width: 'length', height: 'length', dx: 'length', dy: 'length', fx: 'length', fy: 'length', refX: 'length', refY: 'length', markerWidth: 'length', markerHeight: 'length',
  offset: 'length', 'stroke-width': 'length', 'font-size': 'length', 'letter-spacing': 'length', 'stroke-dashoffset': 'length', 'stroke-miterlimit': 'number',
  opacity: 'opacity', 'fill-opacity': 'opacity', 'stroke-opacity': 'opacity', 'stop-opacity': 'opacity',
  fill: 'paint', stroke: 'paint', 'stop-color': 'paint',
  d: 'path', points: 'points', transform: 'transform', gradientTransform: 'transform', viewBox: 'viewBox', 'stroke-dasharray': 'dash', 'font-family': 'fontFamily',
  id: 'id', 'clip-path': 'url', 'marker-start': 'url', 'marker-mid': 'url', 'marker-end': 'url', href: 'href', 'xlink:href': 'href',
  'aria-label': 'label',
  'text-anchor': { one: ['start', 'middle', 'end'] },
  'dominant-baseline': { one: ['auto', 'middle', 'central', 'hanging', 'alphabetic', 'text-before-edge', 'text-after-edge'] },
  'stroke-linecap': { one: ['butt', 'round', 'square'] },
  'stroke-linejoin': { one: ['miter', 'round', 'bevel'] },
  'fill-rule': { one: ['nonzero', 'evenodd'] },
  'clip-rule': { one: ['nonzero', 'evenodd'] },
  'font-weight': { one: ['normal', 'bold', '100', '200', '300', '400', '500', '600', '700', '800', '900'] },
  'font-style': { one: ['normal', 'italic'] },
  gradientUnits: { one: ['userSpaceOnUse', 'objectBoundingBox'] },
  clipPathUnits: { one: ['userSpaceOnUse', 'objectBoundingBox'] },
  markerUnits: { one: ['strokeWidth', 'userSpaceOnUse'] },
  spreadMethod: { one: ['pad', 'reflect', 'repeat'] },
  preserveAspectRatio: { one: ['none', 'xMinYMin meet', 'xMidYMin meet', 'xMaxYMin meet', 'xMinYMid meet', 'xMidYMid meet', 'xMaxYMid meet', 'xMinYMax meet', 'xMidYMax meet', 'xMaxYMax meet', 'xMidYMid slice'] },
  orient: { one: ['auto', 'auto-start-reverse'] },
  role: { one: ['img', 'presentation', 'graphics-symbol'] },
  'aria-hidden': { one: ['true', 'false'] },
}

/** Declared in a `style="..."` attribute: only the looks, never a position or a reference. */
const STYLE_PROPERTIES = new Set(['fill', 'stroke', 'stop-color', 'opacity', 'fill-opacity', 'stroke-opacity', 'stop-opacity', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'font-size', 'font-family', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'letter-spacing', 'fill-rule'])
/** Harmless, and models write them: left off without a word. */
const IGNORED = new Set(['xmlns', 'xmlns:xlink', 'version', 'xml:space', 'class', 'baseprofile'])

function decode(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos|#\d{1,6}|#x[0-9a-f]{1,6});/gi, (_all, entity: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
    if (entity.toLowerCase() in named) return named[entity.toLowerCase()]!
    const code = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
    return code > 0 && code < 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ''
  })
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Is the value right for its kind? Gives it back, ids made this picture's own, or null. */
function checked(kind: Kind, raw: string, prefix: string): string | null {
  const value = raw.trim()
  if (typeof kind === 'object') return kind.one.includes(value) ? value : null
  switch (kind) {
    case 'length':
      return LENGTH.test(value) ? value : null
    case 'number':
      return NUMBER.test(value) ? value : null
    case 'opacity':
      return NUMBER.test(value) || /^\d+(\.\d+)?%$/.test(value) ? value : null
    case 'paint': {
      const url = /^url\(#([A-Za-z][\w-]{0,40})\)$/.exec(value)
      if (url) return `url(#${prefix}${url[1]})`
      if (/^#[0-9a-f]{3,8}$/i.test(value) || /^[a-z]{3,25}$/i.test(value)) return value
      if (/^(rgb|rgba|hsl|hsla)\(\s*[-\d.%\s,/]{1,60}\)$/i.test(value)) return value
      return /^var\(--tk-[a-z0-9-]{1,40}\)$/.test(value) ? value : null
    }
    case 'path':
      return value.length <= 8000 && /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]*$/.test(value) ? value : null
    case 'points':
      return value.length <= 4000 && /^[-0-9eE.,\s+]*$/.test(value) ? value : null
    case 'transform':
      return /^((translate|rotate|scale|skewX|skewY|matrix)\([-0-9eE.,\s+]*\)[\s,]*){1,20}$/.test(value) ? value : null
    case 'viewBox':
      return /^-?[\d.]+[\s,]+-?[\d.]+[\s,]+[\d.]+[\s,]+[\d.]+$/.test(value) ? value : null
    case 'dash':
      return /^(none|[\d.,\s%]{1,100})$/.test(value) ? value : null
    case 'fontFamily':
      return /^[\w\s,'"-]{1,100}$/.test(value) ? value : null
    case 'id':
      return ID.test(value) ? `${prefix}${value}` : null
    case 'url': {
      if (value === 'none') return value
      const found = /^url\(#([A-Za-z][\w-]{0,40})\)$/.exec(value)
      return found ? `url(#${prefix}${found[1]})` : null
    }
    case 'href': {
      // Only another part of this picture.
      const found = /^#([A-Za-z][\w-]{0,40})$/.exec(value)
      return found ? `#${prefix}${found[1]}` : null
    }
    case 'label':
      // eslint-disable-next-line no-control-regex
      return value.length <= 200 && !/[\u0000-\u001f]/.test(value) ? value : null
  }
}

/** Kinds a skin template's svg may not use: they name another element or carry a name meant for people. */
const NOT_IN_TEMPLATES = new Set<Kind>(['id', 'url', 'href', 'label'])

/**
 * A presentation attribute's value for a skin template's svg (src/kit/skin/template/parse.ts),
 * or null when the attribute isn't allowed there or the value is wrong. The same typed list as
 * svg blocks, without ids, references to other elements (`url(#…)`, `href`), names or roles:
 * names come from a control's bundles, and a template has no ids to point at.
 */
export function svgPresentationValue(name: string, raw: string): string | null {
  const kind = ATTRIBUTES[name]
  if (!kind || NOT_IN_TEMPLATES.has(kind) || name === 'role' || name === 'aria-hidden') return null
  const value = checked(kind, raw, '')
  return value === null || value.includes('url(') ? null : value
}

const WS = /\s/
const sticky = (pattern: RegExp, text: string, at: number) => {
  pattern.lastIndex = at
  return pattern.exec(text)?.[0] ?? null
}
const TAG_NAME = /[A-Za-z][A-Za-z0-9:-]*/y
const ATTR_NAME = /[A-Za-z_:][-A-Za-z0-9_:.]*/y

interface Tag {
  closing: boolean
  name: string
  attrs: [string, string][]
  selfClosing: boolean
  end: number
}

function readTag(text: string, start: number): Tag {
  let p = start + 1
  const closing = text[p] === '/'
  if (closing) p++
  const name = sticky(TAG_NAME, text, p)
  if (!name) throw new Error('A "<" is not followed by a tag name.')
  p += name.length
  const attrs: [string, string][] = []
  for (;;) {
    while (WS.test(text[p] ?? '')) p++
    const c = text[p]
    if (c === undefined) throw new Error(`The <${name}> tag is never closed.`)
    if (c === '>') return { closing, name, attrs, selfClosing: false, end: p + 1 }
    if (c === '/' && text[p + 1] === '>') return { closing, name, attrs, selfClosing: true, end: p + 2 }
    if (closing) throw new Error(`The closing tag </${name}> has something extra in it.`)
    const attr = sticky(ATTR_NAME, text, p)
    if (!attr) throw new Error(`The <${name}> tag has something that isn't an attribute.`)
    p += attr.length
    while (WS.test(text[p] ?? '')) p++
    if (text[p] !== '=') throw new Error(`The attribute "${attr}" on <${name}> has no value.`)
    p++
    while (WS.test(text[p] ?? '')) p++
    const quote = text[p]
    if (quote !== '"' && quote !== "'") throw new Error(`The value of "${attr}" on <${name}> needs quotes.`)
    const end = text.indexOf(quote, p + 1)
    if (end < 0) throw new Error(`The value of "${attr}" on <${name}> is never closed.`)
    const value = text.slice(p + 1, end)
    if (value.includes('<')) throw new Error(`The value of "${attr}" on <${name}> has a "<" in it.`)
    attrs.push([attr, decode(value)])
    if (attrs.length > MAX_ATTRIBUTES) throw new Error(`<${name}> has more than ${MAX_ATTRIBUTES} attributes.`)
    p = end + 1
  }
}

/** The attributes of one element, kept only if allowed and right, as `name="value"` text. */
function attributesOf(tag: Tag, prefix: string, root: boolean): { text: string; box?: { width: number; height: number }; viewBox: boolean } {
  const kept = new Map<string, string>()
  let box: { width: number; height: number } | undefined
  let viewBox = false
  const set = (name: string, raw: string, strict: boolean) => {
    const kind = ATTRIBUTES[name]
    if (!kind) return
    const value = checked(kind, raw, prefix)
    if (value === null) {
      if (strict) throw new Error(`"${raw.slice(0, 40)}" isn't a value the attribute "${name}" takes in an svg block.`)
      return
    }
    kept.set(name, value)
  }
  for (const [name, value] of tag.attrs) {
    if (/^on/i.test(name)) throw new Error('Event handlers (such as onclick) aren’t allowed in an svg block.')
    if (name === 'style') {
      for (const declaration of value.split(';')) {
        const colon = declaration.indexOf(':')
        const property = declaration.slice(0, colon).trim().toLowerCase()
        if (colon > 0 && STYLE_PROPERTIES.has(property)) set(property, declaration.slice(colon + 1), false)
      }
    } else if (!IGNORED.has(name.toLowerCase())) {
      // A reference to anything outside the picture is refused, not quietly dropped: it was meant to show something.
      if (name === 'href' || name === 'xlink:href') {
        if (tag.name !== 'use') throw new Error('Links aren’t allowed in an svg block.')
        set(name, value, true)
      } else if (name in ATTRIBUTES) {
        set(name, value, name === 'id' || name === 'viewBox' || name === 'd' || name === 'points')
      }
    }
  }
  if (root) {
    // The picture is sized by the card, so a root's own size becomes its viewBox.
    const [w, h] = [kept.get('width'), kept.get('height')]
    if (w && h && /^[\d.]+(px)?$/.test(w) && /^[\d.]+(px)?$/.test(h)) box = { width: parseFloat(w), height: parseFloat(h) }
    kept.delete('width')
    kept.delete('height')
    viewBox = kept.has('viewBox')
  }
  return { text: [...kept].map(([name, value]) => ` ${name}="${escape(value)}"`).join(''), box, viewBox }
}

/**
 * Claude's SVG as safe markup for the page, or an Error saying what isn't allowed (shown
 * on the card, so Claude can be asked to fix it). `prefix` goes before every id and every
 * reference to one, so two pictures can't touch each other's or the page's.
 */
export function sanitizeSvg(source: string, prefix: string): string {
  if (source.length > MAX_SVG_CHARS) throw new Error(`The svg is longer than ${MAX_SVG_CHARS.toLocaleString('en-US')} characters. Draw it more simply.`)
  const text = source.replace(/<!--[\s\S]*?-->/g, '')
  if (/<[!?]|\]\]>/.test(text)) throw new Error('A doctype, an XML declaration or CDATA isn’t allowed: start with <svg>.')
  const out: string[] = []
  const stack: string[] = []
  let elements = 0
  let rooted = false
  let finished = false
  let i = 0
  while (i < text.length) {
    const lt = text.indexOf('<', i)
    const chunk = text.slice(i, lt < 0 ? text.length : lt)
    if (chunk.trim()) {
      if (finished) throw new Error('There is text after the closing </svg>.')
      if (!TEXT_PARENTS.has(stack.at(-1) ?? '')) throw new Error('Text has to be inside <text>, <tspan>, <title> or <desc>.')
      out.push(escape(decode(chunk)))
    } else if (chunk && TEXT_PARENTS.has(stack.at(-1) ?? '')) {
      out.push(' ')
    }
    if (lt < 0) break
    const tag = readTag(text, lt)
    i = tag.end
    const name = BY_LOWER.get(tag.name.toLowerCase())
    if (!name) throw new Error(`<${tag.name}> isn’t allowed in an svg block. Use svg, g, path, rect, circle, ellipse, line, polyline, polygon, text, tspan, defs, linearGradient, radialGradient, stop, clipPath, marker, use, title or desc.`)
    if (tag.closing) {
      if (stack.pop() !== name) throw new Error(`</${tag.name}> doesn’t match the tag that is open.`)
      out.push(`</${name}>`)
      if (!stack.length) finished = true
      continue
    }
    if (finished) throw new Error('There is more after the closing </svg>.')
    if (!rooted && name !== 'svg') throw new Error('An svg block starts with <svg viewBox="0 0 100 100">.')
    if (rooted && name === 'svg') throw new Error('An <svg> inside an <svg> isn’t allowed.')
    if (++elements > MAX_ELEMENTS) throw new Error(`The svg has more than ${MAX_ELEMENTS} elements. Draw it more simply.`)
    const attributes = attributesOf(tag, prefix, !rooted)
    if (!rooted) {
      rooted = true
      let viewBox = ''
      if (!attributes.viewBox) {
        if (!attributes.box) throw new Error('The <svg> needs a viewBox, such as viewBox="0 0 100 100".')
        viewBox = ` viewBox="0 0 ${attributes.box.width} ${attributes.box.height}"`
      }
      const role = /\srole="/.test(attributes.text) ? '' : ' role="img"'
      // A shape with no color of its own takes the card's text color, not black on a dark theme.
      const fill = /\sfill="/.test(attributes.text) ? '' : ' fill="currentColor"'
      out.push(`<svg xmlns="http://www.w3.org/2000/svg"${role}${fill}${viewBox}${attributes.text}>`)
    } else {
      out.push(`<${name}${attributes.text}>`)
    }
    if (tag.selfClosing) {
      out.push(`</${name}>`)
      if (name === 'svg') finished = true
    } else {
      stack.push(name)
    }
  }
  if (stack.length) throw new Error(`<${stack.at(-1)}> is never closed.`)
  if (!rooted) throw new Error('An svg block is an <svg> element.')
  return out.join('')
}

let drawn = 0
/** A new prefix for each picture drawn. */
export const nextSvgPrefix = () => `tkb-svg${++drawn}-`
