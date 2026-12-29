import { describe, expect, test } from 'bun:test'
import { handOffMessage, handOffRequest, reachedSize, stillWorking, parseBrief, visibleHistory, HANDOFF_LIMITS } from '../src/chat/handOff'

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

  test('a reply is a brief only when it says whether to carry on', () => {
    expect(parseBrief('CARRY ON: no\nGoal: x')).toEqual({ carryOn: false, brief: 'Goal: x' })
    expect(parseBrief('Sure.\n**CARRY ON: yes**\nGoal: y')).toEqual({ carryOn: true, brief: 'Goal: y' })
    expect(parseBrief('I can’t do that.')).toBeNull()
    expect(parseBrief('CARRY ON: yes')).toBeNull()
  })

  test('read back, a chat shows neither the request nor the brief', () => {
    const user = (text: string) => ({ kind: 'user', text })
    const reply = (text: string) => ({ kind: 'assistant', text })
    const old = [user('build it'), reply('done'), user(handOffRequest('', true)), reply('CARRY ON: no')]
    expect(visibleHistory(old)).toEqual([user('build it'), reply('done')])
    const carried = handOffMessage({ title: 'T', sessionId: 's1' }, 'Goal: x', 'and now?')
    expect(visibleHistory([user(carried), reply('this')])).toEqual([user('and now?'), reply('this')])
    expect(visibleHistory([user(handOffMessage({ title: 'T', sessionId: 's1' }, 'Goal: x')), reply('going on')])).toEqual([reply('going on')])
  })

  test('the size only counts when one is set and known', () => {
    expect(reachedSize(200_000, 0)).toBe(false)
    expect(reachedSize(undefined, 100_000)).toBe(false)
    expect(reachedSize(99_999, 5)).toBe(false)
    expect(reachedSize(100_000, 5)).toBe(true)
    expect(reachedSize(299_999, 300_000)).toBe(false)
  })
})
