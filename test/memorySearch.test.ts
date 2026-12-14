// What `api.memory.search` may return: global and open-folder notes only, matched by every word.

import { describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { approvalPrompt } from '../src/plugins/approval'
import { createApi } from '../src/plugins/host'
import { searchMemory } from '../src/plugins/memorySearch'
import type { MemoryGroup } from '../src/stores/memory'
import { FakeFs } from './fakeFs'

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
  test('the text is cut at the longest a note can be', () => {
    expect(searchMemory([group('global', note('l', 'Long', 'x'.repeat(30000)))], '')[0]!.body).toHaveLength(20000)
  })
})

describe('searchMemory with a chat project', () => {
  const groups = [group('global', note('a', 'Heat rules', 'blaze')), group('open', note('c', 'Fire notes', 'blaze again'))]
  const project = [note('p1', 'Palette', 'blaze orange'), note('p2', 'Seen on the web', 'blaze', true)]

  test('the project’s notes are added, as scope chat-project, without the outside ones', () => {
    expect(searchMemory(groups, 'blaze', 10, project).map((n) => [n.id, n.scope])).toEqual([['a', 'global'], ['c', 'project'], ['p1', 'chat-project']])
    expect(searchMemory(groups, 'palette', 10, project).map((n) => n.id)).toEqual(['p1'])
  })

  test('without a project there are none of its notes', () => {
    expect(searchMemory(groups, 'palette')).toEqual([])
  })
})

describe('api.memory.search and a chat project', () => {
  const plugin = (...permissions: string[]) => {
    setActivePinia(createPinia())
    return createApi({ name: 'x', manifest: { name: 'x', permissions: permissions as never }, dir: null, builtIn: false }, new FakeFs({})).api
  }

  test('a project is named only by a plugin that holds its permission', async () => {
    const api = plugin('memory:read', 'memory:project:atlas')
    await expect(plugin('memory:read').memory.search('', 10, { chatProject: 'atlas' })).rejects.toThrow('needs "memory:project:atlas"')
    // The permission is for that project only.
    await expect(api.memory.search('', 10, { chatProject: 'music' })).rejects.toThrow('needs "memory:project:music"')
    // Without memory:read the whole of api.memory is refused, whatever else is held.
    expect(() => plugin('memory:project:atlas').memory.search('', 10, { chatProject: 'atlas' })).toThrow('needs "memory:read"')
  })

  test('a held permission for a project that does not exist, and a bad id, are refused', async () => {
    const api = plugin('memory:read', 'memory:project:atlas')
    await expect(api.memory.search('', 10, { chatProject: 'atlas' })).rejects.toThrow('there is no chat project "atlas"')
    for (const bad of ['../x', 'A B', '', 7 as never]) await expect(api.memory.search('', 10, { chatProject: bad })).rejects.toThrow('must be the id of a chat project')
  })

  test('an ordinary search is unchanged', async () => {
    expect(await plugin('memory:read').memory.search('anything')).toEqual([])
  })
})

describe('the approval card for a project’s notes', () => {
  test('names the project, so the user sees which one the plugin may read', () => {
    const message = approvalPrompt({ name: 'p' }, '/p', { permissions: ['memory:read', 'memory:project:lutrosis-ab12cd'], again: false }).message
    expect(message).toContain('the saved memory notes of the chat project "lutrosis-ab12cd"')
    expect(message).toContain('(memory:project:lutrosis-ab12cd)')
    // A malformed one is shown as an unknown permission, never as a project.
    expect(approvalPrompt({ name: 'p' }, '/p', { permissions: ['memory:project:../x'], again: false }).message).toContain('use "memory:project:../x"')
  })
})
