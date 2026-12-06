import { describe, expect, test } from 'bun:test'
import { createdTaskId, resultText, TaskList, taskToCreate, todosOf } from '../src/todos'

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

describe('TaskList', () => {
  test('tasks are added with their numbers and changed by TaskUpdate', () => {
    const list = new TaskList()
    list.add('c', '1', { text: 'Read files', doing: 'Reading files' })
    list.add('c', '2', { text: 'Write code', doing: 'Write code' })
    expect(list.update('c', { taskId: '1', status: 'in_progress' })).toEqual([
      { text: 'Read files', doing: 'Reading files', status: 'in_progress' },
      { text: 'Write code', doing: 'Write code', status: 'pending' },
    ])
    expect(list.update('c', { taskId: 2, status: 'completed' })![1]!.status).toBe('completed')
  })

  test('deleted tasks go; unknown ones change nothing; chats are kept apart', () => {
    const list = new TaskList()
    list.add('a', '1', { text: 'x', doing: 'x' })
    expect(list.update('a', { taskId: '9', status: 'completed' })).toBeNull()
    expect(list.update('b', { taskId: '1', status: 'completed' })).toBeNull()
    expect(list.update('a', { taskId: '1', status: 'deleted' })).toEqual([])
  })

  test('a new turn drops what was finished', () => {
    const list = new TaskList()
    list.add('a', '1', { text: 'done one', doing: 'x' })
    list.add('a', '2', { text: 'open one', doing: 'y' })
    list.update('a', { taskId: '1', status: 'completed' })
    list.dropCompleted('a')
    expect(list.items('a').map((t) => t.text)).toEqual(['open one'])
  })
})

describe('reading a TaskCreate', () => {
  test('the subject, its present-tense form, and the number in the result', () => {
    expect(taskToCreate({ subject: ' Run tests ', activeForm: 'Running tests' })).toEqual({ text: 'Run tests', doing: 'Running tests' })
    expect(taskToCreate({ subject: 'Run tests' })).toEqual({ text: 'Run tests', doing: 'Run tests' })
    expect(taskToCreate({})).toBeNull()
    expect(createdTaskId('Task #12 created successfully: Run tests')).toBe('12')
    expect(createdTaskId('nope')).toBeNull()
    expect(resultText([{ type: 'text', text: 'Task #3 created' }])).toBe('Task #3 created')
  })
})
