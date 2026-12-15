import { describe, expect, test } from 'bun:test'
import { javascript } from '@codemirror/lang-javascript'
import { EditorState } from '@codemirror/state'
import { ensureSyntaxTree } from '@codemirror/language'
import { bracketColors, inText, scanBrackets } from '../src/editor/bracketColors'

const depths = (text: string) => scanBrackets(text).map((m) => `${text[m.pos]}${m.depth}${m.bad ? '!' : ''}`).join(' ')

describe('scanBrackets', () => {
  test('nested brackets get deeper, and a closer gets the depth of its opener', () => {
    expect(depths('a(b[c{d}])')).toBe('(0 [1 {2 }2 ]1 )0')
  })

  test('siblings start over at the same depth', () => {
    expect(depths('(a)(b)')).toBe('(0 )0 (0 )0')
  })

  test('a closer that matches nothing is bad, and does not close the wrong bracket', () => {
    expect(depths('(]')).toBe('(0 ]1!')
    expect(depths(')')).toBe(')0!')
    expect(depths('(a]b)')).toBe('(0 ]1! )0')
  })

  test('an opener never closed stays open', () => {
    expect(depths('((a)')).toBe('(0 (1 )1')
  })

  test('brackets the caller skips are ignored', () => {
    const text = 'f("(") + g(x)'
    const skip = (pos: number) => pos === 3
    expect(scanBrackets(text, skip).map((m) => text[m.pos] + m.depth).join(' ')).toBe('(0 )0 (0 )0')
  })
})

/** A JavaScript state with its syntax tree fully parsed. */
function js(doc: string) {
  const state = EditorState.create({ doc, extensions: [javascript(), bracketColors] })
  ensureSyntaxTree(state, doc.length, 1000)
  return state
}

describe('inText', () => {
  test('brackets in strings and comments are text, others are code', () => {
    const doc = 'f("(") // )\ng(x)'
    const state = js(doc)
    expect(inText(state, doc.indexOf('(') + 0)).toBe(false) // f(
    expect(inText(state, doc.indexOf('"(') + 1)).toBe(true) // inside the string
    expect(inText(state, doc.indexOf('// )') + 3)).toBe(true) // inside the comment
    expect(inText(state, doc.indexOf('g(') + 1)).toBe(false)
  })

  test('the ${…} of a template string is code again', () => {
    const doc = 'const a = `x ${f(1)} (`'
    const state = js(doc)
    expect(inText(state, doc.indexOf('f(') + 1)).toBe(false)
    expect(inText(state, doc.lastIndexOf('('))).toBe(true)
  })
})
