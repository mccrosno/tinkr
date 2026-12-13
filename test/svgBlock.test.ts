// The svg block turns Claude's SVG into page markup built again from an allowlist. These
// tests are mostly hostile input: nothing from the source may reach the page as anything
// but a plain shape, text or a checked value.

import { describe, expect, test } from 'bun:test'
import { BUILT_IN_BLOCKS } from '../src/chat/blocks/builtins'
import { MAX_SVG_CHARS, sanitizeSvg } from '../src/chat/blocks/svgSanitize'

const clean = (source: string) => sanitizeSvg(source, 'p-')

describe('a picture that is allowed', () => {
  test('a thermometer keeps its shapes and theme colors', () => {
    const html = clean(
      '<svg viewBox="0 0 40 100"><rect x="15" y="6" width="10" height="68" rx="5" fill="none" stroke="var(--tk-border)" stroke-width="2"/><circle cx="20" cy="82" r="11" fill="var(--tk-danger)"/><title>Heat</title></svg>',
    )
    expect(html).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" role="img" fill="currentColor" viewBox="0 0 40 100"><rect x="15" y="6" width="10" height="68" rx="5" fill="none" stroke="var(--tk-border)" stroke-width="2"></rect><circle cx="20" cy="82" r="11" fill="var(--tk-danger)"></circle><title>Heat</title></svg>',
    )
  })

  test('a root size becomes the viewBox, and the card sizes the picture', () => {
    expect(clean('<svg width="120" height="80"><rect width="5" height="5"/></svg>')).toContain('viewBox="0 0 120 80"')
    expect(clean('<svg width="120px" height="80px"><g/></svg>')).not.toMatch(/ width=/)
    expect(() => clean('<svg><g/></svg>')).toThrow(/viewBox/)
  })

  test('a root that gives its own fill or role keeps it', () => {
    const html = clean('<svg viewBox="0 0 1 1" fill="none" role="presentation"><g/></svg>')
    expect(html).toContain('fill="none"')
    expect(html).not.toContain('currentColor')
    expect(html.match(/role=/g)).toHaveLength(1)
  })

  test('text is escaped, and entities in it are read once', () => {
    const html = clean('<svg viewBox="0 0 1 1"><text x="1" y="1">a &lt;b&gt; &amp; c &#60;d</text></svg>')
    expect(html).toContain('>a &lt;b&gt; &amp; c &lt;d</text>')
  })

  test('comments, and harmless extras models add, are dropped without a word', () => {
    const html = clean('<!-- hi --><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" class="x" viewBox="0 0 1 1"><g class="y"/></svg>')
    expect(html).not.toContain('class')
    expect(html).not.toContain('version')
    expect(html.match(/xmlns/g)).toHaveLength(1)
  })

  test('a style attribute may set looks, and nothing else', () => {
    const html = clean('<svg viewBox="0 0 1 1"><rect style="fill:red; position:absolute; background:url(http://x/y); stroke-width:2" width="1" height="1"/></svg>')
    expect(html).toContain('fill="red"')
    expect(html).toContain('stroke-width="2"')
    expect(html).not.toContain('position')
    expect(html).not.toContain('http://x')
    expect(html).not.toContain('style=')
  })

  test('ids, and every reference to one, get this picture its own prefix', () => {
    const html = clean('<svg viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><rect fill="url(#g)" width="1" height="1" clip-path="url(#c)"/><use href="#g"/></svg>')
    expect(html).toContain('id="p-g"')
    expect(html).toContain('fill="url(#p-g)"')
    expect(html).toContain('clip-path="url(#p-c)"')
    expect(html).toContain('href="#p-g"')
  })
})

describe('what is refused', () => {
  const bad = (source: string, message: RegExp) => expect(() => clean(source)).toThrow(message)
  const wrap = (inner: string) => `<svg viewBox="0 0 10 10">${inner}</svg>`

  test('scripts, styles, pictures, links, frames and animation', () => {
    bad(wrap('<script>alert(1)</script>'), /script.*isn.t allowed/)
    bad(wrap('<style>*{fill:red}</style>'), /style.*isn.t allowed/)
    bad(wrap('<image href="http://evil/x.png"/>'), /image.*isn.t allowed/)
    bad(wrap('<foreignObject><div>x</div></foreignObject>'), /foreignObject.*isn.t allowed/)
    bad(wrap('<a href="javascript:alert(1)"><rect/></a>'), /<a> isn.t allowed/)
    bad(wrap('<animate attributeName="href" to="javascript:x"/>'), /animate.*isn.t allowed/)
    bad(wrap('<set attributeName="onclick"/>'), /set.*isn.t allowed/)
    bad(wrap('<iframe src="x"/>'), /iframe.*isn.t allowed/)
  })

  test('event handlers', () => {
    bad(wrap('<rect onclick="alert(1)"/>'), /Event handlers/)
    bad('<svg viewBox="0 0 1 1" onload="alert(1)"/>', /Event handlers/)
    bad(wrap('<rect ONMOUSEOVER="x"/>'), /Event handlers/)
  })

  test('a link anywhere but to another part of the picture', () => {
    bad(wrap('<use href="https://evil/x.svg#a"/>'), /isn.t a value/)
    bad(wrap('<use xlink:href="data:image/svg+xml,x"/>'), /isn.t a value/)
    bad(wrap('<rect href="#a"/>'), /Links/)
  })

  test('a doctype, an XML declaration and CDATA', () => {
    bad('<?xml version="1.0"?><svg viewBox="0 0 1 1"/>', /doctype/)
    bad('<!DOCTYPE svg [<!ENTITY x "y">]><svg viewBox="0 0 1 1"/>', /doctype/)
    bad(wrap('<text><![CDATA[x]]></text>'), /doctype/)
  })

  test('values that are not the kind of thing the attribute takes', () => {
    bad(wrap('<path d="M0 0 L10 10 url(javascript:x)"/>'), /isn.t a value/)
    bad(wrap('<path d="M0 0 <script>"/>'), /"<"/)
    bad(wrap('<rect id="a b"/>'), /isn.t a value/)
    bad(wrap('<rect id="1abc"/>'), /isn.t a value/)
    bad('<svg viewBox="javascript:alert(1)"/>', /isn.t a value/)
  })

  test('external and odd colors and references are dropped, never passed on', () => {
    for (const fill of ['url(http://evil/x#a)', "url('//evil')", 'expression(alert(1))', 'red;background:url(x)', 'javascript:alert(1)', 'var(--evil)', 'var(--tk-a) url(x)']) {
      const html = clean(wrap(`<rect fill="${fill}" width="1" height="1"/>`))
      expect(html).not.toMatch(/evil|javascript|expression|background/)
      expect(html).not.toContain('<rect fill=')
    }
    expect(clean(wrap('<rect fill="var(--tk-accent)" stroke="#fff" width="1" height="1"/>'))).toContain('fill="var(--tk-accent)" stroke="#fff"')
  })

  test('malformed markup', () => {
    bad(wrap('<g><rect/></svg>'), /doesn.t match/)
    bad('<svg viewBox="0 0 1 1"><g>', /never closed/)
    bad('<g/>', /starts with <svg/)
    bad('', /is an <svg>/)
    bad('hello', /is an <svg>|Text/)
    bad(wrap('<rect width=5/>'), /needs quotes/)
    bad(wrap('<rect width/>'), /no value/)
    bad(wrap('<rect width="5"'), /isn.t an attribute/)
    bad('<svg viewBox="0 0 1 1"><rect width="5"', /never closed/)
    bad('<svg viewBox="0 0 1 1"/><g/>', /more after/)
    bad('<svg viewBox="0 0 1 1"></svg>trailing', /text after/)
    bad(wrap('<svg viewBox="0 0 1 1"/>'), /inside an <svg>/)
    bad(wrap('hello'), /Text has to be inside/)
    bad(wrap('<g>hello</g>'), /Text has to be inside/)
  })

  test('markup inside text', () => {
    bad(wrap('<text><b>x</b></text>'), /<b> isn.t allowed/)
    bad(wrap('<text><script>x</script></text>'), /script.*isn.t allowed/)
  })

  test('a quote in a value cannot end the attribute', () => {
    const html = clean(wrap('<rect aria-label="x&quot; onclick=&quot;alert(1)" width="1" height="1"/>'))
    expect(html).toContain('aria-label="x&quot; onclick=&quot;alert(1)"')
    // Three attributes, so six quotes: the one in the value did not open another.
    expect(html.match(/<rect[^>]*>/)![0].match(/"/g)).toHaveLength(6)
  })

  test('size limits', () => {
    expect(() => clean(`<svg viewBox="0 0 1 1">${'<g/>'.repeat(301)}</svg>`)).toThrow(/more than 300 elements/)
    expect(() => clean(`<svg viewBox="0 0 1 1"><text>${'x'.repeat(MAX_SVG_CHARS)}</text></svg>`)).toThrow(/longer than/)
    expect(() => clean(`<svg viewBox="0 0 1 1"><rect ${Array.from({ length: 41 }, (_, i) => `a${i}="1"`).join(' ')}/></svg>`)).toThrow(/more than 40 attributes/)
  })
})

test('the svg block is a built-in that may sit beside text', () => {
  const block = BUILT_IN_BLOCKS.find((b) => b.name === 'svg')
  expect(block).toBeDefined()
  expect(block!.aside).toEqual({ width: 260 })
})
