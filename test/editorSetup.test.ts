import { describe, expect, test } from 'bun:test'
import { EditorState, Text } from '@codemirror/state'
import { parseGoto, positionOf } from '../src/editor/gotoLine'
import { selectionText } from '../src/editor/selectionInfo'
import { hiddenLines, MOUSE } from '../src/editor/setup'

const doc = Text.of(['first', 'second line', '', 'fourth'])
const from = { line: 2, column: 3 }

describe('parseGoto', () => {
  test('a line number goes to the start of that line', () => {
    expect(parseGoto('4', doc, from)).toEqual({ place: { line: 4, column: 1 }, hint: 'Line 4 of 4 · column 1' })
  })

  test('line:column, and :column for this line', () => {
    expect(parseGoto('2:5', doc, from).place).toEqual({ line: 2, column: 5 })
    expect(parseGoto(':4', doc, from).place).toEqual({ line: 2, column: 4 })
    expect(parseGoto('2:', doc, from).place).toEqual({ line: 2, column: 1 })
  })

  test('+n and -n are lines down and up from here', () => {
    expect(parseGoto('+2', doc, from).place?.line).toBe(4)
    expect(parseGoto('-1', doc, from).place?.line).toBe(1)
  })

  test('past the end goes to the end, and says so', () => {
    const last = parseGoto('99', doc, from)
    expect(last.place).toEqual({ line: 4, column: 1 })
    expect(last.hint).toContain('(the last line)')
    expect(parseGoto('2:99', doc, from).place).toEqual({ line: 2, column: 12 })
    expect(parseGoto('0', doc, from).place?.line).toBe(1)
    expect(parseGoto('-9', doc, from).hint).toContain('(the first line)')
  })

  test('empty text asks for a line; words are refused', () => {
    expect(parseGoto('  ', doc, from)).toEqual({ place: null, hint: 'Type a line from 1 to 4, or line:column' })
    expect(parseGoto('abc', doc, from).place).toBeNull()
    expect(parseGoto('4:x', doc, from).place).toBeNull()
  })

  test('positionOf counts as CodeMirror does', () => {
    expect(positionOf(doc, { line: 1, column: 1 })).toBe(0)
    expect(positionOf(doc, { line: 2, column: 3 })).toBe(6 + 2)
  })
})

describe('selectionText', () => {
  test('nothing for a plain cursor', () => {
    expect(selectionText([{ from: 4, to: 4 }])).toBe('')
  })
  test('how much is selected', () => {
    expect(selectionText([{ from: 4, to: 10 }])).toBe('6 selected')
  })
  test('several cursors, and several selections', () => {
    expect(selectionText([{ from: 1, to: 1 }, { from: 5, to: 5 }, { from: 9, to: 9 }])).toBe('3 cursors')
    expect(selectionText([{ from: 1, to: 4 }, { from: 5, to: 7 }])).toBe('2 selections (5 selected)')
  })
})

describe('the mouse, as in VS Code', () => {
  test('Alt+click adds a cursor; Ctrl+click and Shift+Alt+click do not', () => {
    expect(MOUSE.addsCursor({ altKey: true })).toBe(true)
    expect(MOUSE.addsCursor({ altKey: false })).toBe(false)
    expect(MOUSE.addsCursor({ altKey: true, shiftKey: true })).toBe(false)
  })

  test('Shift+Alt+drag, with the main button, selects a column', () => {
    expect(MOUSE.columnSelect({ altKey: true, shiftKey: true, button: 0 })).toBe(true)
    expect(MOUSE.columnSelect({ altKey: true, shiftKey: false, button: 0 })).toBe(false)
    expect(MOUSE.columnSelect({ altKey: true, shiftKey: true, button: 2 })).toBe(false)
  })
})

describe('hiddenLines', () => {
  test('counts the lines a fold hides', () => {
    const state = EditorState.create({ doc: 'a {\n  b\n  c\n}' })
    expect(hiddenLines(state, { from: 3, to: state.doc.length })).toBe(3)
  })
})
