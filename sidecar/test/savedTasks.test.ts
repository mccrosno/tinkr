import { describe, expect, test } from 'bun:test'
import type { SessionMessage } from '@anthropic-ai/claude-agent-sdk'
import { savedTask } from '../src/savedTasks'

const msg = (type: 'user' | 'assistant', content: unknown, model?: string) => ({ type, uuid: 'u1', message: { content, model } }) as unknown as SessionMessage

describe("a saved sub-agent", () => {
  test('keeps its prompt, model, words and tool calls with their results', () => {
    const saved = savedTask('a1', [
      msg('user', 'Find the typo.'),
      msg('assistant', [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }], 'claude-haiku-5-5'),
      msg('user', [{ type: 'tool_result', tool_use_id: 't1', content: 'a.md', is_error: true }]),
    ])!
    expect(saved.task).toMatchObject({ id: 'a1', prompt: 'Find the typo.', model: 'claude-haiku-5-5', status: 'completed' })
    expect(saved.steps).toMatchObject([{ kind: 'text', summary: 'Looking.' }, { kind: 'tool', name: 'Bash', input: 'ls', output: 'a.md', status: 'error' }])
  })

  test('an empty transcript is no task', () => {
    expect(savedTask('a1', [])).toBeNull()
  })
})
