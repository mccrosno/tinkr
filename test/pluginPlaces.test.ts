import { describe, expect, test } from 'bun:test'
import { cleanPlaces, setPlace, shownAt } from '../src/plugins/places'

const place = { chatKey: 'k', sessionId: 's1', projectId: 'p1', folder: '/work/app' }

describe('where a plugin shows', () => {
  test('the chat beats its project, which beats its folder', () => {
    let rules = setPlace({}, 'deck', 'folder', '/work', 'off')
    expect(shownAt(rules, 'deck', place, undefined)).toBe(false)
    rules = setPlace(rules, 'deck', 'project', 'p1', 'on')
    expect(shownAt(rules, 'deck', place, undefined)).toBe(true)
    expect(shownAt(rules, 'deck', place, undefined, 'folder')).toBe(false)
    rules = setPlace(rules, 'deck', 'chat', 's1', 'off')
    expect(shownAt(rules, 'deck', place, undefined)).toBe(false)
    expect(shownAt(rules, 'deck', { ...place, sessionId: 's2' }, undefined)).toBe(true)
    expect(shownAt(rules, 'other', place, undefined)).toBe(true)
  })

  test('a plugin can show only where it is turned on, and a new chat keeps its choice', () => {
    const rules = setPlace(setPlace({}, 'deck', '', '', 'off'), 'deck', 'chat', 's1', 'on')
    expect(shownAt(rules, 'deck', place, undefined)).toBe(true)
    expect(shownAt(rules, 'deck', { ...place, sessionId: 's2' }, undefined)).toBe(false)
    expect(shownAt(rules, 'deck', { ...place, sessionId: null }, { deck: 'on' })).toBe(true)
  })

  test('rules that say nothing are dropped', () => {
    const rules = setPlace({}, 'deck', 'chat', 's1', 'off')
    expect(setPlace(rules, 'deck', 'chat', 's1', undefined)).toEqual({})
    expect(cleanPlaces(JSON.parse(JSON.stringify(rules)))).toEqual(rules)
    expect(cleanPlaces('nonsense')).toEqual({})
  })
})
