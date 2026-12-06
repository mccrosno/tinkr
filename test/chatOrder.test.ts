import { describe, expect, test } from 'bun:test'
import { applyOrder, cleanPins, nudgePin, placePin, splitPinned, unpin } from '../src/chat/order'

const chats = ['a', 'b', 'c', 'd'].map((sessionId) => ({ sessionId }))

describe('splitPinned', () => {
  test('pinned chats come in the user order, the rest keep theirs', () => {
    const { pinned, rest } = splitPinned(chats, ['c', 'a'])
    expect(pinned.map((c) => c.sessionId)).toEqual(['c', 'a'])
    expect(rest.map((c) => c.sessionId)).toEqual(['b', 'd'])
  })

  test('a pin with no chat in the list is skipped', () => {
    expect(splitPinned(chats, ['zz', 'b']).pinned.map((c) => c.sessionId)).toEqual(['b'])
  })
})

describe('placePin', () => {
  test('drops before another pin, or at the end', () => {
    expect(placePin(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b'])
    expect(placePin(['a', 'b', 'c'], 'a', null)).toEqual(['b', 'c', 'a'])
  })

  test('an unpinned chat is pinned where it lands', () => {
    expect(placePin(['a', 'b'], 'x', 'b')).toEqual(['a', 'x', 'b'])
    expect(placePin(['a', 'b'], 'x', 'not-pinned')).toEqual(['a', 'b', 'x'])
  })

  test('on itself changes nothing', () => {
    expect(placePin(['a', 'b'], 'a', 'a')).toEqual(['a', 'b'])
  })
})

describe('nudgePin and unpin', () => {
  test('moves one place, stopping at the ends', () => {
    expect(nudgePin(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c'])
    expect(nudgePin(['a', 'b', 'c'], 'a', -1)).toEqual(['a', 'b', 'c'])
    expect(nudgePin(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'b', 'c'])
    expect(nudgePin(['a', 'b'], 'zz', 1)).toEqual(['a', 'b'])
  })

  test('unpin removes it', () => {
    expect(unpin(['a', 'b'], 'a')).toEqual(['b'])
  })
})

describe('cleanPins', () => {
  test('keeps text ids once each; anything else gives none', () => {
    expect(cleanPins(['a', 3, 'a', '', 'b'])).toEqual(['a', 'b'])
    expect(cleanPins('a')).toEqual([])
    expect(cleanPins(undefined)).toEqual([])
  })
})

describe('applyOrder', () => {
  test('placed chats keep the user order, new ones go on top', () => {
    const list = ['n1', 'a', 'b', 'c'].map((sessionId) => ({ sessionId }))
    expect(applyOrder(list, ['c', 'a', 'gone']).map((c) => c.sessionId)).toEqual(['n1', 'b', 'c', 'a'])
    expect(applyOrder(list, []).map((c) => c.sessionId)).toEqual(['n1', 'a', 'b', 'c'])
  })

  test('a longer limit holds a longer order', () => {
    const ids = Array.from({ length: 300 }, (_, i) => `c${i}`)
    expect(cleanPins(ids)).toHaveLength(100)
    expect(cleanPins(ids, 1000)).toHaveLength(300)
    expect(placePin(ids, 'c0', null, 1000)).toHaveLength(300)
  })
})
