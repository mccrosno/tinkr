import { describe, expect, test } from 'bun:test'
import { PAGE_HEIGHTS, clampZoom, pageDocument, pageHeight } from '../src/app/pageView'

const colors = { thumb: 'rgb(1, 2, 3)', hover: '#fff</style><script>' }

describe('a shown page', () => {
  test('has the policy first, themed scroll bars, then itself', () => {
    const doc = pageDocument('<p>mine</p>', colors)
    expect(doc.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true)
    expect(doc).toContain('rgb(1, 2, 3)')
    expect(doc).not.toContain('#fff</style>')
    expect(doc.endsWith('<p>mine</p>')).toBe(true)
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
