import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { keepOpenTabs } from '../src/app/openTabs'
import { useEditor } from '../src/stores/editor'
import { useSettings } from '../src/stores/settings'
import { useWorkspace } from '../src/stores/workspace'
import { FakeFs, FakeHost } from './fakeFs'

let fs: FakeFs
const allowed: string[] = []
const allow = async (path: string) => void allowed.push(path)
const tick = async () => {
  for (let i = 0; i < 5; i++) await Bun.sleep(0)
}

/** A new window over the same disk and settings. */
async function start(saved?: unknown) {
  setActivePinia(createPinia())
  const ws = useWorkspace()
  ws.configure({ fs, host: new FakeHost(fs) })
  if (saved !== undefined) useSettings().setAppValue('editor.openTabs', saved)
  await ws.openFolder('/p')
  await keepOpenTabs(allow)
  return useEditor()
}
const stored = () => useSettings().appValue<unknown>('editor.openTabs', null)

beforeEach(() => {
  fs = new FakeFs({ '/p/a.ts': 'a', '/p/b.ts': 'b', '/q/c.ts': 'c' })
  allowed.length = 0
})

describe('open editor tabs', () => {
  test('are kept, and come back with the same one in front', async () => {
    const editor = await start()
    await editor.open('/p/a.ts')
    await editor.open('/p/b.ts')
    await editor.open('/p/a.ts')
    editor.newFile()
    await editor.open('/p/a.ts')
    await tick()
    const saved = stored()
    expect(saved).toEqual({ files: ['/p/a.ts', '/p/b.ts'], active: '/p/a.ts', shown: true })

    const again = await start(saved)
    expect(again.tabs.map((t) => t.path)).toEqual(['/p/a.ts', '/p/b.ts'])
    expect(again.activePath).toBe('/p/a.ts')
    expect(again.panelOpen).toBe(true)
  })

  test('a hidden editor stays hidden, and a file that has gone is left out', async () => {
    const editor = await start({ files: ['/p/gone.ts', '/q/c.ts'], active: '/q/c.ts', shown: false })
    expect(editor.tabs.map((t) => t.path)).toEqual(['/q/c.ts'])
    expect(editor.panelOpen).toBe(false)
    expect(editor.lastError).toBeNull()
    expect(allowed).toContain('/q/c.ts')
  })

  test('closing every tab forgets the list', async () => {
    const editor = await start()
    await editor.open('/p/a.ts')
    await tick()
    editor.close('/p/a.ts')
    await tick()
    expect(stored()).toBeNull()
  })

  test("a tab from another folder doesn't save over a newer file unasked", async () => {
    const editor = await start()
    await editor.open('/q/c.ts')
    editor.updateText('/q/c.ts', 'mine')
    fs.files.set('/q/c.ts', 'theirs')
    expect(await editor.save('/q/c.ts')).toBe(false)
    expect(editor.active!.conflict).toBe(true)
    expect(fs.files.get('/q/c.ts')).toBe('theirs')

    editor.keepMine('/q/c.ts')
    expect(await editor.save('/q/c.ts')).toBe(true)
    expect(fs.files.get('/q/c.ts')).toBe('mine')
  })
})
