import { describe, expect, test } from 'bun:test'
import { hoveredName } from '../src/editor/hoverExpression'

describe('the name under the pointer', () => {
  test('a plain name', () => {
    expect(hoveredName('total = a + b', 1)).toMatchObject({ word: 'total', expression: 'total', wordFrom: 0, wordTo: 5 })
    expect(hoveredName('total = a + b', 8)).toMatchObject({ word: 'a', expression: 'a' })
  })

  test('the pointer on the end of a name still counts', () => {
    expect(hoveredName('total = 1', 5)?.word).toBe('total')
  })

  test('a name reached through others is the whole expression, however far the pointer is along it', () => {
    const line = 'x = self.items.count'
    expect(hoveredName(line, line.indexOf('count') + 1)).toMatchObject({ word: 'count', expression: 'self.items.count', from: 4 })
    expect(hoveredName(line, line.indexOf('items') + 1)).toMatchObject({ word: 'items', expression: 'self.items' })
    expect(hoveredName(line, 5)).toMatchObject({ word: 'self', expression: 'self' })
  })

  test('only dotted links are followed: a call or an index breaks the chain', () => {
    expect(hoveredName('f(a).b', 5)).toMatchObject({ word: 'b', expression: 'b' })
    expect(hoveredName('a[0].b', 5)).toMatchObject({ word: 'b', expression: 'b' })
  })

  test('numbers, spaces and operators are not names', () => {
    expect(hoveredName('x = 123', 5)).toBeNull()
    expect(hoveredName('x = 0x1f', 6)).toBeNull()
    expect(hoveredName('a  +  b', 3)).toBeNull()
    expect(hoveredName('a + b', 2)).toBeNull()
    expect(hoveredName('', 0)).toBeNull()
    expect(hoveredName('abc', 9)).toBeNull()
  })

  test('letters beyond ASCII and $ and _ are part of names', () => {
    expect(hoveredName('naïve_$x = 1', 3)?.word).toBe('naïve_$x')
  })
})
