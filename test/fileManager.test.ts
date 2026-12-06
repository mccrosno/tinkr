// Showing a file in the file manager: the call is made, and a failure is said, not thrown.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { showInFileManager } from '../src/app/fileManager'
import { useNotifications } from '../src/stores/notifications'

beforeEach(() => setActivePinia(createPinia()))

describe('showInFileManager', () => {
  test('asks the system to show the path', async () => {
    const asked: string[] = []
    expect(await showInFileManager('C:\p\a.ts', async (p) => void asked.push(p))).toBe(true)
    expect(asked).toEqual(['C:\p\a.ts'])
  })

  test('a failure becomes a notification', async () => {
    const ok = await showInFileManager('/p/gone.ts', async () => {
      throw new Error('not found')
    })
    expect(ok).toBe(false)
    const shown = useNotifications().toasts.map((t) => t.text ?? t.title).join(' ')
    expect(shown).toMatch(/gone\.ts.*not found/)
  })
})
