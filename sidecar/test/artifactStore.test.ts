// Cards Claude showed are kept per chat and come back when the chat is opened again.
// Nothing here starts Claude; the folder is a temporary one.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Artifact, SidecarEvent } from '../../shared/protocol'
import { Agent } from '../src/agent'
import { carryArtifacts, leaveForLater, readArtifacts, readCardData, removeArtifacts, saveArtifact } from '../src/artifactStore'
import { toHistory } from '../src/history'

let dir: string
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'tinkr-artifacts-'))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const image = (id: string): Artifact => ({ id, kind: 'image', title: id, mediaType: 'image/png', data: 'AAAA' })
const page = (id: string): Artifact => ({ id, kind: 'html', title: id, html: '<p>x</p>' })

describe('the store', () => {
  test('cards come back in the order they were saved, even when saved at the same moment', async () => {
    await Promise.all([saveArtifact(dir, 'chat-1', { after: 't1', artifact: image('a') }), saveArtifact(dir, 'chat-1', { after: 't2', artifact: page('b') }), saveArtifact(dir, 'chat-1', { after: null, artifact: image('c') })])
    const cards = await readArtifacts(dir, 'chat-1')
    expect(cards.map((c) => c.artifact.id)).toEqual(['a', 'b', 'c'])
    expect(cards.map((c) => c.after)).toEqual(['t1', 't2', null])
  })

  test('a chat with none, a missing folder, or a damaged file is just no cards', async () => {
    expect(await readArtifacts(dir, 'nothing')).toEqual([])
    expect(await readArtifacts(join(dir, 'nowhere'), 'chat-1')).toEqual([])
    writeFileSync(join(dir, 'broken.json'), '{ not json')
    expect(await readArtifacts(dir, 'broken')).toEqual([])
    writeFileSync(join(dir, 'odd.json'), JSON.stringify([{ after: null, artifact: { id: 1 } }, { after: null, artifact: image('ok') }]))
    expect((await readArtifacts(dir, 'odd')).map((c) => c.artifact.id)).toEqual(['ok'])
  })

  test('a sound card is kept like a picture', async () => {
    const sound: Artifact = { id: 'snd', kind: 'audio', title: 'beep.mp3', mediaType: 'audio/mpeg', data: 'AAAA', savedTo: 'sounds/beep.mp3' }
    await saveArtifact(dir, 'chat-audio', { after: 't1', artifact: sound })
    expect(await readArtifacts(dir, 'chat-audio')).toEqual([{ after: 't1', artifact: sound }])
  })

  test('a chat id that is not a plain id is never used as a file name', async () => {
    await saveArtifact(dir, '../escape', { after: null, artifact: image('x') })
    expect(existsSync(join(dir, '..', 'escape.json'))).toBe(false)
    expect(await readArtifacts(dir, '../escape')).toEqual([])
  })

  test('a chat that continues under a new id brings its cards, first', async () => {
    await saveArtifact(dir, 'old', { after: 't1', artifact: image('first') })
    await saveArtifact(dir, 'new', { after: 't9', artifact: image('later') })
    await carryArtifacts(dir, 'old', 'new')
    expect((await readArtifacts(dir, 'new')).map((c) => c.artifact.id)).toEqual(['first', 'later'])
    await carryArtifacts(dir, 'old', 'new') // again: no duplicates
    expect(await readArtifacts(dir, 'new')).toHaveLength(2)
  })

  test('deleting a chat deletes its cards', async () => {
    await saveArtifact(dir, 'gone', { after: null, artifact: image('x') })
    await removeArtifacts(dir, 'gone')
    expect(await readArtifacts(dir, 'gone')).toEqual([])
    await removeArtifacts(dir, 'never-existed') // fine
  })
})

describe('putting cards back into a chat', () => {
  const entry = (type: 'user' | 'assistant', content: unknown[]) => ({ type, uuid: 'u', session_id: 's', parent_tool_use_id: null, message: { role: type, content } }) as never

  test('each right after its tool call; the unknown ones at the end', () => {
    const items = toHistory(
      [
        entry('user', [{ type: 'text', text: 'show me' }]),
        entry('assistant', [{ type: 'tool_use', id: 't1', name: 'mcp__tinkr__screenshot', input: {} }]),
        entry('user', [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }]),
        entry('assistant', [{ type: 'text', text: 'Here.' }]),
        entry('assistant', [{ type: 'tool_use', id: 't2', name: 'mcp__tinkr__show', input: {} }]),
      ],
      undefined,
      [
        { after: 't2', artifact: page('p') },
        { after: 't1', artifact: image('i') },
        { after: 'gone', artifact: image('lost') },
        { after: null, artifact: image('unknown') },
      ],
    )
    expect(items.map((i) => (i.kind === 'artifact' ? `card:${i.artifact.id}` : i.kind === 'tool' ? `tool:${i.toolUseId}` : i.kind))).toEqual(['user', 'tool:t1', 'card:i', 'assistant', 'tool:t2', 'card:p', 'card:lost', 'card:unknown'])
  })

  test('browser pictures saved with no tool call go back after the calls that took them, in order', () => {
    const shot = (id: string) => ({ ...image(id), title: 'The page in the Browser panel' })
    const call = (id: string) => entry('assistant', [{ type: 'tool_use', id, name: 'mcp__tinkr__browser_screenshot', input: {} }])
    const failed = (id: string) => entry('user', [{ type: 'tool_result', tool_use_id: id, is_error: true, content: 'no' }])
    const items = toHistory(
      [call('a'), entry('assistant', [{ type: 'text', text: 'one' }]), call('bad'), failed('bad'), call('b'), entry('assistant', [{ type: 'text', text: 'two' }])],
      undefined,
      [
        { after: null, artifact: shot('first') },
        { after: null, artifact: shot('second') },
        { after: null, artifact: image('other') },
      ],
    )
    expect(items.map((i) => (i.kind === 'artifact' ? `card:${i.artifact.id}` : i.kind === 'tool' ? `tool:${i.toolUseId}` : i.kind))).toEqual(['tool:a', 'card:first', 'assistant', 'tool:bad', 'tool:b', 'card:second', 'assistant', 'card:other'])
  })

  test('no cards: the rows are as they were', () => {
    expect(toHistory([entry('assistant', [{ type: 'text', text: 'hi' }])], undefined, [])).toEqual([{ kind: 'assistant', text: 'hi' }])
  })
})

describe('the agent keeps what it shows', () => {
  test('a card is sent to the app and saved against the tool call that made it', async () => {
    const events: SidecarEvent[] = []
    const agent = new Agent(() => '/claude', (e) => events.push(e), dir)
    const options = agent.turnOptions('t1', '/claude', undefined, join(dir, 'plugins'), () => 'chat-agent')
    // The turn loop notes a tool call that shows something; the tool then shows it.
    ;(agent as unknown as { pendingShows: Map<string, string[]> }).pendingShows.set('t1', ['call-1'])
    const server = (options.mcpServers as unknown as Record<string, { instance: { _registeredTools: Record<string, { handler: (a: object, e: object) => Promise<unknown> }> } }>).tinkr
    expect(server).toBeDefined()
    const show = server.instance._registeredTools.show
    await show.handler({ html: '<p>hello</p>', title: 'Mock' }, {})
    expect(events.filter((e) => e.type === 'artifact')).toHaveLength(1)
    for (let i = 0; i < 200 && !(await readArtifacts(dir, 'chat-agent')).length; i++) await Bun.sleep(5)
    expect(await readArtifacts(dir, 'chat-agent')).toMatchObject([{ after: 'call-1', artifact: { kind: 'html', title: 'Mock' } }])
  })
})

describe('cards left for later', () => {
  // A PNG header saying 800 x 600, padded past what is sent along.
  const header = Buffer.alloc(24)
  header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  header.writeUInt32BE(800, 16)
  header.writeUInt32BE(600, 20)
  const big = Buffer.concat([header, Buffer.alloc(100_000)]).toString('base64')
  const picture: Artifact = { id: 'big', kind: 'image', title: 'big', mediaType: 'image/png', data: big }

  test('a big picture is sent without its data, with its size', () => {
    expect(leaveForLater({ after: 't', artifact: picture })).toEqual({ after: 't', artifact: { ...picture, data: '', later: { width: 800, height: 600 } } })
  })

  test('small pictures and pages are sent whole', () => {
    for (const artifact of [image('small'), page('p')]) expect(leaveForLater({ after: null, artifact }).artifact).toBe(artifact)
  })

  test("a card's data can be asked for, also after the file changed", async () => {
    await saveArtifact(dir, 'later-chat', { after: null, artifact: picture })
    expect(await readCardData(dir, 'later-chat', 'big')).toBe(big)
    expect(await readCardData(dir, 'later-chat', 'second')).toBeNull()
    await saveArtifact(dir, 'later-chat', { after: null, artifact: image('second') })
    expect(await readCardData(dir, 'later-chat', 'second')).toBe('AAAA')
    expect(await readCardData(dir, 'no-such-chat', 'big')).toBeNull()
    expect(await readCardData(dir, '../escape', 'big')).toBeNull()
  })
})
