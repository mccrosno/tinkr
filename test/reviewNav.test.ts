import { describe, expect, test } from 'bun:test'
import { Text } from '@codemirror/state'
import { Chunk } from '@codemirror/merge'
import { acceptedBaseline, changeLabel, currentChunk, rejectedText } from '../src/editor/reviewNav'

const doc = (s: string) => Text.of(s.split('\n'))

describe('which change the cursor is at', () => {
  const chunks = [{ fromB: 10, toB: 20 }, { fromB: 40, toB: 50 }, { fromB: 80, toB: 90 }]

  test('the last change that starts at or before the cursor', () => {
    expect(currentChunk(chunks, 10)).toBe(0)
    expect(currentChunk(chunks, 45)).toBe(1)
    expect(currentChunk(chunks, 200)).toBe(2)
  })

  test('above every change it is the first; with none it is -1', () => {
    expect(currentChunk(chunks, 0)).toBe(0)
    expect(currentChunk([], 5)).toBe(-1)
  })

  test('the label counts from one and is empty with nothing to count', () => {
    expect(changeLabel(1, 3)).toBe('Change 2 of 3')
    expect(changeLabel(-1, 0)).toBe('')
    expect(changeLabel(0, 0)).toBe('')
  })
})

/** Apply every change one after another, as the user clicking each in turn would. */
function applyAll(before: string, now: string, step: 'accept' | 'reject') {
  let a = doc(before)
  let b = doc(now)
  for (let guard = 0; guard < 50; guard++) {
    const chunks = Chunk.build(a, b)
    if (!chunks.length) break
    const c = chunks[0]!
    if (step === 'accept') a = doc(acceptedBaseline(a, b, c))
    else b = doc(rejectedText(a, b, c))
  }
  return { a: a.toString(), b: b.toString() }
}

const cases: Record<string, [string, string]> = {
  'a changed line in the middle': ['one\ntwo\nthree\n', 'one\nTWO\nthree\n'],
  'lines added': ['one\nthree\n', 'one\ntwo\nthree\n'],
  'lines removed': ['one\ntwo\nthree\n', 'one\nthree\n'],
  'a change on the last line with no final newline': ['one\ntwo', 'one\nTWO'],
  'a line added at the end with no final newline': ['one\ntwo', 'one\ntwo\nthree'],
  'a line removed at the end with no final newline': ['one\ntwo\nthree', 'one\ntwo'],
  'a line added at the very start': ['two\nthree\n', 'one\ntwo\nthree\n'],
  'several separate changes': ['a\nb\nc\nd\ne\nf\ng\n', 'A\nb\nc\nD\ne\nf\nG\n'],
  'a new file (nothing before)': ['', 'one\ntwo\n'],
  'everything removed': ['one\ntwo\n', ''],
}

describe('accepting or rejecting changes one by one', () => {
  for (const [name, [before, now]] of Object.entries(cases)) {
    test(`accepting every change makes the baseline the file: ${name}`, () => {
      const { a, b } = applyAll(before, now, 'accept')
      expect(a).toBe(now)
      expect(b).toBe(now)
    })
    test(`rejecting every change gives the file back as it was: ${name}`, () => {
      const { a, b } = applyAll(before, now, 'reject')
      expect(b).toBe(before)
      expect(a).toBe(before)
    })
  }

  test('accepting one change leaves the others to review', () => {
    const a = doc('a\nb\nc\nd\n')
    const b = doc('A\nb\nc\nD\n')
    const [first] = Chunk.build(a, b)
    const next = doc(acceptedBaseline(a, b, first!))
    expect(next.toString()).toBe('A\nb\nc\nd\n')
    expect(Chunk.build(next, b)).toHaveLength(1)
  })

  test('rejecting one change leaves the others in the file', () => {
    const a = doc('a\nb\nc\nd\n')
    const b = doc('A\nb\nc\nD\n')
    const [first] = Chunk.build(a, b)
    expect(rejectedText(a, b, first!)).toBe('a\nb\nc\nD\n')
  })
})
