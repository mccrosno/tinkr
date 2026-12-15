import { describe, expect, test } from 'bun:test'
import { EditorState, Text } from '@codemirror/state'
import { search, setSearchQuery, SearchQuery } from '@codemirror/search'
import { changeMarks, matchMarks, minimap } from '../src/editor/minimap'

const doc = Text.of(['one', 'two', 'three', 'four', 'five'])
// "two" starts at 4, "three" at 8, "four" at 14, "five" at 19.

describe('changeMarks', () => {
  test('added or changed lines are marked, from the first line to the last', () => {
    expect(changeMarks([{ fromB: 4, toB: 14, endB: 13 }], doc)).toEqual({ 2: 'added', 3: 'added' })
  })

  test('lines that were only removed are marked where they were', () => {
    expect(changeMarks([{ fromB: 8, toB: 8, endB: 8 }], doc)).toEqual({ 3: 'removed' })
  })

  test('a removal beside a change keeps the change', () => {
    const marks = changeMarks([{ fromB: 8, toB: 8, endB: 8 }, { fromB: 8, toB: 13, endB: 13 }], doc)
    expect(marks[3]).toBe('added')
  })

  test('a position past the end does not throw', () => {
    expect(changeMarks([{ fromB: 999, toB: 999, endB: 999 }], doc)).toEqual({ 5: 'removed' })
  })
})

describe('matchMarks', () => {
  const state = (text: string, search_: string) =>
    EditorState.create({ doc: text, extensions: [search()] }).update({ effects: setSearchQuery.of(new SearchQuery({ search: search_ })) }).state

  test('nothing is marked while the Find bar is closed', () => {
    expect(matchMarks(state('a\nb\na', 'a'))).toEqual({})
  })

  // With the bar open the marks follow its search; that needs a real view, so it is checked in the app.
})

describe('minimap extension', () => {
  test('is empty when switched off or when the editor is too narrow', () => {
    expect(minimap({ on: false, fits: true, text: 'colored' })).toEqual([])
    expect(minimap({ on: true, fits: false, text: 'colored' })).toEqual([])
    expect(minimap({ on: true, fits: true, text: 'colored' })).not.toEqual([])
  })
})
