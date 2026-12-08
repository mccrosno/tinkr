import { describe, expect, test } from 'bun:test'
import type { SessionMessage } from '@anthropic-ai/claude-agent-sdk'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { attachmentBlock, messageContent, safeName, saveAttachment, savedFileOf } from '../src/attachments'
import { beforeCompaction, branchPoint, chatTitle, sameFolder, toHistory } from '../src/history'

/** A transcript entry shaped like the ones `getSessionMessages` returns (see SPEC "Milestone 5 notes"). */
const entry = (type: 'user' | 'assistant', content: unknown, parent: string | null = null): SessionMessage => ({
  type,
  uuid: crypto.randomUUID(),
  session_id: 's',
  message: { role: type, content },
  parent_tool_use_id: parent,
  parent_agent_id: null,
})

describe('chatTitle', () => {
  test('a custom name wins over the first prompt', () => {
    expect(chatTitle({ customTitle: 'Renamed', firstPrompt: 'hello', summary: 'latest' })).toBe('Renamed')
  })
  test('else the first prompt, not the summary (which is the latest prompt)', () => {
    expect(chatTitle({ firstPrompt: 'How do I\n  sort?', summary: 'later question' })).toBe('How do I sort?')
  })
  test("selection blocks are left out, and long prompts cut", () => {
    const prompt = `<selection file="a.ts" lines="1-2" purpose="question">\ncode\n</selection>\n\n${'word '.repeat(40)}`
    const title = chatTitle({ firstPrompt: prompt, summary: '' })
    expect(title.startsWith('word word')).toBe(true)
    expect(title.length).toBe(80)
    expect(title.endsWith('…')).toBe(true)
  })
  test('nothing to go on', () => {
    expect(chatTitle({ summary: '' })).toBe('Untitled chat')
  })
})

describe('compacted chats', () => {
  const id = '00000000-0000-4000-8000-000000000000'
  const line = (n: number, type: string, parent: number | null, extra: object = {}) => ({
    type,
    uuid: `00000000-0000-4000-8000-00000000000${n}`,
    parentUuid: parent === null ? null : `00000000-0000-4000-8000-00000000000${parent}`,
    sessionId: id,
    timestamp: `2026-01-01T00:00:0${n}.000Z`,
    isSidechain: false,
    ...extra,
  })
  const said = (n: number, type: 'user' | 'assistant', text: string, parent: number | null, extra: object = {}) =>
    line(n, type, parent, { message: { role: type, content: [{ type: 'text', text }] }, ...extra })

  test('keeps what was said before the compaction, and leaves the summary out', async () => {
    const entries = [
      said(1, 'user', 'first question', null),
      said(2, 'assistant', 'first answer', 1),
      line(3, 'system', null, { subtype: 'compact_boundary', content: 'Conversation compacted' }),
      said(4, 'user', 'This session is being continued', 3, { isCompactSummary: true }),
      said(5, 'user', 'second question', 4),
      said(6, 'assistant', 'second answer', 5),
    ]
    const messages = await beforeCompaction(id, entries)
    expect(toHistory(messages!).map((i) => ('text' in i ? i.text : i.kind))).toEqual(['first question', 'first answer', 'second question', 'second answer'])
  })

  test('a chat never compacted is left to the SDK', async () => {
    expect(await beforeCompaction(id, [said(1, 'user', 'hi', null)])).toBeNull()
  })
})

describe('toHistory', () => {
  test('user text, Claude text and tool calls in order, with failed tools marked', () => {
    const items = toHistory(
      [
        entry('user', [{ type: 'text', text: 'Read the note' }]),
        entry('assistant', [{ type: 'thinking', thinking: '', signature: 'x' }]),
        entry('assistant', [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/proj/note.txt' } }]),
        entry('user', [{ type: 'tool_result', tool_use_id: 't1', content: 'hi' }]),
        entry('assistant', [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'npm test' } }]),
        entry('user', [{ type: 'tool_result', tool_use_id: 't2', content: 'boom', is_error: true }]),
        entry('assistant', [{ type: 'text', text: 'It says hi.' }]),
        entry('assistant', [{ type: 'text', text: 'Tests fail.' }]),
      ],
      '/proj',
    )
    expect(items).toEqual([
      { kind: 'user', text: 'Read the note', attachments: [], messageId: expect.any(String) },
      { kind: 'tool', toolUseId: 't1', name: 'Read', summary: 'note.txt', isError: false },
      { kind: 'tool', toolUseId: 't2', name: 'Bash', summary: 'npm test', isError: true },
      { kind: 'assistant', text: 'It says hi.\n\nTests fail.' },
    ])
  })

  test("the CLI's own bookkeeping is left out: background-task notices and its filler reply", () => {
    const filler = { ...entry('assistant', [{ type: 'text', text: 'No response requested.' }]), message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } }
    const items = toHistory([
      entry('user', '<task-notification><task-id>b1</task-id><status>stopped</status></task-notification>'),
      filler,
      entry('user', 'Hello?'),
      entry('assistant', [{ type: 'text', text: 'Here.' }]),
    ])
    expect(items).toEqual([
      { kind: 'user', text: 'Hello?', attachments: [], messageId: expect.any(String) },
      { kind: 'assistant', text: 'Here.' },
    ])
  })

  test("a sub-agent's report isn't shown as the user's message", () => {
    const items = toHistory([
      entry('user', 'Another Claude session sent a message:\n<agent-message from="a1">\nDone.\n</agent-message>'),
      entry('user', 'Another Claude session sent a message: what does that mean?'),
    ])
    expect(items).toEqual([{ kind: 'user', text: 'Another Claude session sent a message: what does that mean?', attachments: [], messageId: expect.any(String) }])
  })

  test('a plain-string prompt, and attachments (images keep their data)', () => {
    const items = toHistory([
      entry('user', 'plain'),
      entry('user', [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAA' } },
        { type: 'document', title: 'notes.txt', source: { type: 'text', media_type: 'text/plain', data: 'secret' } },
        { type: 'document', title: 'doc.pdf', source: { type: 'base64', media_type: 'application/pdf', data: 'BBB' } },
        { type: 'text', text: 'What are these?' },
      ]),
    ])
    expect(items).toEqual([
      { kind: 'user', text: 'plain', attachments: [], messageId: expect.any(String) },
      {
        kind: 'user',
        messageId: expect.any(String),
        text: 'What are these?',
        attachments: [
          { name: 'image-1.png', mediaType: 'image/png', data: 'AAA' },
          { name: 'notes.txt', mediaType: 'text/plain' },
          { name: 'doc.pdf', mediaType: 'application/pdf' },
        ],
      },
    ])
  })

  test("sub-agent work and Claude Code's own notes are left out", () => {
    const items = toHistory([
      entry('user', [{ type: 'text', text: '<command-name>/clear</command-name>' }]),
      entry('user', [{ type: 'text', text: 'real question' }]),
      entry('assistant', [{ type: 'tool_use', id: 't1', name: 'Task', input: { description: 'look around' } }]),
      entry('assistant', [{ type: 'text', text: 'sub-agent chatter' }], 't1'),
      entry('user', [{ type: 'text', text: '[Request interrupted by user]' }]),
    ])
    expect(items).toEqual([
      { kind: 'user', text: 'real question', attachments: [], messageId: expect.any(String) },
      { kind: 'tool', toolUseId: 't1', name: 'Task', summary: 'look around', isError: false },
    ])
  })
})

describe('attachments', () => {
  test('images and PDFs go as base64; text files as text documents named after the file', () => {
    expect(attachmentBlock({ name: 'a.png', mediaType: 'image/png', data: 'AAA' })).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'AAA' },
    })
    expect(attachmentBlock({ name: 'd.pdf', mediaType: 'application/pdf', data: 'BBB' })).toMatchObject({ type: 'document', title: 'd.pdf' })
    expect(attachmentBlock({ name: 'n.md', mediaType: 'text/plain', data: Buffer.from('héllo').toString('base64') })).toEqual({
      type: 'document',
      title: 'n.md',
      source: { type: 'text', media_type: 'text/plain', data: 'héllo' },
    })
  })

  test('unknown types are refused', () => {
    expect(() => attachmentBlock({ name: 'x.exe', mediaType: 'video/mp4', data: '' })).toThrow(/unsupported/)
  })

  test('any other file is saved and Claude is told where; history shows it as a chip', () => {
    const saved: string[] = []
    const block = attachmentBlock({ name: 'a.zip', mediaType: 'application/octet-stream', data: 'AAA' }, (a) => (saved.push(a.name), '/tmp/x/a.zip'))
    expect(block).toEqual({ type: 'text', text: '[Attached file "a.zip", saved at /tmp/x/a.zip]' })
    expect(saved).toEqual(['a.zip'])
    expect(savedFileOf((block as { text: string }).text)).toEqual({ name: 'a.zip', path: '/tmp/x/a.zip' })
    expect(savedFileOf('hello')).toBeNull()
    const m = entry('user', [block, { type: 'text', text: 'look' }])
    expect(toHistory([m])).toEqual([{ kind: 'user', text: 'look', attachments: [{ name: 'a.zip', mediaType: 'application/octet-stream' }], messageId: m.uuid }])
  })

  test('a saved file keeps to its own folder, whatever its name', () => {
    expect(safeName('..\\..\\evil.dll')).toBe('evil.dll')
    expect(safeName('../a/b:c?.txt')).toBe('b_c_.txt')
    expect(safeName('...')).toBe('_')
    expect(safeName('')).toBe('file')
    expect(safeName('NUL.txt')).toBe('_NUL.txt')
    expect(safeName('notes. ')).toBe('notes')
    const dir = mkdtempSync(join(tmpdir(), 'tk-att-'))
    const path = saveAttachment({ name: 'x/y.bin', mediaType: 'application/octet-stream', data: Buffer.from('hi').toString('base64') }, dir)
    expect(path.startsWith(dir)).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('hi')
    rmSync(dir, { recursive: true, force: true })
  })

  test('attachments come before the text; no empty text block', () => {
    const blocks = messageContent('what is it?', [{ name: 'a.png', mediaType: 'image/png', data: 'A' }])
    expect(blocks.map((b) => b.type)).toEqual(['image', 'text'])
    expect(messageContent('', [{ name: 'a.png', mediaType: 'image/png', data: 'A' }]).map((b) => b.type)).toEqual(['image'])
  })
})

describe('sameFolder', () => {
  test('Windows: case and slash style do not matter', () => {
    expect(sameFolder('C:\\Users\\me', 'c:/users/ME/', true)).toBe(true)
    expect(sameFolder('C:\\Users\\me', 'C:\\Users\\me2', true)).toBe(false)
  })
  test('elsewhere: case matters', () => {
    expect(sameFolder('/home/me', '/home/me/', false)).toBe(true)
    expect(sameFolder('/home/me', '/home/Me', false)).toBe(false)
  })
})

describe('branchPoint', () => {
  const entries = [
    { type: 'user', uuid: 'u1', parentUuid: null },
    { type: 'assistant', uuid: 'a1', parentUuid: 'u1', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read' }] } },
    { type: 'user', uuid: 'u2', parentUuid: 'a1' },
    { type: 'assistant', uuid: 'a2', parentUuid: 'u2', message: { content: [{ type: 'tool_use', id: 't2', name: 'Read' }] } },
  ]

  test("finds what a message followed, and the tool calls from it on", () => {
    expect(branchPoint(entries, 'u2')).toEqual({ before: 'a1', compactedSince: false, laterTools: new Set(['t2']) })
    expect(branchPoint(entries, 'u1')?.before).toBeNull()
    expect(branchPoint(entries, 'nope')).toBeNull()
  })

  test('notices a compaction after the message', () => {
    const compacted = [...entries, { type: 'system', subtype: 'compact_boundary', uuid: 'c', parentUuid: null }]
    expect(branchPoint(compacted, 'u2')?.compactedSince).toBe(true)
  })
})
