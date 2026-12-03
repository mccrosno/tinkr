import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { useEditor } from '../src/stores/editor'
import { useWorkspace } from '../src/stores/workspace'

describe('a new file', () => {
  let written: [string, string][]
  let failing: boolean

  beforeEach(() => {
    setActivePinia(createPinia())
    written = []
    failing = false
    useWorkspace().fs = {
      ...useWorkspace().fs,
      size: async () => 3,
      readText: async () => 'old',
      writeText: async (path, text) => {
        if (failing) throw new Error('denied')
        written.push([path, text])
      },
    }
  })

  test('is a blank tab, and nothing is written until it is saved', () => {
    const editor = useEditor()
    editor.newFile()
    editor.newFile()
    expect(editor.tabs.map((t) => t.name)).toEqual(['Untitled-1', 'Untitled-2'])
    expect(editor.active).toMatchObject({ untitled: true, text: '' })
    expect(written).toEqual([])
  })

  test('saving asks where, then the tab is that file', async () => {
    const editor = useEditor()
    editor.newFile()
    editor.updateText(editor.activePath!, 'hello')
    const renamed: string[] = []
    editor.onRenamed((from, to) => renamed.push(from, to))
    expect(await editor.save(editor.activePath, async () => '/elsewhere/notes.md')).toBe(true)
    expect(written).toEqual([['/elsewhere/notes.md', 'hello']])
    expect(editor.active).toMatchObject({ path: '/elsewhere/notes.md', name: 'notes.md', language: 'markdown', untitled: false })
    expect(editor.isDirty(editor.active!)).toBe(false)
    expect(renamed).toEqual(['untitled:1', '/elsewhere/notes.md'])
    // The next save goes straight there.
    await editor.save(editor.activePath, async () => expect.unreachable())
    expect(written).toHaveLength(2)
  })

  test('stays new if the dialog is cancelled or the write fails', async () => {
    const editor = useEditor()
    editor.newFile()
    expect(await editor.save(editor.activePath, async () => null)).toBe(false)
    failing = true
    expect(await editor.save(editor.activePath, async () => '/x.txt')).toBe(false)
    expect(editor.active).toMatchObject({ untitled: true, path: 'untitled:1' })
    expect(editor.lastError).toContain('denied')
  })

  test('replaces a tab of the same file, unless that one has unsaved changes', async () => {
    const editor = useEditor()
    await editor.open('/a.txt')
    editor.updateText('/a.txt', 'mine')
    editor.newFile()
    expect(await editor.save(editor.activePath, async () => '/a.txt')).toBe(false)
    expect(written).toEqual([])
    editor.updateText('/a.txt', 'old')
    expect(await editor.save(editor.activePath, async () => '/a.txt')).toBe(true)
    expect(editor.tabs.map((t) => t.path)).toEqual(['/a.txt'])
    expect(editor.activePath).toBe('/a.txt')
  })
})
