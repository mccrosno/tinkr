import { describe, expect, test } from 'bun:test'
import { checkExport, runExport, type ExportToolDeps } from '../src/app/exportTool'
import { chatMenu, projectMenu } from '../src/chat/rowMenu'
import type { ChatProject } from '../src/chat/projects'

const project: ChatProject = { id: 'game-1', name: 'Game', about: '', folders: [], files: [], home: '', closed: false, created: 1 }

/** `there`: paths that exist; a value of true is a folder. */
function deps(there: Record<string, boolean> = {}, over: Partial<ExportToolDeps> = {}) {
  const written: string[] = []
  const all: Record<string, boolean> = { 'C:\\Users\\me\\Downloads': true, 'C:\\out': true, ...there }
  const it: ExportToolDeps = {
    source: {
      listChats: async () => [{ sessionId: 's1', title: 'Cats', folder: null, lastModified: 1 }],
      loadChat: async () => ({ items: [] }),
      loadCard: async () => null,
      project: (id) => (id === project.id ? project : undefined),
      members: () => ({ s1: 'game-1' }),
      projectFile: async () => null,
      projectMemories: async () => [],
      now: () => new Date(2026, 11, 9),
    },
    projects: () => [project],
    asking: 's1',
    sessionOf: (name) => (name === 'chat-2' ? 's1' : undefined),
    downloads: async () => 'C:\\Users\\me\\Downloads',
    pathInfo: async (path) => (path in all ? { isDirectory: all[path]!, isFile: !all[path] } : null),
    writeNew: async (path) => void written.push(path),
    ...over,
  }
  return { it, written }
}

describe('export_zip in the app', () => {
  test('saves this chat to Downloads by default', async () => {
    const d = deps()
    const said = await checkExport({}, d.it)
    expect(said.isError).toBe(false)
    expect(said.text).toContain('the chat "Cats"')
    expect(said.text).toContain('C:\\Users\\me\\Downloads\\Cats.zip')
    expect((await runExport({}, d.it)).isError).toBe(false)
    expect(d.written).toEqual(['C:\\Users\\me\\Downloads\\Cats.zip'])
  })

  test('never aims at a file that is there', async () => {
    const d = deps({ 'C:\\Users\\me\\Downloads\\Cats.zip': false })
    expect((await checkExport({ chatId: 'chat-2' }, d.it)).text).toContain('Cats (2).zip')
    const taken = await runExport({ path: 'C:\\Users\\me\\Downloads\\Cats.zip' }, d.it)
    expect(taken.text).toContain('already exists')
    expect(d.written).toEqual([])
  })

  test('takes a project by name, into a folder', async () => {
    const d = deps()
    const said = await runExport({ project: 'game', path: 'C:\\out' }, d.it)
    expect(said.isError).toBe(false)
    expect(d.written).toEqual(['C:\\out\\Game.zip'])
  })

  test('refuses what can’t happen', async () => {
    const d = deps()
    for (const ask of [
      { chatId: 'nope' },
      { project: 'nope' },
      { project: 'Game', chatId: 's1' },
      { path: 'relative.zip' },
      { path: 'C:\\out\\chat.txt' },
      { path: 'C:\\missing\\chat.zip' },
    ]) expect((await checkExport(ask, d.it)).isError).toBe(true)
    expect((await checkExport({}, deps({}, { asking: null }).it)).isError).toBe(true)
  })

  test('says why when the file can’t be written', async () => {
    const d = deps({}, { writeNew: async () => { throw new Error('disk full') } })
    expect(await runExport({}, d.it)).toEqual({ text: 'Not done: disk full', isError: true })
  })
})

describe('the menus', () => {
  const nothing = () => {}
  test('a chat can be exported', () => {
    const items = chatMenu({ pinned: false, running: false }, { pin: nothing, rename: nothing, remove: nothing, exportZip: nothing })
    expect(items.map((i) => i.action)).toEqual(['pin', 'rename', 'export', 'delete'])
  })

  test('a project’s menu renames, exports and deletes', () => {
    expect(projectMenu({ rename: nothing, exportZip: nothing, remove: nothing }).map((i) => i.label)).toEqual(['Rename', 'Export…', 'Delete project…'])
  })
})
