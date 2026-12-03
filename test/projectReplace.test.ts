import { describe, expect, test } from 'bun:test'
import { replaceInFiles, replaceInText, withCaseOf, type ReplaceRequest } from '../src/app/projectReplace'
import { matcher } from '../src/app/searchPattern'

const text = (input: string, query: string, template: string, options: { regex?: boolean; preserveCase?: boolean; matchCase?: boolean; wholeWord?: boolean } = {}) =>
  replaceInText(input, matcher(query, options), template, options)!.text

describe('replacing in a file’s text', () => {
  test('plain text is taken as written, "$1" and "." included', () => {
    expect(text('a.b axb A.B', 'a.b', '$1\\n')).toBe('$1\\n axb $1\\n')
  })

  test('a regular expression can use its groups, "$&", "$$", "\\n" and "\\t"', () => {
    const options = { regex: true }
    expect(text('key: value', '(\\w+): (\\w+)', '$2 = $1', options)).toBe('value = key')
    expect(text('ab', 'ab', '[$&] $$ $9', options)).toBe('[ab] $ $9')
    expect(text('a,b', ',', '\\n\\t\\\\', options)).toBe('a\n\t\\b')
    expect(text('x1', '(?<n>\\d)', '<$<n>>', options)).toBe('x<1>')
    expect(text('ab', '(a)', '$12', options)).toBe('a2b')
  })

  test('line endings and a byte order mark stay as they were, and "$" is each line’s end', () => {
    expect(text('﻿one\r\ntwo\nthree\r\n', '$', ';', { regex: true })).toBe('﻿one;\r\ntwo;\nthree;\r\n')
    expect(text('﻿one\r\n', '^one', '1', { regex: true })).toBe('﻿1\r\n')
  })

  test('whole word and case', () => {
    expect(text('cat concat Cat', 'cat', 'dog', { wholeWord: true })).toBe('dog concat dog')
    expect(text('cat concat Cat', 'cat', 'dog', { matchCase: true })).toBe('dog condog Cat')
    expect(text('cat Cat CAT', 'cat', 'big dog', { preserveCase: true })).toBe('big dog Big dog BIG DOG')
    expect(withCaseOf('123', 'Abc')).toBe('Abc')
  })

  test('one occurrence, only if its line still reads the same', () => {
    const only = { line: 2, index: 1, text: 'x x' }
    expect(replaceInText('x\r\nx x\r\n', matcher('x'), 'y', {}, only)).toEqual({ text: 'x\r\nx y\r\n', count: 1 })
    expect(replaceInText('x\r\nx  x\r\n', matcher('x'), 'y', {}, only)).toBeNull()
    expect(replaceInText('x\n', matcher('x'), 'y', {}, only)).toBeNull()
  })
})

describe('replacing in files', () => {
  const bytes = (s: string) => new TextEncoder().encode(s)
  function run(files: Record<string, Uint8Array>, extra: Partial<ReplaceRequest> = {}) {
    const writes: Record<string, string> = {}
    const report = replaceInFiles({
      fs: {
        readBytes: async (p) => files[p] ?? Promise.reject(new Error('gone')),
        writeText: async (p, t) => void (writes[p] = t),
      },
      paths: Object.keys(files),
      pattern: matcher('old'),
      template: 'new',
      unsaved: () => false,
      ...extra,
    })
    return report.then((r) => ({ ...r, writes }))
  }

  test('writes the files that change, and keeps a byte order mark', async () => {
    const done = await run({ a: bytes('﻿old old'), b: bytes('nothing here') })
    expect(done.writes).toEqual({ a: '﻿new new' })
    expect(done.count).toBe(2)
    expect(done.changed.map((f) => f.path)).toEqual(['a'])
  })

  test('leaves alone what it would damage or lose', async () => {
    const done = await run(
      { dirty: bytes('old'), latin1: new Uint8Array([0x6f, 0x6c, 0x64, 0xe9]), binary: bytes('old\0') },
      { unsaved: (p) => p === 'dirty', paths: ['dirty', 'latin1', 'binary', 'missing'] },
    )
    expect(done.writes).toEqual({})
    expect(done.skipped.map((s) => s.why)).toEqual(['it has unsaved changes', "it isn't UTF-8 text", 'it looks like a binary file', 'gone'])
  })

  test('a dry run counts and writes nothing', async () => {
    const done = await run({ a: bytes('old old') }, { dryRun: true })
    expect([done.count, done.writes]).toEqual([2, {}])
  })
})
