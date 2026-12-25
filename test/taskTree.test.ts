import { describe, expect, test } from 'bun:test'
import { filterRows, resultOf, stateLabel, taskBlock, taskRows } from '../src/chat/taskTree'
import type { TaskInfo } from '../src/agent/types'

let clock = 0
const task = (id: string, more: Partial<TaskInfo> = {}): TaskInfo => ({ id, kind: 'local_agent', description: id, status: 'running', background: false, startedAt: ++clock, ...more })
const done = { status: 'completed' as const }
const command = { kind: 'local_bash', background: true }

describe('task rows', () => {
  test('children sit under their parent, with the lines the chat list draws', () => {
    const rows = taskRows([task('a'), task('b', { parentTaskId: 'a' }), task('c', { parentTaskId: 'b' }), task('d', { parentTaskId: 'a' })], new Set())
    expect(rows.map((r) => [r.task.id, r.depth, r.last, r.rails])).toEqual([
      ['a', 0, true, []],
      ['b', 1, false, []],
      ['c', 2, true, [true]],
      ['d', 1, true, []],
    ])
  })

  test('an unknown parent or a loop still shows every task', () => {
    expect(taskRows([task('a', { parentTaskId: 'gone' })], new Set())).toHaveLength(1)
    expect(taskRows([task('x', { parentTaskId: 'y' }), task('y', { parentTaskId: 'x' })], new Set())).toHaveLength(2)
  })

  test('a question deep under a folded parent surfaces on it', () => {
    const [row] = taskRows([task('a'), task('b', { parentTaskId: 'a' })], new Set(['a']), new Set(['b']))
    expect(row).toMatchObject({ needsYou: true, state: 'waiting', hidden: [{ id: 'b', state: 'waiting' }] })
  })

  test('replied with a command still running is not "done"', () => {
    const [row] = taskRows([task('a', done), task('b', { ...command, parentTaskId: 'a' })], new Set())
    expect(row).toMatchObject({ state: 'waiting', doing: 'Replied, still waiting on 1 command' })
  })

  test('a finished row says what was found and that a child failed', () => {
    const [row] = taskRows([task('a', done), task('b', { status: 'failed', parentTaskId: 'a' })], new Set(), new Set(), () => '## **48 files** match\nmore')
    expect(row.doing).toBe('48 files match · 1 agent under it failed')
  })

  test('the same name twice gets numbers', () => {
    const rows = taskRows([task('a', { description: 'Review' }), task('b', { description: 'Review' })], new Set())
    expect(rows.map((r) => r.title).sort()).toEqual(['Review (1)', 'Review (2)'])
  })

  test('the result is what was handed back, else the last words', () => {
    expect(resultOf([{ id: '1', kind: 'text', summary: 'last words' }])).toBe('last words')
    expect(resultOf([{ id: '1', kind: 'tool', name: 'SubagentHandback', summary: '', input: '{"message":"the report"}' }])).toBe('the report')
  })
})

describe('the chat block', () => {
  test('nothing for a command Claude is waiting on', () => {
    expect(taskBlock([task('c', { kind: 'local_bash', background: false })])).toBeNull()
  })

  test('questions and failures come first, the rest is counted', () => {
    const list = ['a', 'b', 'c', 'd', 'e'].map((id) => task(id))
    const block = taskBlock([...list, task('f', { status: 'failed' }), task('g', done)], new Set(['e']))!
    expect(block.agents.slice(0, 2).map((r) => r.task.id)).toEqual(['e', 'f'])
    expect(block.agents).toHaveLength(4)
    expect(block.more).toBe('+3 more: 2 running, 1 done')
    expect(block.done).toBeNull()
  })

  test('finished agents fold while a command runs', () => {
    const block = taskBlock([task('a', done), task('c', command)])!
    expect(block.agents).toEqual([])
    expect(block.commands).toHaveLength(1)
    expect(block.done?.label).toBe('1 sub-agent finished')
  })

  test('everything over is one line', () => {
    const block = taskBlock([task('a', done), task('b', { status: 'failed' }), task('c', { ...command, status: 'stopped' })])!
    expect(block.done?.label).toBe('2 sub-agents and 1 command finished · 1 failed · 1 stopped')
  })
})

describe('filtering the list', () => {
  const tasks = () => [
    task('a', done),
    task('b', { parentTaskId: 'a', ...done }),
    task('c', { parentTaskId: 'b', status: 'failed' }),
    task('d', { parentTaskId: 'a', ...done }),
    task('e', done),
  ]
  const ids = (filter: Parameters<typeof filterRows>[1], asking = new Set<string>()) =>
    filterRows(taskRows(tasks(), new Set(), asking), filter).map((r) => r.task.id)

  test('a match keeps the rows it sits under, and no others', () => {
    expect(ids('failed')).toEqual(['a', 'b', 'c'])
    expect(ids('running')).toEqual([])
    expect(ids('all')).toEqual(['e', 'a', 'b', 'c', 'd'])
  })

  test('needs you is a question, not any waiting row', () => {
    const rows = taskRows([task('r', done), task('k', { parentTaskId: 'r' })], new Set())
    expect(rows[0]!.state).toBe('waiting')
    expect(filterRows(rows, 'needsYou')).toEqual([])
    expect(stateLabel('waiting')).toBe('Waiting')
    expect(stateLabel('waiting', true)).toBe('Needs you')
  })
})
