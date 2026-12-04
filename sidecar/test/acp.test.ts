import { describe, expect, test } from 'bun:test'
import type { SidecarEvent } from '../../shared/protocol'
import { ACP_AGENTS, type Env } from '../src/acp/agents'
import type { Transport } from '../src/acp/connection'
import { modeValue, startAcpTurn } from '../src/acp/turn'

/** A pretend agent: `answer` gets each message Tinkr sends and can send some back. */
function fakeAgent(answer: (m: any, send: (message: object) => void) => void) {
  const sent: any[] = []
  const queue: string[] = []
  let wake = () => {}
  let dead = false
  const send = (message: object) => {
    queue.push(JSON.stringify(message) + '\n')
    wake()
  }
  const transport: Transport = {
    write(line) {
      const m = JSON.parse(line)
      sent.push(m)
      queueMicrotask(() => answer(m, send))
    },
    output: (async function* () {
      while (!dead) {
        if (queue.length) yield queue.shift()!
        else await new Promise<void>((resolve) => (wake = resolve))
      }
    })(),
    kill() {
      dead = true
      wake()
    },
  }
  return { transport, sent }
}

const update = (u: object) => ({ method: 'session/update', params: { sessionId: 's1', update: u } })
const options = [
  { value: 'allow_always', optionId: 'always', kind: 'allow_always' },
  { value: 'allow_once', optionId: 'once', kind: 'allow_once' },
  { value: 'reject_once', optionId: 'no', kind: 'reject_once' },
]

/** An agent that asks permission once during the prompt. */
function asksPermission() {
  let promptId = 0
  return fakeAgent((m, send) => {
    if (m.method === 'initialize') send({ id: m.id, result: {} })
    else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's1' } })
    else if (m.method === 'session/prompt') {
      promptId = m.id
      send(update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello' } }))
      send(update({ sessionUpdate: 'tool_call', toolCallId: 'c1', kind: 'edit', title: 'Write a.txt' }))
      send({ id: 99, method: 'session/request_permission', params: { sessionId: 's1', toolCall: { title: 'Write a.txt', kind: 'edit' }, options } })
    } else if (m.id === 99) {
      send(update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed' }))
      send({ id: promptId, result: { stopReason: 'end_turn' } })
    }
  })
}

const input = { turnId: 't1', sessionId: null, text: 'hi', cwd: '/p', instructions: 'You are in Tinkr.' }

describe('an ACP turn', () => {
  for (const [decision, optionId] of [['allowForChat', 'once'], ['deny', 'no']] as const) {
    test(`reports events and answers "${decision}" with a one-off option`, async () => {
      const { transport, sent } = asksPermission()
      const events: SidecarEvent[] = []
      const turn = startAcpTurn(input, transport, (e) => {
        events.push(e)
        if (e.type === 'permissionRequest') turn.respond(e.requestId, decision)
      })
      await turn.done
      expect(events.map((e) => e.type)).toEqual(['turnStarted', 'textDelta', 'toolUse', 'permissionRequest', 'toolResult', 'turnFinished'])
      expect(events.at(-1)).toMatchObject({ outcome: 'success', sessionId: 's1' })
      expect(sent.find((m) => m.id === 99).result.outcome).toEqual({ outcome: 'selected', optionId })
      expect(sent.find((m) => m.method === 'session/prompt').params.prompt[0].text).toBe('You are in Tinkr.\n\nhi')
    })
  }

  test('stopping cancels the waiting question and the prompt', async () => {
    const { transport, sent } = asksPermission()
    const events: SidecarEvent[] = []
    const turn = startAcpTurn(input, transport, (e) => {
      events.push(e)
      if (e.type === 'permissionRequest') turn.abort()
    })
    await turn.done
    expect(events.at(-1)).toMatchObject({ type: 'turnFinished', outcome: 'aborted' })
    expect(sent.some((m) => m.method === 'session/cancel')).toBe(true)
  })

  test('an agent error ends the turn with its message', async () => {
    const { transport } = fakeAgent((m, send) => send({ id: m.id, error: { code: -32000, message: 'Authentication required' } }))
    const events: SidecarEvent[] = []
    await startAcpTurn(input, transport, (e) => events.push(e)).done
    expect(events).toMatchObject([{ type: 'turnFinished', outcome: 'error', message: 'Authentication required' }])
  })
})

describe('modes and installation', () => {
  const codex = [{ id: 'mode', category: 'mode', options: [{ value: 'read-only' }, { value: 'agent' }, { value: 'agent-full-access' }] }]

  test("picks the agent's closest mode, never full access", () => {
    expect(modeValue(codex, 'default')).toEqual({ id: 'mode', value: 'read-only' })
    expect(modeValue(codex, 'plan')).toEqual({ id: 'mode', value: 'read-only' })
    expect(modeValue(codex, 'auto')).toEqual({ id: 'mode', value: 'agent' })
    expect(modeValue([], 'auto')).toBeNull()
  })

  test('only agents that were seen to ask are marked as asking', () => {
    expect(Object.values(ACP_AGENTS).map((a) => [a.id, a.asksBeforeChanging])).toEqual([['codex', true], ['opencode', true], ['grok', false], ['gemini', false]])
  })

  test('an agent that is not installed has no command', () => {
    const env: Env = { platform: 'win32', home: '/home', which: () => null, exists: () => false }
    for (const agent of Object.values(ACP_AGENTS)) expect(agent.command(env)).toBeNull()
  })
})
