// share(): structural sharing for view-models (src/kit/skin/share.ts).

import { describe, expect, test } from 'bun:test'
import { makeBundle } from '../src/kit/model/bundle'
import { share } from '../src/kit/skin/share'

describe('share', () => {
  test('a first list, empty or not, is kept as given (frozen), never replaced by the missing one', () => {
    expect(share(undefined, [])).toEqual([])
    expect(share(null, { pins: [] }).pins).toEqual([])
    expect(Object.isFrozen(share(undefined, [1]))).toBe(true)
  })

  test('equal parts keep their identity; changed ones are new', () => {
    const a = share(null, { list: [{ key: 'x', n: 1 }, { key: 'y', n: 2 }], label: 'a' })
    const b = share(a, { list: [{ key: 'x', n: 1 }, { key: 'y', n: 3 }], label: 'a' })
    expect(b.list[0]).toBe(a.list[0])
    expect(b.list[1]).not.toBe(a.list[1])
    expect(share(b, { list: [{ key: 'x', n: 1 }, { key: 'y', n: 3 }], label: 'a' })).toBe(b)
    expect(share([], [])).toEqual([])
  })

  test('bundles are equal when they would write the same attributes', () => {
    const one = makeBundle('k', { 'aria-label': 'Stop' }, { click: () => {} })
    const two = makeBundle('k', { 'aria-label': 'Stop' }, { click: () => {} })
    expect(share(one, two)).toBe(one)
    expect(share(one, makeBundle('k', { 'aria-label': 'Go' }))).not.toBe(one)
  })
})
