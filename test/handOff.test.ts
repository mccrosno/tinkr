import { describe, expect, test } from 'bun:test'
import { handOffMessage, handOffRequest, reachedSize, stillWorking, HANDOFF_LIMITS } from '../src/chat/handOff'

const task = (over: Record<string, unknown>) => ({ id: 'a', kind: 'local_agent', description: 'x', status: 'running', background: true, startedAt: 1, ...over }) as never

describe('what a handoff is built from', () => {
  test('sub-agents and workflows must end first; background commands need not', () => {
    const tasks = [task({ id: '1' }), task({ id: '2', status: 'completed' }), task({ id: '3', kind: 'local_bash' }), task({ id: '4', kind: 'local_workflow' })]
    expect(stillWorking(tasks).map((t) => t.id)).toEqual(['1', '4'])
  })

  test('the request says who is asking, and carries the user’s note', () => {
    expect(handOffRequest()).toStartWith('Hand this chat off')
    expect(handOffRequest()).not.toContain('sub-agent one message')
    expect(handOffRequest('', false, true)).toContain('sub-agent one message')
    expect(handOffRequest(' keep the dev server ')).toEndWith('Also: keep the dev server')
    expect(handOffRequest('', true)).toStartWith('This chat has passed the size')
  })

  test('the new chat’s first message names the old one and cuts a long brief', () => {
    const text = handOffMessage({ title: 'Watcher', sessionId: 's1' }, `goal ${'x'.repeat(HANDOFF_LIMITS.brief + 500)}`)
    expect(text).toContain('“Watcher” (chat id s1')
    expect(text.length).toBeLessThan(HANDOFF_LIMITS.brief + 600)
  })

  test('the size only counts when one is set and known', () => {
    expect(reachedSize(200_000, 'off')).toBe(false)
    expect(reachedSize(undefined, '100000')).toBe(false)
    expect(reachedSize(99_999, '100000')).toBe(false)
    expect(reachedSize(100_000, '100000')).toBe(true)
  })
})
