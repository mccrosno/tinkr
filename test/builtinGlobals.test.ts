import { describe, expect, test } from 'bun:test'
import { javascript } from '@codemirror/lang-javascript'
import { python } from '@codemirror/lang-python'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { builtinGlobalRanges } from '../src/editor/builtinGlobals'

function names(text: string, ext = javascript()): string[] {
  const state = EditorState.create({ doc: text, extensions: [ext] })
  ensureSyntaxTree(state, state.doc.length, 5000)
  return builtinGlobalRanges(state).map((r) => text.slice(r.from, r.to))
}

describe('builtinGlobalRanges', () => {
  test('finds the browser globals in a plain script', () => {
    expect(names('document.getElementById("x"); console.log(window)')).toEqual(['document', 'console', 'window'])
  })

  test('does not color a property that happens to share a name', () => {
    expect(names('const o = { document: 1 }; o.document; o.console.log(1)')).toEqual([])
  })

  test('does not color a name the program declares itself', () => {
    expect(names('const document = 1; function window() {}')).toEqual([])
  })

  test('works in TypeScript and JSX', () => {
    expect(names('const a: number = Math.max(1, 2)', javascript({ typescript: true }))).toEqual(['Math'])
    expect(names('const x = <div>{JSON.stringify(1)}</div>', javascript({ jsx: true }))).toEqual(['JSON'])
  })

  test('leaves other languages alone', () => {
    expect(names('document = 1\nprint(document)', python())).toEqual([])
  })

  test('only looks inside the range it is given', () => {
    const text = 'window; document'
    const state = EditorState.create({ doc: text, extensions: [javascript()] })
    ensureSyntaxTree(state, state.doc.length, 5000)
    expect(builtinGlobalRanges(state, 8, text.length).map((r) => text.slice(r.from, r.to))).toEqual(['document'])
  })
})
