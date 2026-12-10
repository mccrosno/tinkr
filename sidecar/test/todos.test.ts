import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createdTaskId, resultText, savedTasks, TaskList, taskToCreate, todosOf } from '../src/todos'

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
    expect(list.update('c', { taskId: 2, status: 'completed' })![0]!.status).toBe('completed')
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

describe('saved tasks', () => {
  const task = (id: string, status: string) => JSON.stringify({ id, subject: `task ${id}`, status })

  test("Claude Code's files are read from the first chat that has any", () => {
    const root = mkdtempSync(join(tmpdir(), 'tinkr-tasks-'))
    mkdirSync(join(root, 'new'))
    mkdirSync(join(root, 'old'))
    writeFileSync(join(root, 'old', '1.json'), task('1', 'in_progress'))
    writeFileSync(join(root, 'old', '2.json'), '{ half written')
    writeFileSync(join(root, 'old', '.lock'), '')
    expect(savedTasks(['new', 'old'], root)).toEqual([['1', { text: 'task 1', doing: 'task 1', status: 'in_progress' }]])
    expect(savedTasks(['gone', null, '..'], root)).toBeNull()
    rmSync(root, { recursive: true })
  })

  test('they replace the list, in order of progress, without what earlier turns finished', () => {
    const list = new TaskList()
    const saved = (status: 'pending' | 'completed' | 'in_progress', id: string): [string, { text: string; doing: string; status: typeof status }] => [id, { text: id, doing: id, status }]
    list.sync('c', [saved('completed', '1')])
    list.dropCompleted('c')
    const items = list.sync('c', [saved('completed', '1'), saved('pending', '10'), saved('pending', '2'), saved('in_progress', '11'), saved('completed', '3')])
    expect(items.map((t) => t.text)).toEqual(['3', '11', '2', '10'])
  })
})
