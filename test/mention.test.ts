import { describe, expect, test } from 'bun:test'
import { applyMention, mentionAt, suggestFiles } from '../src/chat/mention'

describe('the "@" word being typed', () => {
  test('at the start, or after a space or a new line', () => {
    expect(mentionAt('@ch', 3)).toEqual({ start: 0, end: 3, query: 'ch' })
    expect(mentionAt('look at @', 9)).toEqual({ start: 8, end: 9, query: '' })
    expect(mentionAt('one\n@src/a', 10)).toEqual({ start: 4, end: 10, query: 'src/a' })
  })

  test('not an email address, a finished word, or somewhere else in the text', () => {
    expect(mentionAt('me@example.com', 14)).toBeNull()
    expect(mentionAt('@a.ts and', 9)).toBeNull()
    expect(mentionAt('@a.ts', 0)).toBeNull()
  })

  test('picking replaces the whole word, even from the middle of it', () => {
    const text = 'see @chxx now'
    expect(applyMention(text, mentionAt(text, 7)!, 'src/chat.ts')).toEqual({ text: 'see @src/chat.ts now', caret: 17 })
    expect(applyMention('@re', mentionAt('@re', 3)!, 'README.md')).toEqual({ text: '@README.md ', caret: 11 })
  })

  test('a path with a space is quoted', () => {
    expect(applyMention('@no', mentionAt('@no', 3)!, 'my notes.md').text).toBe('@"my notes.md" ')
  })
})

describe('which files are offered', () => {
  const root = 'C:\\work\\app'
  const files = ['C:\\work\\app\\README.md', 'C:\\work\\app\\src\\chat.ts', 'C:\\work\\app\\src\\stores\\chat.ts']

  test('before anything is typed, the first files listed', () => {
    expect(suggestFiles(files, root, '', 2)).toEqual([
      { name: 'README.md', relative: 'README.md' },
      { name: 'chat.ts', relative: 'src/chat.ts' },
    ])
  })

  test('typed text matches the path, with either slash', () => {
    expect(suggestFiles(files, root, 'stores\\ch').map((f) => f.relative)).toEqual(['src/stores/chat.ts'])
    expect(suggestFiles(files, root, 'zzz')).toEqual([])
  })
})
