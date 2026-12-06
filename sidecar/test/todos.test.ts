import { describe, expect, test } from 'bun:test'
import { todosOf } from '../src/todos'

describe('todosOf', () => {
  test('reads TodoWrite input', () => {
    expect(todosOf({ todos: [{ content: 'Read files', activeForm: 'Reading files', status: 'in_progress' }, { content: 'Write', status: 'pending' }] })).toEqual([
      { text: 'Read files', doing: 'Reading files', status: 'in_progress' },
      { text: 'Write', doing: 'Write', status: 'pending' },
    ])
  })

  test('skips bad items, defaults odd statuses, refuses non-lists', () => {
    expect(todosOf({ todos: [null, { content: '' }, { content: 'a', status: 'weird' }] })).toEqual([{ text: 'a', doing: 'a', status: 'pending' }])
    expect(todosOf({})).toBeNull()
    expect(todosOf(null)).toBeNull()
  })
})
