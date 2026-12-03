import { describe, expect, test } from 'bun:test'
import { animatedWebp, changedRect } from '../src/app/animatedWebp'
import { stillTimes } from '../src/app/stillTimes'

describe('which frames Claude is shown', () => {
  test('spread from the start, leaving the end for the final frame', () => {
    expect(stillTimes(6000, 4)).toEqual([0, 2000, 4000])
    expect(stillTimes(6000, 1)).toEqual([])
  })
})

describe('what changed between two frames', () => {
  const blank = () => new Uint32Array(8 * 6)
  const at = (...points: [number, number][]) => {
    const frame = blank()
    for (const [x, y] of points) frame[y * 8 + x] = 1
    return frame
  }

  test('nothing', () => expect(changedRect(blank(), blank(), 8, 6)).toBeNull())

  test('the box around the differences, starting on even numbers', () => {
    expect(changedRect(blank(), at([3, 3], [5, 4]), 8, 6)).toEqual({ x: 2, y: 2, w: 4, h: 3 })
    expect(changedRect(blank(), at([0, 0], [7, 5]), 8, 6)).toEqual({ x: 0, y: 0, w: 8, h: 6 })
  })
})

describe('the animation file', () => {
  const bytes = (s: string) => [...s].map((c) => c.charCodeAt(0))
  const le = (n: number, size: number) => Array.from({ length: size }, (_, i) => (n >>> (8 * i)) & 0xff)
  const chunk = (name: string, content: number[]) => [...bytes(name), ...le(content.length, 4), ...content, ...(content.length % 2 ? [0] : [])]
  // A still WebP with a color profile, which has no place in a frame, and 3 bytes of pixels.
  const still = () => {
    const body = [...bytes('WEBP'), ...chunk('ICCP', [9, 9]), ...chunk('VP8 ', [1, 2, 3])]
    return Uint8Array.from([...bytes('RIFF'), ...le(body.length, 4), ...body])
  }

  test('holds each frame at its place for its time, looping', () => {
    const out = animatedWebp(
      [
        { webp: still(), rect: { x: 0, y: 0, w: 300, h: 200 }, ms: 100 },
        { webp: still(), rect: { x: 4, y: 6, w: 10, h: 11 }, ms: 250 },
      ],
      300,
      200,
    )
    const frame = (x: number, y: number, w: number, h: number, ms: number) =>
      chunk('ANMF', [...le(x / 2, 3), ...le(y / 2, 3), ...le(w - 1, 3), ...le(h - 1, 3), ...le(ms, 3), 2, ...chunk('VP8 ', [1, 2, 3])])
    const body = [
      ...bytes('WEBP'),
      ...chunk('VP8X', [...le(2, 4), ...le(299, 3), ...le(199, 3)]),
      ...chunk('ANIM', le(0, 6)),
      ...frame(0, 0, 300, 200, 100),
      ...frame(4, 6, 10, 11, 250),
    ]
    expect([...out]).toEqual([...bytes('RIFF'), ...le(body.length, 4), ...body])
  })

  test('refuses a picture that is not a WebP', () => {
    expect(() => animatedWebp([{ webp: new Uint8Array(20), rect: { x: 0, y: 0, w: 2, h: 2 }, ms: 100 }], 2, 2)).toThrow(/WebP/)
  })
})
