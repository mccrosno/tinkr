// What `api.memory.search` may return: global and open-folder notes only, matched by every word.

import { describe, expect, test } from 'bun:test'
import { searchMemory } from '../src/plugins/memorySearch'
import type { MemoryGroup } from '../src/stores/memory'

const note = (id: string, title: string, body = '', outside = false) =>
  ({ id, title, description: 'd-' + id, body, outside, agent: 'claude', created: '', updated: '', chat: '', scope: 'global', dir: '', path: '' }) as unknown as MemoryGroup['entries'][number]
const group = (kind: MemoryGroup['kind'], ...entries: MemoryGroup['entries']): MemoryGroup => ({ key: kind, kind, label: kind, projectPath: '', dir: null, missing: false, entries })

describe('searchMemory', () => {
  const groups = [
    group('global', note('a', 'Heat rules', 'blaze and scorch'), note('b', 'Growth', 'overgrowth')),
    group('open', note('c', 'Fire notes', 'heat again')),
    group('other', note('x', 'Secret heat', 'from another project')),
  ]
  test('every word must match, any case, in title or body', () => {
    expect(searchMemory(groups, 'HEAT').map((n) => n.id)).toEqual(['a', 'c'])
    expect(searchMemory(groups, 'heat blaze').map((n) => n.id)).toEqual(['a'])
  })
  test('other projects and notes marked as read from outside are left out', () => {
    expect(searchMemory(groups, 'secret')).toEqual([])
    expect(searchMemory([group('global', note('o', 'Heat', '', true))], 'heat')).toEqual([])
  })
  test('scope names, no query lists, limit is clamped', () => {
    expect(searchMemory(groups, '').map((n) => [n.id, n.scope])).toEqual([['a', 'global'], ['b', 'global'], ['c', 'project']])
    expect(searchMemory(groups, '', 1)).toHaveLength(1)
    expect(searchMemory(groups, '', 0)).toHaveLength(3) // not a number of 1 or more: the default
    expect(searchMemory(groups, '', 9999)).toHaveLength(3)
  })
  test('the text is cut', () => {
    expect(searchMemory([group('global', note('l', 'Long', 'x'.repeat(9000)))], '')[0]!.body).toHaveLength(4000)
  })
})
