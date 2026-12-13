import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { pinBefore } from '../src/layout/drag'
import { DEFAULT_PINS, useRail } from '../src/stores/rail'
import { useSettings } from '../src/stores/settings'

describe('rail', () => {
  let rail: ReturnType<typeof useRail>
  let settings: ReturnType<typeof useSettings>
  beforeEach(() => {
    setActivePinia(createPinia())
    rail = useRail()
    settings = useSettings()
  })

  test('starts expanded with the default pins', () => {
    expect(rail.pins).toEqual(DEFAULT_PINS)
    expect(rail.collapsed).toBe(false)
  })

  test('pinning adds to the end once; unpinning removes; both are saved', () => {
    rail.pin('notes.panel')
    rail.pin('notes.panel')
    rail.togglePin('files')
    expect(rail.pins).toEqual(['chat', 'chats', 'editor', 'terminal', 'console', 'notes.panel'])
    expect(settings.data.app?.['rail.pins']).toEqual(rail.pins)
    rail.togglePin('files')
    expect(rail.isPinned('files')).toBe(true)
  })

  test('unpinning everything stays empty', () => {
    for (const id of DEFAULT_PINS) rail.unpin(id)
    expect(rail.pins).toEqual([])
  })

  test('dragging an icon moves its pin before another, or to the end; a tab dropped there pins it at that spot', () => {
    rail.pinBefore('console', 'chat')
    expect(rail.pins).toEqual(['console', 'chat', 'chats', 'files', 'editor', 'terminal'])
    rail.pinBefore('console', null)
    expect(rail.pins).toEqual(DEFAULT_PINS)
    rail.pinBefore('notes.panel', 'files')
    expect(rail.pins).toEqual(['chat', 'chats', 'notes.panel', 'files', 'editor', 'terminal', 'console'])
    expect(settings.data.app?.['rail.pins']).toEqual(rail.pins)
  })

  test('dropping an icon where it already is changes nothing', () => {
    rail.pinBefore('files', 'files')
    rail.pinBefore('files', 'editor')
    expect(settings.data.app?.['rail.pins']).toBeUndefined()
  })

  test('collapsing is remembered', () => {
    rail.toggleCollapsed()
    expect([rail.collapsed, settings.data.app?.['rail.collapsed']]).toEqual([true, true])
    rail.toggleCollapsed()
    expect(rail.collapsed).toBe(false)
  })

  test('hand-edited nonsense in settings.json is ignored', () => {
    settings.data = { app: { 'rail.pins': 'chat', 'rail.collapsed': 'yes' } }
    expect(rail.pins).toEqual(DEFAULT_PINS)
    expect(rail.collapsed).toBe(false)
    settings.data = { app: { 'rail.pins': ['chat', 7, null] } }
    expect(rail.pins).toEqual(['chat'])
  })
})

describe('pinBefore (where on the rail a drop goes)', () => {
  const pins = [
    { id: 'chat', top: 0, height: 34 },
    { id: 'files', top: 38, height: 34 },
    { id: 'editor', top: 76, height: 34 },
  ]
  test('before the first icon whose middle is below the pointer, or at the end', () => {
    expect(pinBefore(5, pins)).toBe('chat')
    expect(pinBefore(20, pins)).toBe('files')
    expect(pinBefore(60, pins)).toBe('editor')
    expect(pinBefore(100, pins)).toBeNull()
    expect(pinBefore(10, [])).toBeNull()
  })
})
