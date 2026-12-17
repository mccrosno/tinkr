import { describe, expect, test } from 'bun:test'
import { Text } from '@codemirror/state'
import { completionOptions, completionType, docBlocks, inlinePieces, markDiagnostics, toOffset, toPosition } from '../src/editor/lsp/convert'

const doc = (text: string) => Text.of(text.split('\n'))

describe('positions', () => {
  test('lines and columns turn into offsets and back', () => {
    const d = doc('ab\ncde\n\nf')
    expect(toOffset(d, { line: 1, character: 2 })).toBe(5)
    expect(toPosition(d, 5)).toEqual({ line: 1, character: 2 })
    expect(toPosition(d, d.length)).toEqual({ line: 3, character: 1 })
  })

  test('a position past the end of a line or the document stays inside it', () => {
    const d = doc('ab\ncd')
    expect(toOffset(d, { line: 0, character: 99 })).toBe(2)
    expect(toOffset(d, { line: 9, character: 0 })).toBe(d.length)
    expect(toOffset(d, { line: -1, character: 0 })).toBe(0)
  })

  test('columns count UTF-16 units, as the protocol and the editor both do', () => {
    const d = doc('a😀b')
    expect(toPosition(d, 3)).toEqual({ line: 0, character: 3 }) // after the emoji's two units
    expect(toOffset(d, { line: 0, character: 3 })).toBe(3)
  })
})

describe('documentation', () => {
  test('Markdown becomes text and code blocks, in order', () => {
    expect(docBlocks({ kind: 'markdown', value: '```typescript\nvar document: Document\n```\nThe **page** you are on.\n```js\nx()\n```' })).toEqual([
      { kind: 'code', text: 'var document: Document' },
      { kind: 'text', text: 'The **page** you are on.' },
      { kind: 'code', text: 'x()' },
    ])
  })

  test('older hover forms: a string, a language and value, and a list of them', () => {
    expect(docBlocks('just text')).toEqual([{ kind: 'text', text: 'just text' }])
    expect(docBlocks({ language: 'ts', value: 'let a' })).toEqual([{ kind: 'code', text: 'let a' }])
    expect(docBlocks(['one', { language: 'ts', value: 'two' }])).toEqual([{ kind: 'text', text: 'one' }, { kind: 'code', text: 'two' }])
    expect(docBlocks({ kind: 'plaintext', value: '```not a fence```' })).toEqual([{ kind: 'text', text: '```not a fence```' }])
    expect(docBlocks(null)).toEqual([])
    expect(docBlocks({ kind: 'markdown', value: '  ' })).toEqual([])
  })

  test('backticks mark code inside a line', () => {
    expect(inlinePieces('Use `getElementById` or `querySelector`.')).toEqual([
      { code: false, text: 'Use ' }, { code: true, text: 'getElementById' }, { code: false, text: ' or ' }, { code: true, text: 'querySelector' }, { code: false, text: '.' },
    ])
    expect(inlinePieces('a ` b')).toEqual([{ code: false, text: 'a ` b' }])
  })
})

describe('suggestions', () => {
  test('kinds map to the types CodeMirror draws icons for', () => {
    expect([2, 3, 6, 7, 14, 25, 99, undefined].map((k) => completionType(k))).toEqual(['method', 'function', 'variable', 'class', 'keyword', 'type', undefined, undefined])
  })

  test('the server\'s order is kept (sortText, else the order given), notes are cut short, deprecated ones are marked', () => {
    const options = completionOptions(
      [
        { label: 'b', sortText: '2' },
        { label: 'a', sortText: '1', detail: 'x'.repeat(80), kind: 3 },
        { label: 'old', sortText: '3', deprecated: true, kind: 3 },
      ],
      (item) => item.label,
    )
    expect(options.map((o) => o.label)).toEqual(['a', 'b', 'old'])
    expect(options[0].detail!.length).toBeLessThanOrEqual(48)
    expect(options[0].boost!).toBeGreaterThan(options[1].boost!)
    expect(options[2].type).toBe('function deprecated')
  })
})

describe('diagnostics', () => {
  const range = (l: number, a: number, b: number) => ({ start: { line: l, character: a }, end: { line: l, character: b } })

  test('a diagnostic becomes a mark with CodeMirror\'s severity name and its source and code', () => {
    const d = doc('const a = b\nlet c')
    expect(markDiagnostics(d, [{ range: range(0, 10, 11), message: "Cannot find name 'b'.", severity: 1, source: 'ts', code: 2304 }, { range: range(1, 0, 3), message: 'w', severity: 2 }, { range: range(1, 4, 5), message: 'h', severity: 4 }])).toEqual([
      { from: 10, to: 11, severity: 'error', message: "Cannot find name 'b'.", source: 'ts (2304)' },
      { from: 12, to: 15, severity: 'warning', message: 'w', source: undefined },
      { from: 16, to: 17, severity: 'hint', message: 'h', source: undefined },
    ])
  })

  test('a diagnostic with no width is widened to the word it is in, or one character', () => {
    const d = doc('foo(bar)\n')
    expect(markDiagnostics(d, [{ range: range(0, 5, 5), message: 'x' }])[0]).toMatchObject({ from: 4, to: 7 })
    expect(markDiagnostics(d, [{ range: range(0, 3, 3), message: 'x' }])[0]).toMatchObject({ from: 0, to: 3 })
    expect(markDiagnostics(d, [{ range: range(0, 8, 8), message: 'at the end' }])[0]).toMatchObject({ from: 7, to: 8 })
    expect(markDiagnostics(doc(''), [{ range: range(0, 0, 0), message: 'empty file' }])[0].to).toBeGreaterThanOrEqual(0)
  })

  test('a diagnostic outside the document is pulled inside it, not thrown away', () => {
    const d = doc('ab')
    const [m] = markDiagnostics(d, [{ range: range(5, 0, 5), message: 'late' }])
    expect(m.from).toBeLessThanOrEqual(d.length)
    expect(m.to).toBeLessThanOrEqual(d.length)
  })
})

import { applyTextEdits, signatureParts, workspaceEditFiles } from '../src/editor/lsp/convert'

describe('edits to files', () => {
  const r = (l: number, a: number, b: number) => ({ start: { line: l, character: a }, end: { line: l, character: b } })

  test('edits are made together, in the text as it was before them', () => {
    expect(applyTextEdits('let foo = foo + 1\n', [{ range: r(0, 4, 7), newText: 'bar' }, { range: r(0, 10, 13), newText: 'bar' }])).toBe('let bar = bar + 1\n')
  })

  test('a CRLF file stays CRLF', () => {
    expect(applyTextEdits('a\r\nfoo\r\n', [{ range: r(1, 0, 3), newText: 'x\ny' }])).toBe('a\r\nx\r\ny\r\n')
  })

  test('a workspace edit is sorted into the files it changes, from either form', () => {
    const files = workspaceEditFiles({
      changes: { 'file:///p/a.ts': [{ range: r(0, 0, 1), newText: 'x' }] },
      documentChanges: [{ textDocument: { uri: 'file:///p/b.ts' }, edits: [{ range: r(0, 0, 1), newText: 'y' }] }, { kind: 'rename' }],
    })
    expect([...files.keys()].sort()).toHaveLength(2)
    expect(workspaceEditFiles(null).size).toBe(0)
  })

  test('a signature is split around the parameter being typed', () => {
    const sig = { label: 'add(a: number, b: number): number', parameters: [{ label: 'a: number' }, { label: 'b: number' }] }
    expect(signatureParts({ signatures: [sig], activeParameter: 1 })).toMatchObject({ before: 'add(a: number, ', active: 'b: number', after: '): number' })
    expect(signatureParts({ signatures: [{ label: 'f(x)', parameters: [{ label: [2, 3] }] }] })).toMatchObject({ before: 'f(', active: 'x', after: ')' })
    expect(signatureParts({ signatures: [{ label: 'f()' }] })).toMatchObject({ before: 'f()', active: '' })
    expect(signatureParts({ signatures: [] })).toBeNull()
  })
})
