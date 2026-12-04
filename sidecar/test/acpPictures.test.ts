import { expect, test } from 'bun:test'
import type { SidecarEvent } from '../../shared/protocol'
import type { Transport } from '../src/acp/connection'
import { startAcpTurn } from '../src/acp/turn'

// An agent that answers a prompt with a picture from a tool (sent twice) and a file it
// only read, as Codex does for its image tool.
function agent(): Transport {
  const queue: string[] = []
  let wake: () => void = () => {}
  let closed = false
  const send = (m: object) => (queue.push(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n'), wake())
  const update = (u: object) => send({ method: 'session/update', params: { sessionId: 's', update: u } })
  const image = (data: string) => ({ type: 'content', content: { type: 'image', data, mimeType: 'image/png', uri: `/home/me/${data}.png` } })
  return {
    write(line) {
      const m = JSON.parse(line)
      if (m.method === 'initialize') return send({ id: m.id, result: {} })
      if (m.method === 'session/new') return send({ id: m.id, result: { sessionId: 's' } })
      if (m.method !== 'session/prompt') return
      update({ sessionUpdate: 'tool_call', toolCallId: 'g', kind: 'other', title: 'Image generation', status: 'in_progress' })
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'g', status: 'completed', content: [image('made')] })
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'g', status: 'completed', content: [image('made')] })
      update({ sessionUpdate: 'tool_call', toolCallId: 'r', kind: 'read', title: 'Read', status: 'completed', content: [image('looked')] })
      send({ id: m.id, result: { stopReason: 'end_turn' } })
    },
    output: (async function* () {
      while (!closed) {
        while (queue.length) yield queue.shift()!
        await new Promise<void>((resolve) => (wake = resolve))
      }
    })(),
    kill: () => ((closed = true), wake()),
  }
}

test('a generated picture is shown once; one the agent only read is not', async () => {
  const events: SidecarEvent[] = []
  await startAcpTurn({ turnId: 't', sessionId: null, cwd: '.', text: 'draw' }, agent(), (e) => events.push(e)).done
  const cards = events.flatMap((e) => (e.type === 'artifact' ? [e.artifact] : []))
  expect(cards).toMatchObject([{ id: 't-i1', kind: 'image', title: 'made.png', generated: true }])
})
