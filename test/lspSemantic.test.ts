import { describe, expect, test } from 'bun:test'
import { Text } from '@codemirror/state'
import { decodeTokens, semanticClass, tokenDecorations } from '../src/editor/lsp/semantic'

const legend = { tokenTypes: ['variable', 'function', 'class'], tokenModifiers: ['declaration', 'defaultLibrary', 'readonly'] }
const doc = Text.of(['const x = document.body', 'class A {}'])

describe('decoding', () => {
  test('steps from the last token, resetting the column on a new line', () => {
    // `document` (line 0, col 10, length 8, variable + defaultLibrary), then `A` (next line, col 6, length 1, class + declaration)
    const tokens = decodeTokens([0, 10, 8, 0, 0b010, 1, 6, 1, 2, 0b001], legend, doc)
    expect(tokens).toEqual([
      { from: 10, to: 18, type: 'variable', modifiers: ['defaultLibrary'] },
      { from: 24 + 6, to: 24 + 7, type: 'class', modifiers: ['declaration'] },
    ])
    expect(doc.sliceString(10, 18)).toBe('document')
  })

  test('a token that does not fit the text is dropped, not placed wrongly', () => {
    expect(decodeTokens([0, 20, 50, 0, 0], legend, doc)).toEqual([])
    expect(decodeTokens([9, 0, 1, 0, 0], legend, doc)).toEqual([])
    expect(decodeTokens([0, 0, 1, 7, 0], legend, doc)).toEqual([]) // unknown type
    expect(decodeTokens([0, 0, 0, 0, 0], legend, doc)).toEqual([])
    expect(decodeTokens([0, 0, 1], legend, doc)).toEqual([]) // cut short
  })
})

describe('classes', () => {
  test('standard-library variables and constants are colored as constants; plain variables are left alone', () => {
    expect(semanticClass('variable', ['defaultLibrary'])).toBe('cm-sem-constant')
    expect(semanticClass('variable', ['readonly'])).toBe('cm-sem-constant')
    expect(semanticClass('variable', ['readonly', 'declaration'])).toBeNull()
    expect(semanticClass('variable', [])).toBeNull()
    expect(semanticClass('parameter', [])).toBeNull()
  })

  test('functions, types and properties get theirs', () => {
    expect(semanticClass('function', [])).toBe('cm-sem-function')
    expect(semanticClass('class', [])).toBe('cm-sem-type')
    expect(semanticClass('property', [])).toBe('cm-sem-property')
  })

  test('only the colored ones become marks', () => {
    const set = tokenDecorations([
      { from: 10, to: 18, type: 'variable', modifiers: ['defaultLibrary'] },
      { from: 6, to: 7, type: 'variable', modifiers: [] },
    ])
    expect(set.size).toBe(1)
  })
})
