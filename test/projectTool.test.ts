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
const renamed: string[] = []
let onDisk: Record<string, string[]> = {}
let inHome: Record<string, string[]> = {}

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
  renameFile: async (id, name, to, inFolder) => {
    renamed.push(`${id}/${name}->${to}${inFolder ? ' (folder)' : ''}`)
    projects = projects.map((p) => (p.id === id && !inFolder ? { ...p, files: p.files.map((x) => (x === name ? to : x)) } : p))
  },
  // What is "on disk" is `onDisk`; the saved list is brought into line with it, as the real one does.
  syncFiles: async (id) => {
    const names = onDisk[id]
    if (names) projects = projects.map((p) => (p.id === id ? { ...p, files: [...names].sort() } : p))
    return projects.find((p) => p.id === id)?.files ?? []
  },
  folderFiles: async (id) => inHome[id] ?? [],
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
  projects = [make('atlas', { name: 'Atlas', about: 'A game.' }), make('work', { name: 'Work', about: 'secret' })]
  members = { me: 'atlas', other: 'work' }
  files.clear()
  written.length = 0
  moved.length = 0
  renamed.length = 0
  onDisk = {}
  inHome = {}
})

describe('list_projects', () => {
  test('gives the About of the chat’s own project only', async () => {
    const list = JSON.parse((await listProjects(deps())).text)
    expect(list[0]).toMatchObject({ id: 'atlas', thisChat: true, about: 'A game.', chatCount: 1 })
    expect(list[1]).toEqual({ id: 'work', name: 'Work', aboutCharacters: 6, folders: [], files: [], chatCount: 1, chats: [{ id: 'other', title: 'chat other' }] })
  })

  test('lists each project’s chats by id and title, so they can be renamed, nested or moved', async () => {
    members = { a: 'atlas', b: 'atlas', c: 'work', loose: 'gone' }
    const list = JSON.parse((await listProjects(deps())).text)
    expect(list[0].chats).toEqual([{ id: 'a', title: 'chat a' }, { id: 'b', title: 'chat b' }])
    expect(list[0].chatCount).toBe(2)
    expect(list[1].chats).toEqual([{ id: 'c', title: 'chat c' }])
  })

  test('files are what is on disk now: a file renamed outside Tinkr shows its new name', async () => {
    projects = [make('atlas', { name: 'Atlas', files: ['old.md', 'keep.md'] })]
    onDisk = { atlas: ['keep.md', 'new.md'] }
    const list = JSON.parse((await listProjects(deps())).text)
    expect(list[0].files).toEqual(['keep.md', 'new.md'])
    expect(projects[0]!.files).toEqual(['keep.md', 'new.md']) // the saved list is brought into line too
  })

  test('a project folder’s own files are listed apart from the added ones', async () => {
    projects = [make('atlas', { name: 'Atlas', home: 'C:\\Atlas' })]
    inHome = { atlas: ['design.md', 'notes.md'] }
    const list = JSON.parse((await listProjects(deps())).text)
    expect(list[0]).toMatchObject({ projectFolder: 'C:\\Atlas', projectFolderFiles: ['design.md', 'notes.md'], files: [] })
  })

  test('says so when there are none', async () => {
    projects = []
    expect((await listProjects(deps())).text).toContain('no chat projects yet')
  })
})

describe('change_project: the About', () => {
  test('replacing shows the user the new text, and sets it', async () => {
    const ask = { op: 'set_about', project: 'Atlas', text: 'A roguelike.\r\n' } as const
    expect((await checkProject(ask, deps())).text).toContain('Replace the About of "Atlas"')
    expect((await checkProject(ask, deps())).text).toContain('A roguelike.')
    expect(await changeProject(ask, deps())).toMatchObject({ isError: false })
    expect(projects[0]!.about).toBe('A roguelike.')
  })

  test('appending keeps what is there, with a blank line between', async () => {
    await changeProject({ op: 'append_about', project: 'atlas', text: 'Made in Godot.' }, deps())
    expect(projects[0]!.about).toBe('A game.\n\nMade in Godot.')
  })

  test('appending to an empty About does not start with blank lines', async () => {
    projects[0]!.about = ''
    await changeProject({ op: 'append_about', project: 'atlas', text: 'Hi.' }, deps())
    expect(projects[0]!.about).toBe('Hi.')
  })

  test('too long is refused, not cut off, and nothing changes', async () => {
    const long = 'x'.repeat(CHAT_PROJECT_LIMITS.about)
    const r = await checkProject({ op: 'append_about', project: 'atlas', text: long }, deps())
    expect(r.isError).toBe(true)
    expect(r.text).toContain(`at most ${CHAT_PROJECT_LIMITS.about}`)
    expect(projects[0]!.about).toBe('A game.')
  })

  test('no text, or a project that is not there, is refused', async () => {
    expect((await checkProject({ op: 'set_about', project: 'atlas' }, deps())).isError).toBe(true)
    expect((await checkProject({ op: 'set_about', project: 'nope', text: 'x' }, deps())).text).toContain('There is no project "nope"')
    expect((await checkProject({ op: 'set_about', text: 'x' }, deps())).isError).toBe(true)
  })

  test('two projects with the same name need the id', async () => {
    projects.push(make('atlas-2', { name: 'ATLAS' }))
    expect((await checkProject({ op: 'set_about', project: 'atlas', text: 'x' }, deps())).isError).toBe(false) // an id wins
    expect((await checkProject({ op: 'set_about', project: 'ATLAS', text: 'x' }, deps())).text).toContain('Several projects')
  })
})

describe('change_project: rename_file', () => {
  const ask = { op: 'rename_file' as const, project: 'atlas', file: 'spec.md', newName: 'design.md' }

  test('an added file: asks about the rename, then does it', async () => {
    projects = [make('atlas', { name: 'Atlas', files: ['spec.md'] })]
    expect((await checkProject(ask, deps())).text).toBe('Rename the file "spec.md" in "Atlas" to "design.md"')
    expect(await changeProject(ask, deps())).toMatchObject({ isError: false, text: 'Renamed to "design.md".' })
    expect(renamed).toEqual(['atlas/spec.md->design.md'])
    expect(projects[0]!.files).toEqual(['design.md'])
  })

  test('a file renamed on disk is found by its new name, not the old one', async () => {
    projects = [make('atlas', { name: 'Atlas', files: ['spec.md'] })]
    onDisk = { atlas: ['plan.md'] }
    expect((await checkProject(ask, deps())).isError).toBe(true) // spec.md is gone
    expect((await changeProject({ ...ask, file: 'plan.md' }, deps())).isError).toBe(false)
    expect(renamed).toEqual(['atlas/plan.md->design.md'])
  })

  test('a file in the project folder, and one in its gallery', async () => {
    projects = [make('atlas', { name: 'Atlas', home: 'C:\\Atlas' })]
    files.set('C:\\Atlas\\spec.md', { size: 5 })
    files.set('C:\\Atlas\\gallery\\map.png', { size: 5 })
    expect((await checkProject(ask, deps())).text).toContain('Rename the file C:\\Atlas\\spec.md in the project folder of "Atlas" to "design.md"')
    await changeProject(ask, deps())
    await changeProject({ ...ask, file: 'gallery/map.png', newName: 'world.png' }, deps())
    expect(renamed).toEqual(['atlas/spec.md->design.md (folder)', 'atlas/gallery/map.png->world.png (folder)'])
  })

  test('never over another file, and the name is a name only', async () => {
    projects = [make('atlas', { name: 'Atlas', files: ['spec.md', 'Design.md'] })]
    expect((await checkProject(ask, deps())).text).toContain('already has a file named "design.md"')
    for (const bad of ['a/b.md', 'a\\b.md', '..', 'x:y', 'what?.md', 'a'.repeat(121)]) {
      expect((await checkProject({ ...ask, newName: bad }, deps())).isError).toBe(true)
    }
    expect((await checkProject({ ...ask, newName: 'spec.md' }, deps())).text).toContain('already called')
    projects = [make('atlas', { name: 'Atlas', home: 'C:\\Atlas' })]
    files.set('C:\\Atlas\\spec.md', { size: 5 })
    files.set('C:\\Atlas\\design.md', { size: 5 })
    expect((await checkProject(ask, deps())).text).toContain('already has a file named "design.md"')
    expect(renamed).toEqual([])
  })

  test('missing pieces and unknown files are refused', async () => {
    projects = [make('atlas', { name: 'Atlas', files: ['spec.md'] })]
    expect((await checkProject({ ...ask, file: undefined }, deps())).isError).toBe(true)
    expect((await checkProject({ ...ask, newName: undefined }, deps())).isError).toBe(true)
    expect((await checkProject({ ...ask, file: 'ghost.md' }, deps())).text).toContain('doesn’t have a file named "ghost.md"')
    expect((await checkProject({ ...ask, project: 'nope' }, deps())).isError).toBe(true)
    // A path that climbs out of the folder is no file of the project.
    projects = [make('atlas', { name: 'Atlas', home: 'C:\\Atlas' })]
    expect((await checkProject({ ...ask, file: '../secret.md' }, deps())).isError).toBe(true)
  })

  test('remove_file also goes by what is on disk', async () => {
    projects = [make('atlas', { name: 'Atlas', files: ['old.md'] })]
    onDisk = { atlas: ['new.md'] }
    expect((await checkProject({ op: 'remove_file', project: 'atlas', file: 'old.md' }, deps())).isError).toBe(true)
    expect((await checkProject({ op: 'remove_file', project: 'atlas', file: 'new.md' }, deps())).isError).toBe(false)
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
    const r = await checkProject({ op: 'delete', project: 'atlas' }, deps())
    expect(r.text).toBe('Delete the project "Atlas". Its 1 chat and 0 folders stay; its memories and its 0 added files are deleted')
    await changeProject({ op: 'delete', project: 'atlas' }, deps())
    expect(projects.map((p) => p.id)).toEqual(['work'])
  })

  test('a folder must exist, and says if it is leaving another project', async () => {
    expect((await checkProject({ op: 'add_folder', project: 'atlas', folder: 'C:\\nope' }, deps())).isError).toBe(true)
    files.set('C:\\game', { size: 0, dir: true })
    files.set('C:\\a.txt', { size: 3 })
    expect((await checkProject({ op: 'add_folder', project: 'atlas', folder: 'C:\\a.txt' }, deps())).isError).toBe(true)
    projects[1]!.folders = ['C:\\game']
    expect((await checkProject({ op: 'add_folder', project: 'atlas', folder: 'C:\\game' }, deps())).text).toContain('it leaves "Work"')
    await changeProject({ op: 'add_folder', project: 'atlas', folder: 'C:\\game' }, deps())
    expect(projects.map((p) => p.folders)).toEqual([['C:\\game'], []])
    expect((await checkProject({ op: 'remove_folder', project: 'work', folder: 'C:\\game' }, deps())).isError).toBe(true)
  })

  test('a file is copied in by its name, and only if it exists and is small enough', async () => {
    files.set('C:\\notes\\spec.md', { size: 100 })
    files.set('C:\\big.bin', { size: 21 * 1024 * 1024 })
    await changeProject({ op: 'add_file', project: 'atlas', path: 'C:\\notes\\spec.md' }, deps())
    expect(written).toEqual(['atlas/spec.md'])
    expect((await checkProject({ op: 'add_file', project: 'atlas', path: 'C:\\big.bin' }, deps())).text).toContain('21 MB')
    expect((await checkProject({ op: 'add_file', project: 'atlas', path: 'C:\\none' }, deps())).isError).toBe(true)
    expect((await checkProject({ op: 'remove_file', project: 'atlas', file: 'ghost.md' }, deps())).isError).toBe(true)
  })

  test('several files are shown together and all copied', async () => {
    for (const path of ['C:\\a.png', 'C:\\b.png']) files.set(path, { size: 10 })
    const paths = ['C:\\a.png', 'C:\\b.png', 'C:\\a.png']
    expect((await checkProject({ op: 'add_file', project: 'atlas', paths }, deps())).text).toBe('Copy 2 files into "Atlas":\n\nC:\\a.png\nC:\\b.png')
    expect((await changeProject({ op: 'add_file', project: 'atlas', paths }, deps())).text).toBe('Added a.png, b.png.')
    expect(written).toEqual(['atlas/a.png', 'atlas/b.png'])
  })

  test('one bad file refuses the lot, and there is a limit', async () => {
    files.set('C:\\a.png', { size: 10 })
    const missing = await changeProject({ op: 'add_file', project: 'atlas', paths: ['C:\\a.png', 'C:\\none'] }, deps())
    expect(missing.isError).toBe(true)
    expect(missing.text).toContain('C:\\none')
    const many = Array.from({ length: CHAT_PROJECT_LIMITS.addAtOnce + 1 }, (_, i) => `C:\\${i}`)
    expect((await checkProject({ op: 'add_file', project: 'atlas', paths: many }, deps())).text).toContain('at most 20')
    expect(written).toEqual([])
  })

  test('if copying stops part way, it says what was added', async () => {
    for (const path of ['C:\\a.png', 'C:\\b.png']) files.set(path, { size: 10 })
    const broken = { ...deps(), files: { ...fs, readFile: async (path: string) => { if (path.endsWith('b.png')) throw new Error('locked'); return new Uint8Array() } } }
    const r = await changeProject({ op: 'add_file', project: 'atlas', paths: ['C:\\a.png', 'C:\\b.png'] }, broken)
    expect(r.isError).toBe(true)
    expect(r.text).toContain('only 1 of 2 files were added (a.png)')
  })

  test('moving a chat names it and where it goes, and out of every project with ""', async () => {
    expect((await checkProject({ op: 'move_chat', project: 'work', chatId: 'me' }, deps())).text).toBe('Move the chat "chat me" into the project "Work" (from "Atlas"), with the chats nested under it')
    await changeProject({ op: 'move_chat', project: 'work', chatId: 'me' }, deps())
    await changeProject({ op: 'move_chat', project: '', chatId: 'other' }, deps())
    expect(moved).toEqual([['me', 'work'], ['other', null]])
  })

  test('moving a chat refuses the pointless and the unknown', async () => {
    expect((await checkProject({ op: 'move_chat', project: 'atlas', chatId: 'me' }, deps())).text).toContain('already in')
    projects.push(make('lone'))
    delete members.other
    expect((await checkProject({ op: 'move_chat', project: '', chatId: 'other' }, deps())).text).toContain('in no project')
    expect((await checkProject({ op: 'move_chat', project: 'work', chatId: 'ghost' }, deps())).text).toContain('no saved chat')
    // Without chat_id it is the asking chat, which needs a saved session.
    expect((await checkProject({ op: 'move_chat', project: 'work' }, deps(null))).text).toContain('no saved session')
  })
})
