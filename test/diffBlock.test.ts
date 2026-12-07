import { describe, expect, test } from 'bun:test'
import { parseDiff } from '../src/chat/blocks/diff'

const marked = (parts?: { text: string; changed: boolean }[]) => parts?.filter((p) => p.changed).map((p) => p.text)

describe('reading a diff block', () => {
  test('names each file, numbers its lines and counts the changes', () => {
    const [file] = parseDiff('diff --git a/x.js b/x.js\nindex 1a2..3b4 100644\n--- a/x.js\n+++ b/x.js\n@@ -3,2 +3,3 @@ function f() {\n a\n-b\n+c\n+d')
    expect(file).toMatchObject({ name: 'x.js', added: 2, removed: 1 })
    expect(file!.rows.map((r) => [r.type, r.oldNo, r.newNo])).toEqual([
      ['hunk', undefined, undefined],
      ['same', 3, 3],
      ['del', 4, undefined],
      ['add', undefined, 4],
      ['add', undefined, 5],
    ])
  })

  test('each line knows where to open; a removed one opens where it was', () => {
    const [file] = parseDiff('--- a/x\n+++ b/x\n@@ -3,3 +3,2 @@\n a\n-b\n c')
    expect(file!.rows.slice(1).map((r) => r.line)).toEqual([3, 4, 4])
    expect(parseDiff('- a')[0]!.rows[0]!.line).toBeUndefined()
  })

  test('a plain diff of two files, without "diff --git" lines', () => {
    const files = parseDiff('--- a/one\n+++ b/one\n@@ -1 +1 @@\n-a\n+b\n--- a/two\n+++ b/two\n@@ -1 +1 @@\n-c\n+d')
    expect(files.map((f) => [f.name, f.added, f.removed])).toEqual([
      ['one', 1, 1],
      ['two', 1, 1],
    ])
  })

  test('a removed SQL comment is a changed line, not a file header', () => {
    const [file] = parseDiff('@@ -1,2 +1,2 @@\n--- old comment\n+++ new\n x')
    expect(file!.rows.map((r) => r.type)).toEqual(['hunk', 'del', 'add', 'same'])
  })

  test('bare + and - lines have no file or numbers', () => {
    const [file] = parseDiff('- a\n+ b')
    expect(file).toMatchObject({ name: '', added: 1, removed: 1 })
    expect(file!.rows[0]!.oldNo).toBeUndefined()
  })

  test('a deleted file keeps its old name', () => {
    expect(parseDiff('--- a/gone\n+++ /dev/null\n@@ -1 +0,0 @@\n-a')[0]!.name).toBe('gone')
  })

  test('only the words that differ are marked, and rewritten lines not at all', () => {
    const [, ...rows] = parseDiff('@@ -1,2 +1,2 @@\n-const size = model\n-return x\n+const size = window\n+throw new Error()')[0]!.rows
    expect(marked(rows[0]!.parts)).toEqual(['model'])
    expect(marked(rows[2]!.parts)).toEqual(['window'])
    expect(rows[1]!.parts).toBeUndefined()
  })
})
