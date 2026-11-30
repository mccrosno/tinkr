// Claude's questions to the user: what the app is sent, and what Claude gets back.
// Nothing here starts Claude.

import { describe, expect, test } from 'bun:test'
import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk'
import type { ChatMode, SidecarEvent } from '../../shared/protocol'
import { Agent } from '../src/agent'
import { describeTool, toQuestions } from '../src/tools'

const input = {
  questions: [
    { question: 'Which library?', header: 'Library', options: [{ label: 'A', description: 'the first' }, { label: 'B', description: '', preview: 'x()' }], multiSelect: false },
  ],
}

function turn(mode?: ChatMode) {
  const events: SidecarEvent[] = []
  const agent = new Agent(() => '/claude', (e) => events.push(e))
  const options = agent.turnOptions('t1', '/claude', undefined, undefined, () => 's1', mode)
  const abort = new AbortController()
  const ask = (i: Record<string, unknown>) =>
    (options.canUseTool as CanUseTool)('AskUserQuestion', i, { signal: abort.signal, toolUseID: 'u' } as never)
  const request = () => events.find((e) => e.type === 'permissionRequest')!
  return { events, agent, ask, request, abort }
}

describe("Claude's questions", () => {
  test('only usable questions are passed on', () => {
    expect(toQuestions(input)).toEqual(input.questions)
    expect(toQuestions({ questions: [{ question: 'No options?' }, { options: [{ label: 'A' }] }, null] })).toEqual([])
    expect(toQuestions(undefined)).toEqual([])
    expect(describeTool('AskUserQuestion', input)).toBe('Which library?')
  })

  test.each(['default', 'plan', 'auto'] as const)('in %s mode the answers go back with the questions', async (mode) => {
    const { agent, ask, request } = turn(mode)
    const result = ask(input)
    expect(request()).toMatchObject({ toolName: 'AskUserQuestion', questions: input.questions })
    agent.respond(request().requestId, 'allow', { 'Which library?': 'B' })
    expect(await result).toEqual({ behavior: 'allow', updatedInput: { ...input, answers: { 'Which library?': 'B' } } })
  })

  test('skipping tells Claude there is no answer', async () => {
    const { agent, ask, request } = turn()
    const result = ask(input)
    agent.respond(request().requestId, 'deny')
    expect(await result).toMatchObject({ behavior: 'deny', message: expect.stringContaining('skipped') })
  })

  test('stopping the turn cancels the card', async () => {
    const { ask, abort, events } = turn()
    const result = ask(input)
    abort.abort()
    expect(await result).toMatchObject({ behavior: 'deny', interrupt: true })
    expect(events.at(-1)?.type).toBe('permissionCancelled')
  })

  test("questions that can't be shown are refused rather than left waiting", async () => {
    const { ask, events } = turn()
    expect(await ask({ questions: [] })).toMatchObject({ behavior: 'deny' })
    expect(events).toEqual([])
  })
})
