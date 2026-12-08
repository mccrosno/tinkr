import { describe, expect, test } from 'bun:test'
import { carryOnPrompt } from '../src/chat/tasks'

describe('carrying on from a task', () => {
  const task = { id: 'a', kind: 'local_agent', description: 'd', prompt: 'Find it.', status: 'completed', background: false, startedAt: 0 } as const
  const steps = [
    { id: '1', kind: 'tool', name: 'Grep', summary: 'foo' },
    { id: '2', kind: 'text', summary: 'Found it.' },
  ] as const

  test('a finished one hands over its reply and waits', () => {
    const prompt = carryOnPrompt(task, [...steps], false)
    expect(prompt).toContain('Found it.')
    expect(prompt).toContain('Wait for what I want next.')
    expect(prompt).not.toContain('Grep')
  })

  test('one left running is not to be done twice', () => {
    expect(carryOnPrompt({ ...task, status: 'running' }, [...steps], true)).toContain("don't do it yourself")
  })

  test('an unfinished one hands over what was done', () => {
    expect(carryOnPrompt({ ...task, status: 'stopped' }, [...steps], false)).toContain('- Grep: foo')
  })
})
