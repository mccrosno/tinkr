import { beforeEach, describe, expect, test } from 'bun:test'
import { CHAT_PROJECT_LIMITS } from '../shared/chatProject'
import type { ChatProject } from '../src/chat/projects'
import { changeProject, checkProject, listProjects, type ProjectFiles, type ProjectStoreLike } from '../src/app/projectTool'

// Not the settings store or Tauri's file system: stand-ins that are given to the tool.
let projects: ChatProject[] = []
let members: Record<string, string> = {}
const files = new Map<string, { size: number; dir?: boolean }>()
const written: string[] = []
const moved: [string, string | null][] = []

const make = (id: string, over: Partial<ChatProject> = {}): ChatProject => ({ id, name: id, about: '', folders: [], files: [], home: '', closed: false, created: 0, ...over })

const store: ProjectStoreLike = {
  all: () => projects,
  get: (id) => projects.find((p) => p.id === id),
  members: () => members,
  of: (s) => (s && members[s] && projects.some((p) => p.id === members[s]) ? members[s]! : null),
  create(name) {
    if (projects.length >= CHAT_PROJECT_LIMITS.projects) return null
    const made = { ...make(name.toLowerCase()), name }
    projects = [...projects, made]
    return made
  },
  change(id, c) { projects = projects.map((p) => (p.id === id ? { ...p, ...c } : p)) },
  delete: async (id) => { projects = projects.filter((p) => p.id !== id) },
  addFolder(id, f) { projects = projects.map((p) => ({ ...p, folders: p.id === id ? [...p.folders, f] : p.folders.filter((x) => x !== f) })) },
  removeFolder(id, f) { projects = projects.map((p) => (p.id === id ? { ...p, folders: p.folders.filter((x) => x !== f) } : p)) },
  addFile: async (id, name) => { written.push(`${id}/${name}`) },
  removeFile: async (id, name) => { projects = projects.map((p) => (p.id === id ? { ...p, files: p.files.filter((x) => x !== name) } : p)) },
}

const fs: ProjectFiles = {
  stat: async (path) => {
    const f = files.get(path)
    return f ? { isDirectory: !!f.dir, isFile: !f.dir, size: f.size } : null
  },
  readFile: async () => new Uint8Array(),
}

const deps = (asking: string | null = 'me') => ({
  projects: store,
  files: fs,
  asking,
  findChat: (n: string) => (n === 'other' || n === 'me' ? n : undefined),
  titleOf: (id: string) => `chat ${id}`,
  moveToProject: (id: string, p: string | null) => { moved.push([id, p]) },
})

beforeEach(() => {
  projects = [make('lutrosis', { name: 'Lutrosis', about: 'A game.' }), make('work', { name: 'Work', about: 'secret' })]
  members = { me: 'lutrosis', other: 'work' }
  files.clear()
  written.length = 0
  moved.length = 0
})

describe('list_projects', () => {
  test('gives the About of the chat’s own project only', () => {
    const list = JSON.parse(listProjects(deps()).text)
    expect(list[0]).toMatchObject({ id: 'lutrosis', thisChat: true, about: 'A game.', chats: 1 })
    expect(list[1]).toEqual({ id: 'work', name: 'Work', aboutCharacters: 6, folders: [], files: [], chats: 1 })
  })

  test('says so when there are none', () => {
    projects = []
    expect(listProjects(deps()).text).toContain('no chat projects yet')
  })
})

describe('change_project: the About', () => {
  test('replacing shows the user the new text, and sets it', async () => {
    const ask = { op: 'set_about', project: 'Lutrosis', text: 'A roguelike.\r\n' } as const
    expect((await checkProject(ask, deps())).text).toContain('Replace the About of "Lutrosis"')
    expect((await checkProject(ask, deps())).text).toContain('A roguelike.')
    expect(await changeProject(ask, deps())).toMatchObject({ isError: false })
    expect(projects[0]!.about).toBe('A roguelike.')
  })

  test('appending keeps what is there, with a blank line between', async () => {
    await changeProject({ op: 'append_about', project: 'lutrosis', text: 'Made in Godot.' }, deps())
    expect(projects[0]!.about).toBe('A game.\n\nMade in Godot.')
  })

  test('appending to an empty About does not start with blank lines', async () => {
    projects[0]!.about = ''
    await changeProject({ op: 'append_about', project: 'lutrosis', text: 'Hi.' }, deps())
    expect(projects[0]!.about).toBe('Hi.')
  })

  test('too long is refused, not cut off, and nothing changes', async () => {
    const long = 'x'.repeat(CHAT_PROJECT_LIMITS.about)
    const r = await checkProject({ op: 'append_about', project: 'lutrosis', text: long }, deps())
    expect(r.isError).toBe(true)
    expect(r.text).toContain(`at most ${CHAT_PROJECT_LIMITS.about}`)
    expect(projects[0]!.about).toBe('A game.')
  })

  test('no text, or a project that is not there, is refused', async () => {
    expect((await checkProject({ op: 'set_about', project: 'lutrosis' }, deps())).isError).toBe(true)
    expect((await checkProject({ op: 'set_about', project: 'nope', text: 'x' }, deps())).text).toContain('There is no project "nope"')
    expect((await checkProject({ op: 'set_about', text: 'x' }, deps())).isError).toBe(true)
  })

  test('two projects with the same name need the id', async () => {
    projects.push(make('lutrosis-2', { name: 'LUTROSIS' }))
    expect((await checkProject({ op: 'set_about', project: 'lutrosis', text: 'x' }, deps())).isError).toBe(false) // an id wins
    expect((await checkProject({ op: 'set_about', project: 'LUTROSIS', text: 'x' }, deps())).text).toContain('Several projects')
  })
})

describe('change_project: the rest', () => {
  test('create, with an About, and rename', async () => {
    expect((await changeProject({ op: 'create', name: 'Pixel', text: 'Art.' }, deps())).text).toContain('Created the project "Pixel"')
    expect(projects.find((p) => p.name === 'Pixel')?.about).toBe('Art.')
    await changeProject({ op: 'rename', project: 'work', name: 'Job' }, deps())
    expect(projects[1]!.name).toBe('Job')
    expect((await checkProject({ op: 'create' }, deps())).isError).toBe(true)
  })

  test('delete says what stays and what goes', async () => {
    const r = await checkProject({ op: 'delete', project: 'lutrosis' }, deps())
    expect(r.text).toBe('Delete the project "Lutrosis". Its 1 chat and 0 folders stay; its memories and its 0 added files are deleted')
    await changeProject({ op: 'delete', project: 'lutrosis' }, deps())
    expect(projects.map((p) => p.id)).toEqual(['work'])
  })

  test('a folder must exist, and says if it is leaving another project', async () => {
    expect((await checkProject({ op: 'add_folder', project: 'lutrosis', folder: 'C:\\nope' }, deps())).isError).toBe(true)
    files.set('C:\\game', { size: 0, dir: true })
    files.set('C:\\a.txt', { size: 3 })
    expect((await checkProject({ op: 'add_folder', project: 'lutrosis', folder: 'C:\\a.txt' }, deps())).isError).toBe(true)
    projects[1]!.folders = ['C:\\game']
    expect((await checkProject({ op: 'add_folder', project: 'lutrosis', folder: 'C:\\game' }, deps())).text).toContain('it leaves "Work"')
    await changeProject({ op: 'add_folder', project: 'lutrosis', folder: 'C:\\game' }, deps())
    expect(projects.map((p) => p.folders)).toEqual([['C:\\game'], []])
    expect((await checkProject({ op: 'remove_folder', project: 'work', folder: 'C:\\game' }, deps())).isError).toBe(true)
  })

  test('a file is copied in by its name, and only if it exists and is small enough', async () => {
    files.set('C:\\notes\\spec.md', { size: 100 })
    files.set('C:\\big.bin', { size: 21 * 1024 * 1024 })
    await changeProject({ op: 'add_file', project: 'lutrosis', path: 'C:\\notes\\spec.md' }, deps())
    expect(written).toEqual(['lutrosis/spec.md'])
    expect((await checkProject({ op: 'add_file', project: 'lutrosis', path: 'C:\\big.bin' }, deps())).text).toContain('21 MB')
    expect((await checkProject({ op: 'add_file', project: 'lutrosis', path: 'C:\\none' }, deps())).isError).toBe(true)
    expect((await checkProject({ op: 'remove_file', project: 'lutrosis', file: 'ghost.md' }, deps())).isError).toBe(true)
  })

  test('several files are shown together and all copied', async () => {
    for (const path of ['C:\\a.png', 'C:\\b.png']) files.set(path, { size: 10 })
    const paths = ['C:\\a.png', 'C:\\b.png', 'C:\\a.png']
    expect((await checkProject({ op: 'add_file', project: 'lutrosis', paths }, deps())).text).toBe('Copy 2 files into "Lutrosis":\n\nC:\\a.png\nC:\\b.png')
    expect((await changeProject({ op: 'add_file', project: 'lutrosis', paths }, deps())).text).toBe('Added a.png, b.png.')
    expect(written).toEqual(['lutrosis/a.png', 'lutrosis/b.png'])
  })

  test('one bad file refuses the lot, and there is a limit', async () => {
    files.set('C:\\a.png', { size: 10 })
    const missing = await changeProject({ op: 'add_file', project: 'lutrosis', paths: ['C:\\a.png', 'C:\\none'] }, deps())
    expect(missing.isError).toBe(true)
    expect(missing.text).toContain('C:\\none')
    const many = Array.from({ length: CHAT_PROJECT_LIMITS.addAtOnce + 1 }, (_, i) => `C:\\${i}`)
    expect((await checkProject({ op: 'add_file', project: 'lutrosis', paths: many }, deps())).text).toContain('at most 20')
    expect(written).toEqual([])
  })

  test('if copying stops part way, it says what was added', async () => {
    for (const path of ['C:\\a.png', 'C:\\b.png']) files.set(path, { size: 10 })
    const broken = { ...deps(), files: { ...fs, readFile: async (path: string) => { if (path.endsWith('b.png')) throw new Error('locked'); return new Uint8Array() } } }
    const r = await changeProject({ op: 'add_file', project: 'lutrosis', paths: ['C:\\a.png', 'C:\\b.png'] }, broken)
    expect(r.isError).toBe(true)
    expect(r.text).toContain('only 1 of 2 files were added (a.png)')
  })

  test('moving a chat names it and where it goes, and out of every project with ""', async () => {
    expect((await checkProject({ op: 'move_chat', project: 'work', chatId: 'me' }, deps())).text).toBe('Move the chat "chat me" into the project "Work" (from "Lutrosis"), with the chats nested under it')
    await changeProject({ op: 'move_chat', project: 'work', chatId: 'me' }, deps())
    await changeProject({ op: 'move_chat', project: '', chatId: 'other' }, deps())
    expect(moved).toEqual([['me', 'work'], ['other', null]])
  })

  test('moving a chat refuses the pointless and the unknown', async () => {
    expect((await checkProject({ op: 'move_chat', project: 'lutrosis', chatId: 'me' }, deps())).text).toContain('already in')
    projects.push(make('lone'))
    delete members.other
    expect((await checkProject({ op: 'move_chat', project: '', chatId: 'other' }, deps())).text).toContain('in no project')
    expect((await checkProject({ op: 'move_chat', project: 'work', chatId: 'ghost' }, deps())).text).toContain('no saved chat')
    // Without chat_id it is the asking chat, which needs a saved session.
    expect((await checkProject({ op: 'move_chat', project: 'work' }, deps(null))).text).toContain('no saved session')
  })
})
