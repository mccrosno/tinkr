import { describe, expect, test } from 'bun:test'
import { MAX_RULES, cleanRules, scopedTheme, setRule, type ThemePlace } from '../src/theme/scoped'

const rules = cleanRules({
  chat: { s1: 'chat-theme' },
  project: { p1: 'project-theme' },
  folder: { 'C:\\code\\game': 'folder-theme', 'C:\\code': 'outer-theme' },
})
const place = (over: Partial<ThemePlace> = {}): ThemePlace => ({ chatKey: 'chat-1', sessionId: null, projectId: null, folder: null, ...over })
const any = () => true
const on = (p: ThemePlace, draft?: string, usable: (id: string) => boolean = any) => scopedTheme(rules, p, draft, usable)?.id ?? null

describe('scoped themes', () => {
  test('a chat beats its project, which beats its folder', () => {
    const folder = 'C:\\code\\game'
    expect(on(place({ sessionId: 's1', projectId: 'p1', folder }))).toBe('chat-theme')
    expect(on(place({ sessionId: 's2', projectId: 'p1', folder }))).toBe('project-theme')
    expect(on(place({ folder }))).toBe('folder-theme')
    expect(on(place({ folder: 'D:\\other' }))).toBeNull()
    expect(on(place())).toBeNull()
  })

  test('a folder covers what is inside it, the nearest first, however it is spelled', () => {
    expect(on(place({ folder: 'c:/code/game/art/' }))).toBe('folder-theme')
    expect(on(place({ folder: 'C:\\code\\site' }))).toBe('outer-theme')
    expect(on(place({ folder: 'C:\\codex' }))).toBeNull()
  })

  test("a worktree takes its source folder's theme", () => {
    expect(on(place({ folder: 'D:\\worktrees\\fix', sourceFolder: 'C:\\code\\game' }))).toBe('folder-theme')
  })

  test('a chat that has not started uses what was picked for it', () => {
    expect(on(place({ folder: 'C:\\code' }), 'draft-theme')).toBe('draft-theme')
  })

  test('a theme that is not loaded is passed over', () => {
    const loaded = (id: string) => id !== 'chat-theme' && id !== 'folder-theme'
    expect(on(place({ sessionId: 's1', folder: 'C:\\code\\game' }), undefined, loaded)).toBe('outer-theme')
  })

  test('setting and removing a rule', () => {
    const set = setRule(rules, 'folder', 'c:/code/game', 'new')
    expect(set.folder).toEqual({ 'C:\\code': 'outer-theme', 'c:/code/game': 'new' })
    expect(setRule(set, 'folder', 'C:\\code\\game', undefined).folder).toEqual({ 'C:\\code': 'outer-theme' })
    expect(setRule(rules, 'chat', 's1', undefined).chat).toEqual({})
  })

  test('only rules survive reading, and there is a limit', () => {
    expect(cleanRules({ chat: { a: 1, b: '' }, project: ['x'], folder: null })).toEqual({ chat: {}, project: {}, folder: {} })
    const many = Object.fromEntries(Array.from({ length: MAX_RULES + 5 }, (_, i) => [`s${i}`, 't']))
    expect(Object.keys(cleanRules({ chat: many }).chat)).toHaveLength(MAX_RULES)
  })
})
