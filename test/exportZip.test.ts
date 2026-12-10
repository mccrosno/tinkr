import { describe, expect, test } from 'bun:test'
import { strFromU8, unzipSync } from 'fflate'
import type { HistoryItem } from '../shared/protocol'
import { exportChat, exportProject, safeName, type ExportSource } from '../src/app/exportZip'
import type { ChatProject } from '../src/chat/projects'

const PNG = btoa('picture')

const items: HistoryItem[] = [
  { kind: 'user', text: 'Draw a cat', attachments: [{ name: 'ref (1).png', mediaType: 'image/png', data: PNG }, { name: 'notes.txt', mediaType: 'text/plain' }] },
  { kind: 'tool', toolUseId: 't1', name: 'Read', summary: 'a.ts', isError: false },
  { kind: 'tool', toolUseId: 't2', name: 'Bash', summary: 'bun\ntest', isError: true },
  { kind: 'assistant', text: 'Here it is.' },
  { kind: 'artifact', artifact: { id: 'c1', kind: 'image', title: 'Cat', mediaType: 'image/png', data: '', later: {} as never } },
  { kind: 'artifact', artifact: { id: 'c2', kind: 'html', title: 'Page', html: '<p>hi</p>' } },
  { kind: 'artifact', artifact: { id: 'c3', kind: 'image', title: 'Lost', mediaType: 'image/png', data: '', later: {} as never } },
]

const project: ChatProject = { id: 'game-1', name: 'Game: One', about: 'A game.', folders: ['C:\\game'], files: ['design.md', 'gone.md'], home: '', closed: false, created: 1 }

function source(over: Partial<ExportSource> = {}): ExportSource {
  return {
    listChats: async () => [
      { sessionId: 's1', title: 'Cats', folder: 'C:\\game', lastModified: 2 },
      { sessionId: 's2', title: 'Cats', folder: null, lastModified: 1, agent: 'codex' },
      { sessionId: 's3', title: 'Not in it', folder: null, lastModified: 3 },
    ],
    loadChat: async () => ({ items }),
    loadCard: async (_chat, card) => (card === 'c1' ? PNG : null),
    project: (id) => (id === project.id ? project : undefined),
    members: () => ({ s1: 'game-1', s2: 'game-1', deleted: 'game-1', s3: 'other' }),
    projectFile: async (_id, name) => (name === 'design.md' ? new TextEncoder().encode('# Design') : null),
    projectMemories: async () => [{ id: 'jumping', text: '---\ntitle: Jumping\n---\nHigh.' }],
    now: () => new Date(2026, 11, 9),
    ...over,
  }
}

const open = (bytes: Uint8Array) => {
  const files = unzipSync(bytes)
  return { names: Object.keys(files).sort(), text: (name: string) => strFromU8(files[name]) }
}

describe('exporting a chat', () => {
  test('gives a readable transcript, the same as data, and the files it showed', async () => {
    const made = await exportChat('s1', source())
    expect(made.name).toBe('Cats.zip')
    const zip = open(made.bytes)
    expect(zip.names).toEqual(['attachments/Cat.png', 'attachments/Page.html', 'attachments/ref (1).png', 'chat.json', 'chat.md'])
    expect(zip.text('attachments/Cat.png')).toBe('picture')
    const md = zip.text('chat.md')
    expect(md).toContain('# Cats')
    expect(md).toContain('## You\n\nDraw a cat')
    expect(md).toContain('![ref (1).png](attachments/ref%20%281%29.png)')
    expect(md).toContain('*Attached: notes.txt*')
    expect(md).toContain('## Claude\n\n- `Read` a.ts\n- `Bash` bun test (failed)\n\nHere it is.')
    expect(md).toContain('*Lost (no longer saved)*')
    const json = JSON.parse(zip.text('chat.json'))
    expect(json.items).toHaveLength(items.length)
    expect(zip.text('chat.json')).not.toContain(PNG)
    expect(made.report).toContain('1 picture or file shown in a chat was no longer saved')
  })

  test('asks for the chat in its own folder', async () => {
    const asked: [string, string | null][] = []
    await exportChat('s1', source({ loadChat: async (id, folder) => { asked.push([id, folder]); return { items: [] } } }))
    expect(asked).toEqual([['s1', 'C:\\game']])
  })

  test('refuses a chat that isn’t there', async () => {
    expect(exportChat('nope', source())).rejects.toThrow('isn’t saved')
  })
})

describe('exporting a project', () => {
  test('holds the About, files, memories and each of its chats', async () => {
    const made = await exportProject('game-1', source())
    expect(made.name).toBe('Game One.zip')
    const zip = open(made.bytes)
    expect(zip.names).toContain('project.md')
    expect(zip.names).toContain('project.json')
    expect(zip.names).toContain('files/design.md')
    expect(zip.names).toContain('memory/jumping.md')
    expect(zip.names).toContain('chats/Cats/chat.md')
    expect(zip.names).toContain('chats/Cats (2)/chat.md')
    expect(zip.names.some((n) => n.includes('Not in it'))).toBe(false)
    const md = zip.text('project.md')
    expect(md).toContain('A game.')
    expect(md).toContain('- C:\\game')
    expect(md).toContain('[Cats](chats/Cats%20%282%29/chat.md)')
    expect(made.report).toContain('2 chats, 1 file and 1 memory')
    expect(made.report).toContain('gone.md')
  })

  test('goes on when one chat can’t be read, and says so', async () => {
    const made = await exportProject('game-1', source({ loadChat: async (id) => { if (id === 's2') throw new Error('damaged'); return { items: [] } } }))
    expect(made.report).toContain('1 chat,')
    expect(made.report).toContain('Couldn’t read 1 chat: Cats.')
  })
})

describe('names inside the zip', () => {
  test('can’t climb out of a folder or break on Windows', () => {
    expect(safeName('../../etc/passwd')).toBe('etc passwd')
    expect(safeName('a<b>:c?*')).toBe('a b c')
    expect(safeName('CON')).toBe('_CON')
    expect(safeName('...')).toBe('chat')
    expect(safeName('x'.repeat(100))).toHaveLength(60)
  })
})
