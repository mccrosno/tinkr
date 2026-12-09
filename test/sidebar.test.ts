import { describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { chatMenu, deleteQuestion } from '../src/chat/rowMenu'
import { usePlugins } from '../src/stores/plugins'
import { useWorkspace } from '../src/stores/workspace'
import { artSvg, ICON_ART } from '../src/workspace/fileIconArt'
import { builtInFile, iconOf, resolveFileIcons } from '../src/workspace/fileIcons'
import { parentOf } from '../src/workspace/fs'
import { nameProblem, targetFolder } from '../src/workspace/newEntry'
import { FakeFs, FakeHost } from './fakeFs'

describe('chat row menu', () => {
  const none = { pin() {}, rename() {}, remove() {} }

  test('pin or unpin, and a running chat can be deleted (it is stopped first)', () => {
    expect(chatMenu({ pinned: false, running: false }, none).map((i) => i.label)).toEqual(['Pin to the top', 'Rename', 'Delete…'])
    const running = chatMenu({ pinned: true, running: true }, none)
    expect(running[0].label).toBe('Unpin')
    expect(running[2].disabled).toBeUndefined()
  })

  test('the delete question counts nested chats at every depth', () => {
    const links = { child: 'root', grandchild: 'child', other: 'elsewhere' }
    expect(deleteQuestion(links, 'root', 'A').choices?.map((c) => c.label)).toEqual(['Keep the 2 chats inside, moved up a level', 'Delete the 2 chats inside too'])
    expect(deleteQuestion(links, 'child', 'B').choices?.[0].label).toBe('Keep the chat inside, moved up a level')
    expect(deleteQuestion(links, 'grandchild', 'C').choices).toBeUndefined()
  })
})

describe('file icons', () => {
  const set = (def: Parameters<typeof resolveFileIcons>[0]) => resolveFileIcons(def, (p) => `url:${p}`, () => {})

  test("Tinkr's own differ by type and by open folder", () => {
    expect(iconOf('a.ts', false, false, [])).not.toEqual(iconOf('a.rs', false, false, []))
    expect(iconOf('.gitignore', false, false, [])).not.toEqual(iconOf('a.unknown', false, false, []))
    expect(iconOf('misc', true, true, [])).not.toEqual(iconOf('misc', true, false, []))
  })

  test('a plugin replaces by name, longest extension and folder, newest first', () => {
    const old = set({ extensions: { ts: 'M1 1', 'd.ts': 'M2 2' }, files: { 'Package.json': 'M3 3' }, folders: { src: { closed: 'M4 4', open: 'a.svg' } } })
    const newer = set({ extensions: { '.ts': 'M5 5' }, file: 'M6 6' })
    const of = (name: string, dir = false, open = false) => iconOf(name, dir, open, [old, newer])
    expect(of('x.d.ts')).toEqual({ path: 'M2 2' })
    expect(of('x.ts')).toEqual({ path: 'M5 5' })
    expect(of('package.JSON')).toEqual({ path: 'M3 3' })
    expect(of('SRC', true)).toEqual({ path: 'M4 4' })
    expect(of('src', true, true)).toEqual({ url: 'url:a.svg' })
    expect(of('x.unknown')).toEqual({ path: 'M6 6' })
    // The plain `file` doesn't replace an icon Tinkr has for the type.
    expect(of('x.rs')).toEqual(iconOf('x.rs', false, false, []))
  })

  test("colored icons are pictures, and only the plugin's own SVG", () => {
    const warnings: string[] = []
    const colored = resolveFileIcons(
      {
        extensions: { a: { image: '<svg onload="x()"></svg>' }, b: { image: 'i/b.svg' }, c: { image: 'https://example.com/c.svg' }, d: { image: 'x.png' } },
        folders: { src: { image: 'i/src.svg' } },
      },
      (p) => `url:${p}`,
      (m) => warnings.push(m),
    )
    expect(iconOf('x.a', false, false, [colored])).toEqual({ image: expect.stringMatching(/^data:image\/svg\+xml,%3Csvg/) })
    expect(iconOf('x.b', false, false, [colored])).toEqual({ image: 'url:i/b.svg' })
    expect(iconOf('src', true, true, [colored])).toEqual({ image: 'url:i/src.svg' })
    expect(colored.extensions.size).toBe(2)
    expect(warnings).toHaveLength(2)
  })

  test('common names get their own icon', () => {
    const cases = { 'App.vue': 'vue', 'a.test.ts': 'test', 'a.d.ts': 'typescript', 'package.json': 'npm', 'tsconfig.node.json': 'tsconfig', 'vite.config.ts': 'vite', '.env.local': 'env', Dockerfile: 'docker', 'README.md': 'readme', 'Cargo.toml': 'rust', 'x.pl': 'code' }
    for (const [name, id] of Object.entries(cases)) expect(`${name} ${builtInFile(name.toLowerCase())}`).toBe(`${name} ${id}`)
    expect(builtInFile('x.qqq')).toBeNull()
  })

  test('every icon is whole SVG', () => {
    for (const id of Object.keys(ICON_ART) as (keyof typeof ICON_ART)[]) {
      const svg = artSvg(id)
      expect(`${id} ${/undefined|NaN/.test(svg)}`).toBe(`${id} false`)
      const opened = [...svg.matchAll(/<\w+[^>]*?(\/?)>/g)].filter((m) => !m[1]).length
      expect(`${id} ${opened}`).toBe(`${id} ${[...svg.matchAll(/<\/\w+>/g)].length}`)
      for (const [, d] of svg.matchAll(/ d="([^"]*)"/g)) {
        expect(d).toMatch(/^M[\d\s.+-]/)
        expect(d).toMatch(/^[MmLlHhVvCcSsQqTtAaZz\d\s.,-]+$/)
      }
    }
  })

  test('each folder name has one mark, and each mark is its own', () => {
    const folders = Object.values(ICON_ART).flatMap((art) => ('folders' in art ? [art] : []))
    const names = folders.flatMap((art) => art.folders.split(' '))
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([])
    expect(new Set(folders.map((art) => art.body)).size).toBe(folders.length)
  })

  test('a registration goes away when disposed', () => {
    setActivePinia(createPinia())
    const registry = usePlugins()
    const handle = registry.registerFileIcons('p', { extensions: { ts: 'M1 1', js: 'nonsense' } }, (p) => p)
    expect(registry.fileIcons[0].extensions.size).toBe(1)
    handle.dispose()
    expect(registry.fileIcons).toHaveLength(0)
  })
})

describe('new files and folders', () => {
  test('names that would leave the folder or overwrite are refused', () => {
    for (const bad of ['', '  ', '.', '..', '../a', 'a/b', 'a\\b', 'README.MD', 'node_modules']) {
      expect(nameProblem(bad, ['readme.md'], false)).not.toBeNull()
    }
    for (const bad of ['a:b', 'con.txt', 'a.', 'what?']) expect(nameProblem(bad, [], true)).not.toBeNull()
    expect(nameProblem('.env', [], true)).toBeNull()
  })

  test('where it goes', () => {
    expect(targetFolder('/p', null, parentOf)).toBe('/p')
    expect(targetFolder('/p', { path: '/p/src', isDir: true }, parentOf)).toBe('/p/src')
    expect(targetFolder('/p', { path: '/p/src/a.ts', isDir: false }, parentOf)).toBe('/p/src')
  })

  test('made on disk, and nothing overwritten', async () => {
    setActivePinia(createPinia())
    const fs = new FakeFs({ '/p/a.txt': 'keep' })
    const ws = useWorkspace()
    ws.configure({ fs, host: new FakeHost(fs) })
    await ws.openFolder('/p')
    expect(await ws.createEntry('/p', 'sub', true)).toBe('/p/sub')
    expect(await ws.createEntry('/p/sub', 'b.ts', false)).toBe('/p/sub/b.ts')
    expect(ws.rows.map((r) => r.entry.name)).toContain('sub')
    await expect(ws.createEntry('/p', 'a.txt', false)).rejects.toThrow('already exists')
    await expect(ws.createEntry('/p', '../x', false)).rejects.toThrow()
    expect(fs.files.get('/p/a.txt')).toBe('keep')
  })
})
