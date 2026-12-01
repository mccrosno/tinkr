import { describe, expect, test } from 'bun:test'
import { cropBox, toBase64 } from '../src/app/screenshot'

describe('cutting a panel out of the window picture', () => {
  const page = { cssWidth: 1000, cssHeight: 600, scale: 1 }

  test('a picture the size of the page: the panel is where the page says', () => {
    expect(cropBox({ width: 1000, height: 600 }, page, { left: 100, top: 50, width: 300, height: 200 })).toEqual({ x: 100, y: 50, w: 300, h: 200 })
  })

  test('a screen with scaling: device pixels are CSS pixels times the scale', () => {
    expect(cropBox({ width: 1500, height: 900 }, { ...page, scale: 1.5 }, { left: 100, top: 50, width: 300, height: 200 })).toEqual({ x: 150, y: 75, w: 450, h: 300 })
  })

  test("a picture a little bigger than the page (the window's border) shifts the panel by the border", () => {
    // 22 px wider: 11 on each side. The extra height left after the bottom border is above the page.
    expect(cropBox({ width: 1022, height: 630 }, page, { left: 100, top: 50, width: 300, height: 200 })).toEqual({ x: 111, y: 50 + 19, w: 300, h: 200 })
    // Less extra height than that: nothing is above the page.
    expect(cropBox({ width: 1022, height: 608 }, page, { left: 100, top: 50, width: 300, height: 200 })).toEqual({ x: 111, y: 50, w: 300, h: 200 })
  })

  test('is cut to the picture, and is null when nothing is inside it', () => {
    expect(cropBox({ width: 1000, height: 600 }, page, { left: 900, top: 500, width: 300, height: 300 })).toEqual({ x: 900, y: 500, w: 100, h: 100 })
    expect(cropBox({ width: 1000, height: 600 }, page, { left: 1200, top: 0, width: 50, height: 50 })).toBeNull()
  })
})

describe('base64', () => {
  test('matches the standard encoding, including for long input', () => {
    expect(toBase64(new Uint8Array([72, 105, 33]))).toBe('SGkh')
    const big = new Uint8Array(100_000).map((_, i) => i % 251)
    expect(toBase64(big)).toBe(Buffer.from(big).toString('base64'))
  })
})
