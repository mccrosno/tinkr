import { describe, expect, test } from 'bun:test'
import { cropBox, regionRect, toBase64 } from '../src/app/screenshot'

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

describe('regionRect', () => {
  test('counts from the window corner without a panel', () => {
    expect(regionRect({ x: 10, y: 20, width: 100, height: 50 })).toEqual({ left: 10, top: 20, width: 100, height: 50 })
  })

  test('counts from the panel corner and is cut to the panel', () => {
    const panel = { left: 200, top: 100, width: 300, height: 200 }
    expect(regionRect({ x: 10, y: 20, width: 100, height: 50 }, panel)).toEqual({ left: 210, top: 120, width: 100, height: 50 })
    expect(regionRect({ x: 250, y: 150, width: 200, height: 200 }, panel)).toEqual({ left: 450, top: 250, width: 50, height: 50 })
    expect(regionRect({ x: -20, y: -20, width: 50, height: 50 }, panel)).toEqual({ left: 200, top: 100, width: 30, height: 30 })
  })

  test('null when nothing of it is inside the panel', () => {
    expect(regionRect({ x: 400, y: 0, width: 50, height: 50 }, { left: 200, top: 100, width: 300, height: 200 })).toBeNull()
  })

  test('feeds cropBox like a panel does', () => {
    const page = { cssWidth: 1000, cssHeight: 600, scale: 1.5 }
    const rect = regionRect({ x: 100, y: 50, width: 300, height: 200 })!
    expect(cropBox({ width: 1500, height: 900 }, page, rect)).toEqual({ x: 150, y: 75, w: 450, h: 300 })
  })
})
