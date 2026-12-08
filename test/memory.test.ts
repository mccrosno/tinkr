import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { formatMemory, MEMORY_LIMITS, parseMemory, type MemoryMeta } from '../shared/memory'
import { useMemory } from '../src/stores/memory'
import { useSettings } from '../src/stores/settings'
import { useWorkspace } from '../src/stores/workspace'
import { FakeFs } from './fakeFs'

const file = (title: string, over: Partial<MemoryMeta & { body: string }> = {}) =>
  formatMemory({ title, description: `about ${title}`, agent: 'claude', created: '2026-01-01T00:00:00.000Z', updated: '2026-01-02T00:00:00.000Z', chat: 'c1', outside: false, body: `${title} body`, ...over })
const project = (path: string, name: string) => JSON.stringify({ path, name })

const M = '/cfg/memory'
let fs: FakeFs

async function setUp(tree: Record<string, string | null>, root: string | null = '/work/app') {
  fs = new FakeFs({ '/cfg/settings.json': '{}', ...tree })
  const ws = useWorkspace()
  ws.fs = fs
  ws.root = root
  await useSettings().load(fs, '/cfg/settings.json')
  const memory = useMemory()
  memory.system.ignoreCase = false
  memory.system.homeDir = async () => '/home/me'
  memory.system.folderExists = async (path) => path !== '/work/gone'
  await memory.open()
  return memory
}

const standard = {
  [`${M}/global/style.md`]: file('Style'),
  [`${M}/global/newer.md`]: file('Newer', { updated: '2026-03-01T00:00:00.000Z' }),
  [`${M}/projects/app-1/project.json`]: project('/work/app', 'app'),
  [`${M}/projects/app-1/build.md`]: file('Build'),
  [`${M}/projects/gone-2/project.json`]: project('/work/gone', 'gone'),
  [`${M}/projects/gone-2/build.md`]: file('Old build'),
  [`${M}/projects/gone-2/notes.md`]: file('Notes'),
}

const titles = (memory: ReturnType<typeof useMemory>) => memory.groups.map((g) => [g.kind, g.entries.map((e) => e.title)])

beforeEach(() => setActivePinia(createPinia()))

describe('listing', () => {
  test('groups global, the open project, then other projects, newest first', async () => {
    const memory = await setUp(standard)
    expect(titles(memory)).toEqual([
      ['global', ['Newer', 'Style']],
      ['open', ['Build']],
      ['other', ['Notes', 'Old build']],
    ])
    expect(memory.groups[2]).toMatchObject({ label: 'gone', projectPath: '/work/gone', missing: true })
  })

  test('skips temp files, damaged files and names that are not ids', async () => {
    const memory = await setUp({
      [`${M}/global/ok.md`]: file('Ok'),
      [`${M}/global/ok.md.tmp`]: file('Temp'),
      [`${M}/global/.ok.md`]: file('Hidden'),
      [`${M}/global/Bad Name.md`]: file('Bad'),
      [`${M}/global/damaged.md`]: 'no frontmatter here',
    })
    expect(memory.groups[0].entries.map((e) => e.title)).toEqual(['Ok'])
  })

  test('with nothing saved there are empty groups for global and the open folder', async () => {
    const memory = await setUp({})
    expect(titles(memory)).toEqual([['global', []], ['open', []]])
  })

  test('without a folder open every project is another project', async () => {
    const memory = await setUp(standard, null)
    expect(memory.groups.map((g) => g.kind)).toEqual(['global', 'other', 'other'])
  })

  test('the home folder is not a project', async () => {
    const memory = await setUp(standard, '/home/me')
    expect(memory.project).toBeNull()
    expect(memory.groups.map((g) => g.kind)).toEqual(['global', 'other', 'other'])
  })

  test('on macOS project paths match whatever their case', async () => {
    const memory = await setUp(standard, '/Work/App')
    expect(memory.groups[1].entries).toHaveLength(0)
    memory.system.ignoreCase = true
    await memory.refresh()
    expect(memory.groups[1].entries.map((e) => e.title)).toEqual(['Build'])
  })

  test('follows changes to the folder', async () => {
    const memory = await setUp(standard)
    fs.externalWrite(`${M}/global/added.md`, file('Added'))
    await Bun.sleep(5)
    expect(memory.groups[0].entries.map((e) => e.title)).toContain('Added')
  })
})

describe('editing', () => {
  test('changes the three fields and `updated`, and keeps the rest', async () => {
    const memory = await setUp({ [`${M}/global/style.md`]: file('Style', { outside: true }) })
    await memory.save(memory.groups[0].entries[0], { title: ' New\ntitle ', description: 'new', body: 'new body\n' })
    const saved = parseMemory('style', fs.files.get(`${M}/global/style.md`)!)!
    expect(saved).toMatchObject({ title: 'New title', description: 'new', body: 'new body', agent: 'claude', chat: 'c1', outside: true, created: '2026-01-01T00:00:00.000Z' })
    expect(saved.updated > '2026-01-02T00:00:00.000Z').toBe(true)
    expect(memory.groups[0].entries[0].title).toBe('New title')
  })

  test('refuses an empty title and text over the limit', async () => {
    const memory = await setUp(standard)
    const entry = memory.groups[0].entries[0]
    expect(memory.save(entry, { title: ' ', description: '', body: 'x' })).rejects.toThrow('title')
    expect(memory.save(entry, { title: 't', description: '', body: 'x'.repeat(MEMORY_LIMITS.body + 1) })).rejects.toThrow('characters')
    expect(fs.writes).toEqual([])
  })

  test('refuses to write over a change made meanwhile', async () => {
    const memory = await setUp(standard)
    const entry = memory.groups[1].entries[0]
    fs.put(entry.path, file('Build', { body: 'the agent wrote this', updated: '2026-04-01T00:00:00.000Z' }))
    await expect(memory.save(entry, { title: 'Mine', description: '', body: 'mine' })).rejects.toThrow('changed')
    expect(fs.files.get(entry.path)).toContain('the agent wrote this')
  })

  test('delete removes the file', async () => {
    const memory = await setUp(standard)
    await memory.remove(memory.groups[1].entries[0])
    expect(fs.files.has(`${M}/projects/app-1/build.md`)).toBe(false)
    expect(memory.groups[1].entries).toEqual([])
  })
})

describe('moving to the open project', () => {
  test('points the folder at it when it has no memory folder', async () => {
    const memory = await setUp(standard, '/work/renamed')
    await memory.moveToOpenProject(`${M}/projects/gone-2`)
    expect(JSON.parse(fs.files.get(`${M}/projects/gone-2/project.json`)!)).toEqual({ path: '/work/renamed', name: 'renamed' })
    expect(memory.groups[1].entries).toHaveLength(2)
  })

  test('otherwise moves the files, renaming any that would overwrite one', async () => {
    const memory = await setUp(standard)
    await memory.moveToOpenProject(`${M}/projects/gone-2`)
    expect(memory.groups[1].entries.map((e) => e.id).sort()).toEqual(['build', 'build-2', 'notes'])
    expect(fs.files.get(`${M}/projects/app-1/build.md`)).toContain('Build body')
    expect(fs.files.get(`${M}/projects/app-1/build-2.md`)).toContain('Old build body')
    expect([...fs.files.keys()].filter((p) => p.startsWith(`${M}/projects/gone-2/`))).toEqual([])
    expect(memory.groups.map((g) => g.kind)).toEqual(['global', 'open'])
  })
})

describe("a chat project's memories", () => {
  const C = `${M}/chat-projects`
  const tree = {
    ...standard,
    [`${C}/art/palette.md`]: file('Palette', { updated: '2026-02-01T00:00:00.000Z' }),
    [`${C}/art/older.md`]: file('Older'),
    [`${C}/art/notes.txt`]: 'not a memory',
    [`${C}/art/damaged.md`]: 'no frontmatter',
    [`${C}/music/score.md`]: file('Score'),
  }

  test('listed newest first, with their scope, and only that project’s', async () => {
    const memory = await setUp(tree)
    const art = await memory.listChatProjectMemories('art')
    expect(art.map((e) => [e.title, e.scope])).toEqual([['Palette', 'chat-project'], ['Older', 'chat-project']])
    expect(art[0]).toMatchObject({ dir: `${C}/art`, path: `${C}/art/palette.md` })
    expect((await memory.listChatProjectMemories('music')).map((e) => e.title)).toEqual(['Score'])
    expect(await memory.listChatProjectMemories('empty')).toEqual([])
  })

  test('read one, and nothing for a bad id', async () => {
    const memory = await setUp(tree)
    expect(await memory.readChatProjectMemory('art', 'palette')).toMatchObject({ title: 'Palette', scope: 'chat-project', path: `${C}/art/palette.md` })
    expect(await memory.readChatProjectMemory('art', 'missing')).toBeNull()
    expect(await memory.readChatProjectMemory('art', 'damaged')).toBeNull()
    expect(await memory.readChatProjectMemory('music', 'palette')).toBeNull()
  })

  test('ids are checked, so nothing outside the project’s folder can be named', async () => {
    const memory = await setUp(tree)
    for (const bad of ['../projects/app-1', '..', 'Art', '', 'a/b']) {
      expect(memory.chatProjectMemoryDir(bad)).toBeNull()
      expect(await memory.listChatProjectMemories(bad)).toEqual([])
      expect(await memory.readChatProjectMemory(bad, 'build')).toBeNull()
      await expect(memory.deleteChatProjectMemory(bad, 'build')).rejects.toThrow()
    }
    for (const bad of ['../../global/style', '../music/score', 'A']) {
      expect(await memory.readChatProjectMemory('art', bad)).toBeNull()
      await expect(memory.deleteChatProjectMemory('art', bad)).rejects.toThrow()
    }
    expect(await fs.readText(`${M}/global/style.md`)).toContain('Style')
    expect(await fs.readText(`${C}/music/score.md`)).toContain('Score')
  })

  test('deleting one leaves the rest', async () => {
    const memory = await setUp(tree)
    await memory.deleteChatProjectMemory('art', 'older')
    expect((await memory.listChatProjectMemories('art')).map((e) => e.title)).toEqual(['Palette'])
  })

  test('Settings, Memory is unchanged by them', async () => {
    const memory = await setUp(tree)
    expect(titles(memory)).toEqual([
      ['global', ['Newer', 'Style']],
      ['open', ['Build']],
      ['other', ['Notes', 'Old build']],
    ])
  })
})
