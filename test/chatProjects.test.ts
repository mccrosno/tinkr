import { describe, expect, test } from 'bun:test'
import { attachFolder, cleanMembers, cleanProjects, freeName, newProjectId, projectForFolder, setMembers, withNested, type ChatProject } from '../src/chat/projects'
import { chatMenu } from '../src/chat/rowMenu'
import { isChatProjectId } from '../shared/chatProject'

const project = (id: string, folders: string[] = []): ChatProject => ({ id, name: id, about: '', folders, files: [], home: '', closed: false, created: 0 })

describe('chat projects', () => {
  test('drops what is unusable from what was saved', () => {
    const saved = [{ id: 'game', name: ' Game ', files: ['a.png', '../up', 'x/y'] }, { id: '../x', name: 'bad' }, { id: 'game', name: 'again' }, { id: 'blank', name: ' ' }, null]
    expect(cleanProjects(saved)).toEqual([{ ...project('game'), name: 'Game', files: ['a.png'] }])
    expect(cleanMembers({ a: 'game', b: 3, c: '../x' })).toEqual({ a: 'game' })
  })

  test('a new chat joins by its folder, or the folder its worktree came from', () => {
    const list = [project('game', ['C:\\code\\game'])]
    expect(projectForFolder(list, 'C:\\code\\game')?.id).toBe('game')
    expect(projectForFolder(list, 'C:\\code\\game-wt', 'C:\\code\\game')?.id).toBe('game')
    expect(projectForFolder(list, 'C:\\code\\other')).toBeUndefined()
    expect(projectForFolder(list, null)).toBeUndefined()
  })

  test('a folder is attached to one project at most', () => {
    const list = attachFolder([project('a', ['/code/x']), project('b')], 'b', '/code/x')
    expect(list.map((p) => p.folders)).toEqual([[], ['/code/x']])
  })

  test('chats move with everything nested under them', () => {
    const links = { child: 'top', grandchild: 'child', other: 'elsewhere' }
    expect(withNested(links, 'top').sort()).toEqual(['child', 'grandchild', 'top'])
    const members = setMembers({ other: 'b' }, withNested(links, 'top'), 'a')
    expect(members).toEqual({ other: 'b', top: 'a', child: 'a', grandchild: 'a' })
    expect(setMembers(members, ['top', 'other'], null)).toEqual({ child: 'a', grandchild: 'a' })
  })

  test('ids are safe as folder names, and file names are not taken twice', () => {
    expect(isChatProjectId(newProjectId('Lutrosis: The Game!'))).toBe(true)
    expect(isChatProjectId(newProjectId('日本'))).toBe(true)
    expect(freeName(['art.png'], 'Art.png')).toBe('Art 2.png')
    expect(freeName([], '..\\..\\evil.txt')).not.toContain('\\')
  })

  test('the chat menu offers the other projects, and leaving this one', () => {
    const run = { pin() {}, rename() {}, remove() {}, moveToProject() {} }
    const items = chatMenu({ pinned: false, running: false, project: 'a' }, run, [project('a'), project('b')])
    expect(items.map((i) => i.label)).toEqual(['Pin to the top', 'Rename', 'Move to b', 'Remove from project', 'Delete…'])
  })
})
