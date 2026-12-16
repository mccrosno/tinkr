import { describe, expect, test } from 'bun:test'
import { describeMixed, detectEndings, diskEndings, encode, endingsChanged, normalizeEol, restoreEndings, withEol } from '../src/editor/lineEndings'

describe('detecting line endings', () => {
  test('a file with one kind of ending is not mixed', () => {
    expect(detectEndings('a\r\nb\r\n')).toEqual({ eol: 'crlf', mixed: null })
    expect(detectEndings('a\nb\n')).toEqual({ eol: 'lf', mixed: null })
    expect(detectEndings('a\rb\r')).toEqual({ eol: 'cr', mixed: null })
  })

  test('no line break at all counts as LF, and so does an empty file', () => {
    expect(detectEndings('single line')).toEqual({ eol: 'lf', mixed: null })
    expect(detectEndings('')).toEqual({ eol: 'lf', mixed: null })
  })

  test('mixed files report their counts and the most common ending', () => {
    expect(detectEndings('a\r\nb\r\nc\nd')).toEqual({ eol: 'crlf', mixed: { lf: 1, crlf: 2, cr: 0 } })
    // A CRLF is one break, not a CR plus an LF.
    expect(detectEndings('a\r\nb\r\n').mixed).toBeNull()
  })

  test('a tie goes to LF', () => {
    expect(detectEndings('a\r\nb\nc').eol).toBe('lf')
  })

  test('describing a mixed file', () => {
    expect(describeMixed({ lf: 3, crlf: 212, cr: 0 })).toBe('CRLF (212 lines) and LF (3 lines)')
    expect(describeMixed({ lf: 1, crlf: 1, cr: 1 })).toBe('LF (1 line), CRLF (1 line) and CR (1 line)')
  })
})

describe('converting', () => {
  test('normalizing makes every break an LF', () => {
    expect(normalizeEol('a\r\nb\nc\rd')).toBe('a\nb\nc\nd')
    expect(normalizeEol('plain')).toBe('plain')
  })

  test('writing text out in an ending', () => {
    expect(withEol('a\nb\n', 'crlf')).toBe('a\r\nb\r\n')
    expect(withEol('a\nb\n', 'cr')).toBe('a\rb\r')
    expect(withEol('a\nb\n', 'lf')).toBe('a\nb\n')
  })

  test('a CRLF file survives normalize then write unchanged, with or without a final newline', () => {
    for (const raw of ['a\r\nb\r\n', 'a\r\nb', '\r\n', '', 'x']) {
      expect(withEol(normalizeEol(raw), detectEndings(raw).eol)).toBe(raw)
    }
  })
})

describe('saving a mixed file', () => {
  const raw = 'one\r\ntwo\nthree\r\nfour\nfive'

  test('with no edit, every line keeps its own break', () => {
    expect(restoreEndings(normalizeEol(raw), raw, 'crlf')).toBe(raw)
  })

  test('lines above and below an edit keep theirs; the edited line gets the fallback', () => {
    // "three" is edited: lines 1-2 and 4-5 keep what they had.
    const edited = restoreEndings('one\ntwo\nTHREE\nfour\nfive', raw, 'crlf')
    expect(edited).toBe('one\r\ntwo\nTHREE\r\nfour\nfive')
  })

  test('a new line in the middle gets the fallback, the neighbours are untouched', () => {
    expect(restoreEndings('one\ntwo\nnew\nthree\nfour\nfive', raw, 'lf')).toBe('one\r\ntwo\nnew\nthree\r\nfour\nfive')
  })

  test('adding lines after a last line that had no break', () => {
    expect(restoreEndings('one\ntwo\nthree\nfour\nfive\nsix', raw, 'crlf')).toBe('one\r\ntwo\nthree\r\nfour\nfive\r\nsix')
  })

  test('deleting everything leaves no breaks', () => {
    expect(restoreEndings('', raw, 'crlf')).toBe('')
  })
})

describe('encode', () => {
  test('a CRLF file is written back as CRLF', () => {
    const disk = diskEndings('a\r\nb\r\n')
    expect(encode('a\nB\n', { eol: disk.eol, mixed: disk.mixed }, disk)).toBe('a\r\nB\r\n')
  })

  test('picking an ending converts the whole file, even a mixed one', () => {
    const disk = diskEndings('a\r\nb\nc')
    expect(encode('a\nb\nc', { eol: 'lf', mixed: null }, disk)).toBe('a\nb\nc')
    expect(encode('a\nb\nc', { eol: 'crlf', mixed: null }, disk)).toBe('a\r\nb\r\nc')
  })

  test('a mixed file left mixed keeps its lines as they were', () => {
    const disk = diskEndings('a\r\nb\nc')
    expect(encode('a\nb\nc', { eol: disk.eol, mixed: disk.mixed }, disk)).toBe('a\r\nb\nc')
  })

  test('only a mixed file keeps its raw text', () => {
    expect(diskEndings('a\r\nb\r\n').raw).toBeNull()
    expect(diskEndings('a\r\nb\n').raw).toBe('a\r\nb\n')
  })

  test('choosing different endings, or resolving a mix, counts as a change to save', () => {
    const disk = diskEndings('a\r\nb\r\n')
    expect(endingsChanged({ eol: 'crlf', mixed: null }, disk)).toBe(false)
    expect(endingsChanged({ eol: 'lf', mixed: null }, disk)).toBe(true)
    const mixed = diskEndings('a\r\nb\nc\r\n')
    expect(endingsChanged({ eol: mixed.eol, mixed: mixed.mixed }, mixed)).toBe(false)
    expect(endingsChanged({ eol: mixed.eol, mixed: null }, mixed)).toBe(true)
  })
})
