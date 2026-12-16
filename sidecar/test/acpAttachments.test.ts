import { describe, expect, test } from 'bun:test'
import type { Attachment, SidecarEvent } from '../../shared/protocol'
import type { Transport } from '../src/acp/connection'
import { previewsOf, promptBlocks, promptCapabilities } from '../src/acp/promptBlocks'
import { startAcpTurn } from '../src/acp/turn'

const png: Attachment = { name: 'shot.png', mediaType: 'image/png', data: 'iVBORw0KGgo=' }
const pdf: Attachment = { name: 'doc.pdf', mediaType: 'application/pdf', data: 'JVBERi0=' }
const note: Attachment = { name: 'note.txt', mediaType: 'text/plain', data: Buffer.from('hello there').toString('base64') }
const zip: Attachment = { name: 'a.zip', mediaType: 'application/octet-stream', data: 'UEsDBA==' }
const saved = (a: Attachment) => `C:\\saved\\${a.name}`

describe('promptCapabilities', () => {
  test('reads what the agent says it takes, and treats anything missing as no', () => {
    expect(promptCapabilities({ agentCapabilities: { promptCapabilities: { image: true, embeddedContext: true } } })).toEqual({ image: true, embeddedContext: true })
    expect(promptCapabilities({ agentCapabilities: { promptCapabilities: { image: true } } })).toEqual({ image: true, embeddedContext: false })
    expect(promptCapabilities({})).toEqual({ image: false, embeddedContext: false })
    expect(promptCapabilities(null)).toEqual({ image: false, embeddedContext: false })
  })
})

describe('promptBlocks', () => {
  test('puts files before the text, as image and resource blocks for an agent that takes them', () => {
    const { blocks, notes } = promptBlocks('what is this?', [png, pdf, note], { image: true, embeddedContext: true }, 'Codex', saved)
    expect(notes).toEqual([])
    expect(blocks).toEqual([
      { type: 'image', mimeType: 'image/png', data: png.data },
      { type: 'resource', resource: { uri: 'attachment:///doc.pdf', mimeType: 'application/pdf', blob: pdf.data } },
      { type: 'resource', resource: { uri: 'attachment:///note.txt', mimeType: 'text/plain', text: 'hello there' } },
      { type: 'text', text: 'what is this?' },
    ])
  })

  test('gives a picture to an agent that cannot take it as a saved file, and says so', () => {
    const { blocks, notes } = promptBlocks('look', [png], { image: false, embeddedContext: true }, 'Grok', saved)
    expect(blocks).toEqual([{ type: 'text', text: '[Attached file "shot.png", saved at C:\\saved\\shot.png]' }, { type: 'text', text: 'look' }])
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('Grok')
    expect(notes[0]).toContain('shot.png')
  })

  test('saves documents for an agent that takes no embedded content, and any other file always', () => {
    const none = promptBlocks('', [pdf, note], { image: true, embeddedContext: false }, 'X', saved)
    expect(none.blocks.map((b: any) => b.type)).toEqual(['text', 'text'])
    expect(none.notes).toEqual([])
    const other = promptBlocks('', [zip], { image: true, embeddedContext: true }, 'X', saved)
    expect(other.blocks).toEqual([{ type: 'text', text: '[Attached file "a.zip", saved at C:\\saved\\a.zip]' }])
  })

  test('sends no empty text block', () => {
    expect(promptBlocks('', [png], { image: true, embeddedContext: false }, 'X', saved).blocks).toHaveLength(1)
  })

  test('refuses a type it does not know', () => {
    expect(() => promptBlocks('', [{ name: 'x.bin', mediaType: 'audio/mpeg', data: '' }], { image: true, embeddedContext: true }, 'X', saved)).toThrow()
  })
})

describe('previewsOf', () => {
  test('keeps a picture’s bytes and only the name and type of anything else', () => {
    expect(previewsOf([png, pdf])).toEqual([{ name: 'shot.png', mediaType: 'image/png', data: png.data }, { name: 'doc.pdf', mediaType: 'application/pdf' }])
  })
})

/** A pretend agent whose prompts each wait for the test to finish them. */
function agent(promptCapabilities: object) {
  const written: any[] = []
  const prompts: { params: any; finish: () => void }[] = []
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
      written.push(m)
      queueMicrotask(() => {
        if (m.method === 'initialize') send({ id: m.id, result: { agentCapabilities: { promptCapabilities } } })
        else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's1' } })
        else if (m.method === 'session/prompt')
          prompts.push({
            params: m.params,
            finish: () => {
              send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `reply ${prompts.length}` } } } })
              send({ id: m.id, result: { stopReason: 'end_turn' } })
            },
          })
        else if (m.id !== undefined) send({ id: m.id, result: {} })
      })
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
  return { transport, written, prompts }
}

const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5))
  if (!ok()) throw new Error('timed out')
}

function start(promptCaps: object, input: object = {}) {
  const fake = agent(promptCaps)
  const events: SidecarEvent[] = []
  const turn = startAcpTurn({ turnId: 't', sessionId: null, cwd: '.', text: 'hi', agent: 'codex', ...input }, fake.transport, (e) => events.push(e))
  return { ...fake, events, turn }
}

describe('a turn with attachments', () => {
  test('sends a picture as an image block when the agent says it takes pictures', async () => {
    const t = start({ image: true }, { attachments: [png] })
    await until(() => t.prompts.length === 1)
    expect(t.prompts[0]!.params.prompt).toEqual([{ type: 'image', mimeType: 'image/png', data: png.data }, { type: 'text', text: 'hi' }])
    t.prompts[0]!.finish()
    await t.turn.done
  })

  test('tells the user, and sends a path, when the agent takes no pictures', async () => {
    const t = start({}, { attachments: [png] })
    await until(() => t.prompts.length === 1)
    const blocks = t.prompts[0]!.params.prompt
    expect(blocks.map((b: any) => b.type)).toEqual(['text', 'text'])
    expect(blocks[0].text).toContain('shot.png')
    expect(t.events.some((e) => e.type === 'error' && e.message.includes("can't take pictures"))).toBe(true)
    t.prompts[0]!.finish()
    await t.turn.done
  })
})

describe('steering a turn', () => {
  test('sends a handed-over message as the next prompt of the same turn, once the reply ends', async () => {
    const t = start({ image: true })
    await until(() => t.prompts.length === 1)
    expect(t.turn.steer('m1', 'also this', [png])).toBe(true)
    // Nothing is sent while the first reply is still going.
    expect(t.prompts).toHaveLength(1)
    t.prompts[0]!.finish()
    await until(() => t.prompts.length === 2)
    expect(t.events.filter((e) => e.type === 'steered')).toEqual([{ type: 'steered', turnId: 't', messageId: 'm1', state: 'taken' }])
    expect(t.prompts[1]!.params.prompt).toEqual([{ type: 'image', mimeType: 'image/png', data: png.data }, { type: 'text', text: 'also this' }])
    t.prompts[1]!.finish()
    await t.turn.done
    // One turn: it finishes once, after both replies.
    expect(t.events.filter((e) => e.type === 'turnFinished')).toHaveLength(1)
    expect(t.written.filter((m) => m.method === 'session/prompt')).toHaveLength(2)
  })

  test('hands a message back that is taken out again before it goes', async () => {
    const t = start({})
    await until(() => t.prompts.length === 1)
    t.turn.steer('m1', 'never mind')
    expect(t.turn.unsteer('m1')).toBe(true)
    expect(t.turn.unsteer('m1')).toBe(false)
    t.prompts[0]!.finish()
    await t.turn.done
    expect(t.prompts).toHaveLength(1)
    expect(t.events.filter((e) => e.type === 'steered').map((e: any) => e.state)).toEqual(['withdrawn'])
  })

  test('takes no more messages once the last reply has ended', async () => {
    const t = start({})
    await until(() => t.prompts.length === 1)
    t.prompts[0]!.finish()
    await t.turn.done
    expect(t.turn.steer('late', 'too late')).toBe(false)
  })

  test('returns a waiting message when the turn is stopped', async () => {
    const t = start({})
    await until(() => t.prompts.length === 1)
    t.turn.steer('m1', 'wait for me')
    t.turn.abort()
    t.prompts[0]!.finish()
    await t.turn.done
    expect(t.prompts).toHaveLength(1)
    expect(t.events.filter((e) => e.type === 'steered').map((e: any) => e.state)).toEqual(['returned'])
  })
})
