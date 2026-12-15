import { describe, expect, test } from 'bun:test'
import { PAGE_HEIGHTS, PAGE_POLICY, clampZoom, pageDocument, pageHeight } from '../src/app/pageView'

const colors = { thumb: 'rgb(1, 2, 3)', hover: '#fff</style><script>' }

describe('a shown page', () => {
  // The frame inside the outer one, as the browser will read it back out of the attribute.
  const inside = (doc: string) => /<iframe [^>]*srcdoc="([^"]*)"><\/iframe>/.exec(doc)![1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&')

  test('has the policy first, themed scroll bars, then itself', () => {
    const page = inside(pageDocument('<p>mine</p>', colors))
    expect(page.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true)
    expect(page).toContain('rgb(1, 2, 3)')
    expect(page).not.toContain('#fff</style>')
    expect(page.endsWith('<p>mine</p>')).toBe(true)
  })

  test('is held in a frame whose policy stops it navigating away', () => {
    const html = `<p title="a &quot; b">"x" &amp; </iframe><script>1</script></p>`
    const doc = pageDocument(html, colors)
    expect(doc.startsWith(`<meta http-equiv="Content-Security-Policy" content="${PAGE_POLICY}">`)).toBe(true)
    // Nothing of the page's is loose in the outer document, however it is quoted.
    expect(doc.match(/<iframe /g)).toHaveLength(1)
    expect(doc).toContain('<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="')
    expect(inside(doc).endsWith(html)).toBe(true)
    expect(PAGE_POLICY).toContain("default-src 'none'")
    expect(PAGE_POLICY).not.toContain('frame-src')
  })

  test('the large view keeps its own names out of the page, so the page can declare any', () => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(inside(pageDocument('', colors, true)))![1]!
    // Scripts of one page share a global scope, so a top-level `var z` or `function set` of
    // Tinkr's would make the page's own `let set` fail with "already declared" (found 2026-12-15).
    expect(script.startsWith('(function(){')).toBe(true)
    expect(script.endsWith('})()')).toBe(true)
    expect(() => new Function(script)).not.toThrow()
  })

  test('takes the theme color scheme, and nothing else from it', () => {
    expect(pageDocument('', { ...colors, scheme: 'light' })).toContain(':root{color-scheme:light}')
    expect(pageDocument('', { ...colors, scheme: '</style><p>' })).toContain(':root{color-scheme:dark}')
  })

  test('fits its height within limits', () => {
    expect(pageHeight(0, false)).toBe(PAGE_HEIGHTS.usual)
    expect(pageHeight(30, false)).toBe(PAGE_HEIGHTS.min)
    expect(pageHeight(200, false)).toBe(200)
    expect(pageHeight(5000, false)).toBe(PAGE_HEIGHTS.fit)
    expect(pageHeight(5000, true)).toBe(PAGE_HEIGHTS.tall)
    expect(clampZoom(100)).toBe(4)
  })
})
