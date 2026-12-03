import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { openOutsideFile } from '../src/app/openFile'
import { useNotifications } from '../src/stores/notifications'

describe('opening a file outside the folder', () => {
  let allowed: string[]
  const allow = async (path: string) => {
    allowed.push(path)
    // Stop here: opening the editor needs the real file system.
    throw 'stop'
  }
  const dialog = () => useNotifications().dialog!
  const press = (label: string) => {
    const d = dialog()
    d.actions!.find((a) => a.label === label)!.run()
    useNotifications().dismiss(d.id, 'button')
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    allowed = []
  })

  test('nothing is allowed until the user says so', async () => {
    const done = openOutsideFile('C:\\other\\a.ts', null, allow)
    expect(dialog().text).toContain('C:\\other\\a.ts')
    expect(allowed).toEqual([])
    press('Allow')
    await done
    expect(allowed).toEqual(['C:\\other\\a.ts'])
  })

  test('Cancel and Escape both leave the file alone', async () => {
    const cancelled = openOutsideFile('/other/a.ts', null, allow)
    press('Cancel')
    await cancelled
    const escaped = openOutsideFile('/other/a.ts', null, allow)
    useNotifications().dismiss(dialog().id, 'escape')
    await escaped
    expect(allowed).toEqual([])
  })

  test('a second click asks only once', async () => {
    const first = openOutsideFile('/other/b.ts', null, allow)
    await openOutsideFile('/other/b.ts', null, allow)
    expect(useNotifications().alerts).toHaveLength(1)
    press('Cancel')
    await first
  })

  test('network paths and paths with nothing to start from are never asked about', async () => {
    await openOutsideFile('//server/share/a.ts', null, allow)
    await openOutsideFile(null, null, allow)
    expect(useNotifications().dialog).toBeNull()
    expect(allowed).toEqual([])
  })
})
