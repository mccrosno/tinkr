import { describe, expect, test } from 'bun:test'
import { Subagents } from '../src/acp/subagents'

const chunk = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })

describe('ACP sub-agents', () => {
  test('are tasks with their prompt, words and tool calls', () => {
    const s = new Subagents(() => 5)
    expect(s.announce({ sessionId: 'c', title: 'Check docs', state: { state: 'running' } }, 'p').task).toMatchObject({ id: 'c', description: 'Check docs', status: 'running', noStop: true })
    expect(s.take('c', { sessionUpdate: 'session_message', messageId: 'm', senderSessionId: 'p', content: [{ type: 'text', text: 'Do it' }] }).task!.prompt).toBe('Do it')
    s.take('c', chunk('Look'))
    expect(s.take('c', chunk('ing.')).step).toMatchObject({ kind: 'text', summary: 'Looking.' })
    expect(s.take('c', { sessionUpdate: 'tool_call', toolCallId: 't', kind: 'read', title: 'a.md', status: 'pending' }).step).toMatchObject({ id: 'c:t', name: 'read', status: 'running' })
    expect(s.take('c', chunk('Done.')).step!.summary).toBe('Done.')
  })

  test('keep what an update leaves out, and end by their stop reason', () => {
    const s = new Subagents(() => 5)
    s.announce({ sessionId: 'c', title: 'T', capabilities: { cancel: {} }, state: { state: 'running' } }, 'p')
    expect(s.canCancel('c')).toBe(true)
    const done = s.announce({ sessionId: 'c', state: { state: 'idle', stopReason: 'error', error: 'boom' } }, 'p').task!
    expect(done).toMatchObject({ description: 'T', status: 'failed', error: 'boom', noStop: false })
    expect(s.running()).toBe(false)
  })

  test('an unknown session is nobody, and what still runs is stopped at the end', () => {
    const s = new Subagents()
    expect(s.take('x', chunk('hi'))).toEqual({})
    s.announce({ sessionId: 'c' }, 'p')
    expect(s.settle().map((t) => t.status)).toEqual(['stopped'])
  })
})
