import { describe, expect, test } from 'bun:test'
import { attachFolder, cleanMembers, cleanProjects, freeName, newProjectId, projectForFolder, setMembers, withNested, mainFolder, type ChatProject } from '../src/chat/projects'
import { chatMenu } from '../src/chat/rowMenu'
import { isChatProjectId } from '../shared/chatProject'

const project = (id: string, folders: string[] = []): ChatProject => ({ id, name: id, about: '', folders, files: [], home: '', closed: false, created: 0 })

describe('chat projects', () => {
  test('drops what is unusable from what was saved', () => {
    const saved = [{ id: 'game', name: ' Game ', files: ['a.png', '../up', 'x/y'] }, { id: '../x', name: 'bad' }, { id: 'game', name: 'again' }, { id: 'blank', name: ' ' }, null]
    expect(cleanProjects(saved)).toEqual([{ ...project('game'), name: 'Game', files: ['a.png'] }])
    expect(cleanMembers({ a: 'game', b: 3, c: '../x' })).toEqual({ a: 'game' })
  })

  test('a new chat joins by its folder, or the folder its worktree came from', () => {
    const list = [project('game', ['C:\\code\\game'])]
    expect(projectForFolder(list, 'C:\\code\\game')?.id).toBe('game')
    expect(projectForFolder(list, 'C:\\code\\game-wt', 'C:\\code\\game')?.id).toBe('game')
    expect(projectForFolder(list, 'C:\\code\\other')).toBeUndefined()
    expect(projectForFolder(list, null)).toBeUndefined()
  })

  test('a folder is attached to one project at most', () => {
    const list = attachFolder([project('a', ['/code/x']), project('b')], 'b', '/code/x')
    expect(list.map((p) => p.folders)).toEqual([[], ['/code/x']])
  })

  test('chats move with everything nested under them', () => {
    const links = { child: 'top', grandchild: 'child', other: 'elsewhere' }
    expect(withNested(links, 'top').sort()).toEqual(['child', 'grandchild', 'top'])
    const members = setMembers({ other: 'b' }, withNested(links, 'top'), 'a')
    expect(members).toEqual({ other: 'b', top: 'a', child: 'a', grandchild: 'a' })
    expect(setMembers(members, ['top', 'other'], null)).toEqual({ child: 'a', grandchild: 'a' })
  })

  test('ids are safe as folder names, and file names are not taken twice', () => {
    expect(isChatProjectId(newProjectId('Atlas: The Game!'))).toBe(true)
    expect(isChatProjectId(newProjectId('日本'))).toBe(true)
    expect(freeName(['art.png'], 'Art.png')).toBe('Art 2.png')
    expect(freeName([], '..\\..\\evil.txt')).not.toContain('\\')
  })

  test('the chat menu offers the other projects, and leaving this one', () => {
    const run = { pin() {}, rename() {}, remove() {}, moveToProject() {} }
    const items = chatMenu({ pinned: false, running: false, project: 'a' }, run, [project('a'), project('b')])
    expect(items.map((i) => i.label)).toEqual(['Pin to the top', 'Rename', 'Move to b', 'Remove from project', 'Delete…'])
  })
})

describe('the main folder', () => {
  const p = (main?: string, folders = ['/a', '/b'], home = '/h') => ({ folders, home, main })
  test('is the first added folder, else the project folder, else none', () => {
    expect(mainFolder(p())).toBe('/a')
    expect(mainFolder(p(undefined, []))).toBe('/h')
    expect(mainFolder(p(undefined, [], ''))).toBeNull()
  })
  test('can be chosen or turned off, and a choice that is gone falls back', () => {
    expect(mainFolder(p('/b'))).toBe('/b')
    expect(mainFolder(p(''))).toBeNull()
    expect(mainFolder(p('/removed'))).toBe('/a')
  })
})

describe('reordering projects', () => {
  test('a dragged project goes before another, or last; dropping it where it is saves nothing', async () => {
    const { createPinia, setActivePinia } = await import('pinia')
    const { useSettings } = await import('../src/stores/settings')
    const { chatProjects } = await import('../src/app/chatProjects')
    setActivePinia(createPinia())
    const settings = useSettings()
    settings.data = { app: { 'chat.projects': [project('a'), project('b'), project('c')] } }
    const ids = () => chatProjects.all().map((p) => p.id)
    chatProjects.moveBefore('c', 'a')
    expect(ids()).toEqual(['c', 'a', 'b'])
    chatProjects.moveBefore('c', null)
    expect(ids()).toEqual(['a', 'b', 'c'])
    const saved = settings.data.app?.['chat.projects']
    chatProjects.moveBefore('b', 'c')
    chatProjects.moveBefore('b', 'b')
    chatProjects.moveBefore('gone', 'a')
    expect(settings.data.app?.['chat.projects']).toBe(saved)
  })
})

describe('the list of projects and chats a turn is told', () => {
  test('each project with the chats in it, and none for a chat of a project that is gone', async () => {
    const { createPinia, setActivePinia } = await import('pinia')
    const { useSettings } = await import('../src/stores/settings')
    const { chatProjects } = await import('../src/app/chatProjects')
    setActivePinia(createPinia())
    useSettings().data = { app: { 'chat.projects': [project('a'), project('b')], 'chat.projectMembers': { s1: 'a', s2: 'a', s3: 'b', s4: 'gone' } } }
    expect(chatProjects.index()).toEqual([
      { id: 'a', name: 'a', chats: ['s1', 's2'] },
      { id: 'b', name: 'b', chats: ['s3'] },
    ])
  })
})
