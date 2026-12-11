import { describe, expect, test } from 'bun:test'
import { COLS, FIELD, LIMITS, ROWS, START, drag, turnBox, type Box, type Layout } from '../src/tour/heroArt'
import { BUILDS, RESETS } from '../src/tour/heroRoutes'

const LOGO = BUILDS[0][BUILDS[0].length - 1]
const GAP = 24

const overlap = (a: Box, b: Box) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]

/** The sides on which `a` is clear of `b`, with room for the gap between them. */
function sides(a: Box, b: Box): string[] {
  const found = []
  if (a[0] + a[2] + GAP <= b[0]) found.push('left')
  if (b[0] + b[2] + GAP <= a[0]) found.push('right')
  if (a[1] + a[3] + GAP <= b[1]) found.push('above')
  if (b[1] + b[3] + GAP <= a[1]) found.push('below')
  return found
}

/**
 * Pieces moving in straight lines from one layout to the next never meet if every pair
 * stays clear on at least one same side in both.
 */
function crossings(from: Layout, to: Layout): string[] {
  const found = []
  for (let i = 0; i < from.length; i++)
    for (let j = i + 1; j < from.length; j++) {
      const after = sides(to[i], to[j])
      if (!sides(from[i], from[j]).some((side) => after.includes(side))) found.push(`${i} and ${j}`)
    }
  return found
}

describe("the logo's routes", () => {
  test('four builds, each ending as the logo, with five pieces inside the square', () => {
    expect(BUILDS.length).toBe(4)
    expect(RESETS.length).toBe(4)
    for (const path of BUILDS) expect(path[path.length - 1]).toEqual(LOGO)
    for (const path of RESETS) expect(path[0]).toEqual(LOGO)
    for (const layout of [...BUILDS, ...RESETS].flat()) {
      expect(layout.length).toBe(5)
      for (const [x, y, w, h] of layout) expect(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= FIELD && y + h <= FIELD).toBe(true)
    }
  })

  test('no two pieces ever cross', () => {
    for (const path of [...BUILDS, ...RESETS])
      for (let i = 1; i < path.length; i++) expect(crossings(path[i - 1], path[i])).toEqual([])
  })

  test('a quarter turn at the end of a reset is the start of the next build', () => {
    RESETS.forEach((path, n) => expect(path[path.length - 1].map(turnBox)).toEqual(BUILDS[(n + 1) % BUILDS.length][0]))
  })
})

describe('the background blocks', () => {
  test('stay a full tiling within their limits, however long they move', () => {
    // The same numbers every run.
    let seed = 1
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const blocks = START.map((b) => [...b] as Box)
    let changed = 0
    for (let tick = 0; tick < 3000; tick++) {
      const before = JSON.stringify(blocks)
      drag(blocks, random)
      if (JSON.stringify(blocks) !== before) changed++
      expect(blocks.reduce((sum, b) => sum + b[2] * b[3], 0)).toBe(COLS * ROWS)
      for (const [i, [x, y, w, h]] of blocks.entries()) {
        expect(x >= 0 && y >= 0 && x + w <= COLS && y + h <= ROWS).toBe(true)
        expect(w >= LIMITS.min[0] && w <= LIMITS.max[0] && h >= LIMITS.min[1] && h <= LIMITS.max[1]).toBe(true)
        for (let j = i + 1; j < blocks.length; j++) expect(overlap(blocks[i], blocks[j])).toBe(false)
      }
    }
    // They never settle into a layout with nothing left to move.
    expect(changed).toBeGreaterThan(2900)
  })
})
