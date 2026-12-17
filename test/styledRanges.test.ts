import { describe, expect, test } from 'bun:test'
import { EditorState, type TransactionSpec } from '@codemirror/state'
import { history, undo } from '@codemirror/commands'
import { forgetRange, rangeOf, replaceRange, styledRanges } from '../src/chat/styledRanges'

const make = (doc: string, anchor = doc.length) => EditorState.create({ doc, selection: { anchor }, extensions: [styledRanges, history()] })
const apply = (s: EditorState, spec: TransactionSpec) => s.update(spec).state

describe('styled ranges', () => {
  test('a first guess goes in at the caret, styled, and the caret follows it', () => {
    const s = apply(make('Hello '), replaceRange(make('Hello '), 'voice', 'wor', 'interim', 6))
    expect(s.doc.toString()).toBe('Hello wor')
    expect(rangeOf(s, 'voice')).toMatchObject({ from: 6, to: 9, style: 'interim' })
    expect(s.selection.main.head).toBe(9)
  })

  test('new words after a word get a space before them, outside the range', () => {
    let s = make('Hello')
    s = apply(s, replaceRange(s, 'voice', 'world', 'interim', 5))
    expect(s.doc.toString()).toBe('Hello world')
    expect(rangeOf(s, 'voice')).toMatchObject({ from: 6, to: 11 })
    s = apply(s, replaceRange(s, 'voice', 'world peace', 'interim', 5))
    expect(s.doc.toString()).toBe('Hello world peace') // the space is kept, not added twice
  })

  test('no space is added after a space, a newline, or at the start', () => {
    for (const before of ['Hi ', 'Hi\n', '']) {
      const s = apply(make(before), replaceRange(make(before), 'voice', 'there', 'interim', before.length))
      expect(s.doc.toString()).toBe(`${before}there`)
    }
  })

  test('a later guess replaces the earlier one in place', () => {
    let s = make('Hi ')
    s = apply(s, replaceRange(s, 'voice', 'wor', 'interim', 3))
    s = apply(s, replaceRange(s, 'voice', 'world peace', 'interim', 3))
    expect(s.doc.toString()).toBe('Hi world peace')
    expect(rangeOf(s, 'voice')).toMatchObject({ from: 3, to: 14 })
  })

  test('deleting an earlier sentence moves the range with it', () => {
    let s = make('forget that. ')
    s = apply(s, replaceRange(s, 'voice', 'new words', 'interim', 13))
    s = apply(s, { changes: { from: 0, to: 13 } })
    expect(s.doc.toString()).toBe('new words')
    expect(rangeOf(s, 'voice')).toMatchObject({ from: 0, to: 9 })
  })

  test('typing inside the range makes it the person’s own text', () => {
    let s = make('')
    s = apply(s, replaceRange(s, 'voice', 'hello there', 'interim', 0))
    s = apply(s, { changes: { from: 5, insert: ',' } })
    expect(rangeOf(s, 'voice')).toBeUndefined()
    expect(s.doc.toString()).toBe('hello, there')
  })

  test('deleting the whole range removes it', () => {
    let s = make('')
    s = apply(s, replaceRange(s, 'voice', 'hello', 'interim', 0))
    s = apply(s, { changes: { from: 0, to: 5 } })
    expect(rangeOf(s, 'voice')).toBeUndefined()
  })

  test('an empty guess clears the range and its text', () => {
    let s = make('')
    s = apply(s, replaceRange(s, 'voice', 'hello', 'interim', 0))
    s = apply(s, replaceRange(s, 'voice', '', 'interim', 0))
    expect(s.doc.toString()).toBe('')
    expect(rangeOf(s, 'voice')).toBeUndefined()
  })

  test('forgetting a range keeps its text', () => {
    let s = make('')
    s = apply(s, replaceRange(s, 'voice', 'settled', 'interim', 0))
    s = apply(s, forgetRange('voice'))
    expect(s.doc.toString()).toBe('settled')
    expect(rangeOf(s, 'voice')).toBeUndefined()
  })

  test('the caret stays put when it is somewhere else', () => {
    let s = make('start middle end', 5)
    s = apply(s, replaceRange(s, 'voice', 'x', 'interim', 16))
    expect(s.selection.main.head).toBe(5)
  })

  test('guesses stay out of Undo, so Undo takes back the person’s own edit', () => {
    let s = make('')
    s = apply(s, { changes: { from: 0, insert: 'typed ' }, userEvent: 'input.type' })
    s = apply(s, replaceRange(s, 'voice', 'spoken', 'interim', 6))
    let out = s
    undo({ state: s, dispatch: (tr) => (out = tr.state) })
    expect(out.doc.toString()).toBe('spoken')
  })
})
