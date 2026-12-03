import { describe, expect, test } from 'bun:test'
import MarkdownIt from 'markdown-it'
import { linkRemoteImages } from '../src/chat/images'

const md = new MarkdownIt({ html: false, linkify: true })
linkRemoteImages(md)

describe('pictures in replies', () => {
  test('a picture from the web becomes a link that shows its address', () => {
    const html = md.render('![chart](https://example.com/c.png?d=secret)')
    expect(html).not.toContain('<img')
    expect(html).toContain('<a href="https://example.com/c.png?d=secret">Image: chart (https://example.com/c.png?d=secret)</a>')
  })

  test('so do reference-style, protocol-relative and relative ones', () => {
    for (const text of ['![a][r]\n\n[r]: https://example.com/a.png', '![a](//example.com/a.png)', '![a](a.png)']) {
      expect(md.render(text)).not.toContain('<img')
    }
  })

  test('a linked picture keeps its link and holds no second one', () => {
    const html = md.render('[![badge](https://example.com/b.svg)](https://example.com/page)')
    expect(html).toContain('<a href="https://example.com/page">Image: badge</a>')
    expect(html).not.toContain('<img')
  })

  test('the description is escaped', () => {
    expect(md.render('![<b>"x"](https://example.com/a.png)')).not.toContain('<b>')
  })

  test('a picture embedded as data is still drawn', () => {
    expect(md.render('![dot](data:image/png;base64,iVBORw0KGgo=)')).toContain('<img src="data:image/png;base64,')
  })
})
