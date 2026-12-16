import { describe, expect, test } from 'bun:test'
import { SearchQuery, search, setSearchQuery } from '@codemirror/search'
import { EditorState } from '@codemirror/state'
import { COUNT_LIMIT, countMatches, countText } from '../src/editor/findPanel'

/** A state with a search for `find`, and the selection on `at` (a [from, to] range). */
function state(doc: string, find: string, options: Partial<ConstructorParameters<typeof SearchQuery>[0]> = {}, at?: [number, number]) {
  const base = EditorState.create({ doc, extensions: [search()], selection: at ? { anchor: at[0], head: at[1] } : undefined })
  return base.update({ effects: setSearchQuery.of(new SearchQuery({ search: find, ...options })) }).state
}

describe('countMatches', () => {
  test('counts the matches and finds the one the selection is on', () => {
    const s = state('one two one two one', 'one', {}, [8, 11])
    expect(countMatches(s)).toEqual({ total: 3, index: 2, more: false })
  })

  test('index is 0 when the selection is on none of them', () => {
    expect(countMatches(state('one two one', 'one', {}, [4, 7]))).toEqual({ total: 2, index: 0, more: false })
  })

  test('match case, whole word and regular expressions change what is found', () => {
    expect(countMatches(state('Cat cat concat', 'cat')).total).toBe(3)
    expect(countMatches(state('Cat cat concat', 'cat', { caseSensitive: true })).total).toBe(2)
    expect(countMatches(state('Cat cat concat', 'cat', { wholeWord: true })).total).toBe(2)
    expect(countMatches(state('a1 b22 c333', '\\d+', { regexp: true })).total).toBe(3)
  })

  test('an empty or invalid search finds nothing', () => {
    expect(countMatches(state('abc', '')).total).toBe(0)
    expect(countMatches(state('abc', '(', { regexp: true })).total).toBe(0)
  })

  test('stops counting at the limit', () => {
    const count = countMatches(state('a'.repeat(COUNT_LIMIT + 50), 'a'))
    expect(count).toEqual({ total: COUNT_LIMIT, index: 0, more: true })
  })
})

describe('countText', () => {
  const q = (search: string, valid = true) => ({ search, valid })

  test('says nothing for an empty search', () => {
    expect(countText(q(''), { total: 0, index: 0, more: false })).toEqual({ text: '', bad: false })
  })

  test('"2 of 3" when the selection is on a match, "3 found" when it is not', () => {
    expect(countText(q('a'), { total: 3, index: 2, more: false })).toEqual({ text: '2 of 3', bad: false })
    expect(countText(q('a'), { total: 3, index: 0, more: false })).toEqual({ text: '3 found', bad: false })
  })

  test('a plus sign when there are more than it counts', () => {
    expect(countText(q('a'), { total: COUNT_LIMIT, index: 4, more: true }).text).toBe(`4 of ${COUNT_LIMIT}+`)
  })

  test('no results and an invalid expression are marked bad', () => {
    expect(countText(q('zzz'), { total: 0, index: 0, more: false })).toEqual({ text: 'No results', bad: true })
    expect(countText(q('(', false), { total: 0, index: 0, more: false })).toEqual({ text: 'Invalid', bad: true })
  })
})
