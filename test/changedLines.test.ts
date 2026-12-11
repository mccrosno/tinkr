// Which lines of a file a tool call changed, for agent.onDidRunTool's `edits`.

import { describe, expect, test } from 'bun:test'
import { changedLines } from '../src/stores/review'

describe('changedLines', () => {
  test('a replaced line', () => {
    expect(changedLines('a\nb\nc', 'a\nB\nc')).toEqual([{ startLine: 2, endLine: 2 }])
  })
  test('added lines', () => {
    expect(changedLines('a\nc', 'a\nb1\nb2\nc')).toEqual([{ startLine: 2, endLine: 3 }])
  })
  test('removed lines point at where they were', () => {
    expect(changedLines('a\nb\nc', 'a\nc')).toEqual([{ startLine: 2, endLine: 2 }])
  })
  test('two separate changes', () => {
    const r = changedLines('1\n2\n3\n4\n5\n6\n7\n8', '1\nX\n3\n4\n5\n6\n7\nY')
    expect(r).toEqual([{ startLine: 2, endLine: 2 }, { startLine: 8, endLine: 8 }])
  })
  test('nothing changed, or a new file', () => {
    expect(changedLines('a', 'a')).toEqual([])
    expect(changedLines(null, 'a\nb')[0]).toEqual({ startLine: 1, endLine: 2 })
  })
})
