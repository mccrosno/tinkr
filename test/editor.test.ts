import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { MAX_PICTURE_BYTES } from '../src/markup/files'
import { MAX_EDITABLE_BYTES, useEditor } from '../src/stores/editor'
import { useNotifications } from '../src/stores/notifications'
import { useViewer } from '../src/stores/viewer'
import { useWorkspace } from '../src/stores/workspace'
import { FakeFs, FakeHost } from './fakeFs'

let fs: FakeFs
let editor: ReturnType<typeof useEditor>

beforeEach(async () => {
  setActivePinia(createPinia())
  fs = new FakeFs({ '/p/a.ts': 'const a = 1\n', '/p/b.md': '# B\n', '/p/img.png': 'PNG\u0000\u0001', '/p/data.bin': 'BIN\u0000\u0001', '/p/draw.svg': '<svg/>', '/p/big.log': 'x'.repeat(MAX_EDITABLE_BYTES + 1) })
  const ws = useWorkspace()
  ws.configure({ fs, host: new FakeHost(fs) })
  await ws.openFolder('/p')
  ws.onFilesChanged((paths) => useEditor().onDiskChange(paths))
  editor = useEditor()
})

const tick = async () => {
  for (let i = 0; i < 5; i++) await Bun.sleep(0)
}

describe('editor store', () => {
  test('opening a file adds and activates a tab; opening again reuses it', async () => {
    await editor.open('/p/a.ts')
    await editor.open('/p/b.md')
    await editor.open('/p/a.ts')
    expect(editor.tabs.map((t) => t.name)).toEqual(['a.ts', 'b.md'])
    expect(editor.active?.name).toBe('a.ts')
    expect(editor.active?.language).toBe('typescript')
  })

  test('edits mark the tab dirty; saving writes and clears it', async () => {
    await editor.open('/p/a.ts')
    editor.updateText('/p/a.ts', 'const a = 2\n')
    expect(editor.dirtyCount).toBe(1)
    expect(await editor.save()).toBe(true)
    expect(fs.files.get('/p/a.ts')).toBe('const a = 2\n')
    expect(editor.dirtyCount).toBe(0)
  })

  test('our own save coming back from the watcher changes nothing', async () => {
    await editor.open('/p/a.ts')
    editor.updateText('/p/a.ts', 'mine')
    await editor.save()
    const revision = editor.active!.revision
    fs.externalWrite('/p/a.ts', 'mine')
    await tick()
    expect(editor.active!.revision).toBe(revision)
    expect(editor.active!.conflict).toBe(false)
  })

  test('a clean tab reloads when the file changes on disk', async () => {
    await editor.open('/p/a.ts')
    fs.externalWrite('/p/a.ts', 'changed elsewhere')
    await tick()
    expect(editor.active!.text).toBe('changed elsewhere')
    expect(editor.active!.revision).toBe(1)
    expect(editor.dirtyCount).toBe(0)
  })

  test('a dirty tab is flagged instead of overwritten, and the user picks', async () => {
    await editor.open('/p/a.ts')
    editor.updateText('/p/a.ts', 'my edit')
    fs.externalWrite('/p/a.ts', 'their edit')
    await tick()
    expect(editor.active!.text).toBe('my edit')
    expect(editor.active!.conflict).toBe(true)

    editor.keepMine('/p/a.ts')
    expect(editor.active!.conflict).toBe(false)
    expect(editor.active!.text).toBe('my edit')

    fs.externalWrite('/p/a.ts', 'their second edit')
    await tick()
    await editor.reloadFromDisk('/p/a.ts')
    expect(editor.active!.text).toBe('their second edit')
    expect(editor.dirtyCount).toBe(0)
  })

  test('binary and very large files open as a notice, not in the editor', async () => {
    expect((await editor.open('/p/data.bin'))?.unsupported).toMatch(/binary/)
    expect((await editor.open('/p/big.log'))?.unsupported).toMatch(/MB/)
    expect(await editor.save('/p/data.bin')).toBe(false)
  })

  test('a picture opens in the viewer: no tab, no editor panel, and null', async () => {
    expect(await editor.open('/p/img.png')).toBeNull()
    expect(editor.tabs).toEqual([])
    expect(editor.panelOpen).toBe(false)
    expect(editor.lastError).toBeNull()
    const shown = useViewer().current!
    expect(shown).toMatchObject({ title: 'img.png', note: 'img.png', owner: 'tinkr' })
    expect(shown.picture).toEqual({ src: `data:image/png;base64,${btoa('PNG\u0000\u0001')}`, name: 'img.png' })
  })

  test('an SVG is text, and is edited', async () => {
    expect((await editor.open('/p/draw.svg'))?.text).toBe('<svg/>')
    expect(useViewer().current).toBeNull()
  })

  test('a picture that is too big or missing says why', async () => {
    fs.size = async () => MAX_PICTURE_BYTES + 1
    expect(await editor.open('/p/img.png')).toBeNull()
    expect(editor.lastError).toMatch(/up to 50 MB/)
    expect(useViewer().current).toBeNull()
    expect(useNotifications().alerts).toHaveLength(1)
    fs.size = async () => {
      throw new Error('no such file')
    }
    await editor.open('/p/gone.PNG')
    expect(editor.lastError).toMatch(/gone\.PNG: Error: no such file/)
    expect(editor.panelOpen).toBe(false)
  })

  test('closing a dirty tab needs force; closing activates a neighbour', async () => {
    await editor.open('/p/a.ts')
    await editor.open('/p/b.md')
    editor.updateText('/p/b.md', 'changed')
    expect(editor.close('/p/b.md')).toBe(false)
    expect(editor.close('/p/b.md', true)).toBe(true)
    expect(editor.active?.name).toBe('a.ts')
  })

  test('a missing file reports an error instead of throwing', async () => {
    expect(await editor.open('/p/missing.ts')).toBeNull()
    expect(editor.lastError).toMatch(/missing\.ts/)
  })
})

describe('line endings', () => {
  beforeEach(() => {
    fs.put('/p/crlf.cs', 'one\r\ntwo\r\n')
    fs.put('/p/mixed.cs', 'one\r\ntwo\nthree\r\n')
  })

  test('a CRLF file opens as plain text, and saving keeps it CRLF', async () => {
    const tab = (await editor.open('/p/crlf.cs'))!
    expect(tab.text).toBe('one\ntwo\n')
    expect(tab.eol).toBe('crlf')
    expect(editor.dirtyCount).toBe(0)
    editor.updateText('/p/crlf.cs', 'one\nTWO\n')
    await editor.save('/p/crlf.cs')
    expect(fs.files.get('/p/crlf.cs')).toBe('one\r\nTWO\r\n')
    expect(editor.dirtyCount).toBe(0)
  })

  test('an LF file stays LF', async () => {
    await editor.open('/p/a.ts')
    expect(editor.active!.eol).toBe('lf')
    editor.updateText('/p/a.ts', 'const a = 2\n')
    await editor.save()
    expect(fs.files.get('/p/a.ts')).toBe('const a = 2\n')
  })

  test('our own CRLF save coming back from the watcher changes nothing', async () => {
    await editor.open('/p/crlf.cs')
    editor.updateText('/p/crlf.cs', 'changed\n')
    await editor.save('/p/crlf.cs')
    const revision = editor.active!.revision
    fs.externalWrite('/p/crlf.cs', fs.files.get('/p/crlf.cs')!)
    await tick()
    expect(editor.active!.revision).toBe(revision)
    expect(editor.active!.conflict).toBe(false)
  })

  test('converting is a change to save, and saving writes the new ending', async () => {
    await editor.open('/p/crlf.cs')
    editor.setEol('/p/crlf.cs', 'lf')
    expect(editor.dirtyCount).toBe(1)
    await editor.save('/p/crlf.cs')
    expect(fs.files.get('/p/crlf.cs')).toBe('one\ntwo\n')
    expect(editor.dirtyCount).toBe(0)
    expect(editor.active!.eol).toBe('lf')
  })

  test('a mixed file says so, keeps each line\'s ending on save, and picking one makes it uniform', async () => {
    const tab = (await editor.open('/p/mixed.cs'))!
    expect(tab.mixed).toEqual({ lf: 1, crlf: 2, cr: 0 })
    expect(editor.dirtyCount).toBe(0)
    editor.updateText('/p/mixed.cs', 'one\ntwo\nTHREE\n')
    await editor.save('/p/mixed.cs')
    expect(fs.files.get('/p/mixed.cs')).toBe('one\r\ntwo\nTHREE\r\n')
    expect(editor.active!.mixed).not.toBeNull()

    editor.setEol('/p/mixed.cs', 'crlf')
    expect(editor.active!.mixed).toBeNull()
    expect(editor.dirtyCount).toBe(1)
    await editor.save('/p/mixed.cs')
    expect(fs.files.get('/p/mixed.cs')).toBe('one\r\ntwo\r\nTHREE\r\n')
    expect(editor.active!.mixed).toBeNull()
  })

  test('someone converting the file on disk updates the tab without reloading it', async () => {
    await editor.open('/p/crlf.cs')
    const revision = editor.active!.revision
    fs.externalWrite('/p/crlf.cs', 'one\ntwo\n')
    await tick()
    expect(editor.active!.eol).toBe('lf')
    expect(editor.active!.revision).toBe(revision)
    expect(editor.dirtyCount).toBe(0)
  })

  test('a new file is LF, and a file reloaded from disk takes the disk\'s ending', async () => {
    editor.newFile()
    expect(editor.active!.eol).toBe('lf')
    await editor.open('/p/crlf.cs')
    fs.externalWrite('/p/crlf.cs', 'x\ny\n')
    await tick()
    expect(editor.active!.text).toBe('x\ny\n')
    expect(editor.active!.eol).toBe('lf')
  })
})
