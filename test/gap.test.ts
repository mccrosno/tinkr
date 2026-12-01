import { describe, expect, test } from 'bun:test'
import { readGap } from '../src/layout/gap'

describe('a theme’s gap', () => {
  test('is read as pixels and kept in range; anything else is refused', () => {
    expect(['8px', ' 0 ', '2.5px', '900px'].map(readGap)).toEqual([8, 0, 2.5, 24])
    expect(['', '1em', '-4px', 'calc(2px + 2px)'].map(readGap)).toEqual([null, null, null, null])
  })
})
