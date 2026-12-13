// The title bar's pure model helpers (src/views/titlebar/input.ts): store values → the
// view-model's input, and the folder menu.

import { describe, expect, test } from 'bun:test'
import { folderMenuItems, titleBarInput, type TitleBarState } from '../src/views/titlebar/input'
import { titleBarContract, titleBarVM, type TitleBarActions } from '../src/kit/skin/targets/titlebar'

const state = (over: Partial<TitleBarState> = {}): TitleBarState => ({
  platform: 'linux',
  newVersion: null,
  railCollapsed: false,
  railHint: 'Hide the side bar (Ctrl+B)',
  folderName: 'tinkr',
  folderPath: '/home/a/tinkr',
  folderMenuOpen: false,
  gitLabel: null,
  headBranch: 'main',
  changed: 2,
  ahead: 1,
  behind: 0,
  branchMenuOpen: false,
  searchShortcut: 'Ctrl+K',
  maximized: false,
  labels: 'icons',
  ...over,
})

const noop = () => {}
const actions: TitleBarActions = { openReleases: noop, toggleRail: noop, toggleFolderMenu: noop, toggleBranchMenu: noop, search: noop, dragWindows: noop, minimize: noop, toggleMaximize: noop, close: noop }

describe('titleBarInput', () => {
  test('the branch: git\'s label first, else HEAD\'s; none without either', () => {
    expect(titleBarInput(state()).branch).toEqual({ name: 'main', changed: 2, ahead: 1, behind: 0, menuOpen: false })
    expect(titleBarInput(state({ gitLabel: 'feature' })).branch!.name).toBe('feature')
    expect(titleBarInput(state({ headBranch: null })).branch).toBeNull()
  })

  test('the search box says whether files are searched, and drops an empty shortcut', () => {
    expect(titleBarInput(state()).searchPlaceholder).toBe('Search commands, files and chats')
    const none = titleBarInput(state({ folderPath: null, folderName: null, searchShortcut: '' }))
    expect(none.searchPlaceholder).toBe('Search commands and chats')
    expect(none.searchShortcut).toBeNull()
  })

  test('a newer version shows on the logo', () => {
    const input = titleBarInput(state({ newVersion: { version: '9.9.9', url: 'https://x' } as never }))
    expect(input.updateAvailable).toBe(true)
    expect(input.logoHint).toContain('9.9.9')
  })

  test('what it gives makes a view-model that keeps unchanged parts between builds', () => {
    const a = titleBarVM(titleBarInput(state()), actions, null)
    const b = titleBarVM(titleBarInput(state({ changed: 3 })), actions, a)
    expect(b.search).toBe(a.search)
    expect(b.branch).not.toBe(a.branch)
    expect(Object.keys(a).sort()).toEqual(Object.keys(titleBarContract.example).sort())
  })
})

describe('folderMenuItems', () => {
  test('open, close, then up to 8 other recent folders, the first after a line', () => {
    const ran: unknown[][] = []
    const recent = ['/home/a/tinkr', ...Array.from({ length: 10 }, (_, i) => `/p/f${i}`)]
    const items = folderMenuItems('/home/a/tinkr', recent, 'Ctrl+O', (...args) => void ran.push(args))
    expect(items.map((i) => i.label)).toEqual(['Open folder…', 'Close folder', ...Array.from({ length: 8 }, (_, i) => `f${i}`)])
    expect(items[2]!.separator).toBe(true)
    items[2]!.run!()
    expect(ran).toEqual([['workspace.openFolder', '/p/f0']])
    expect(folderMenuItems(null, [], '', () => {}).map((i) => i.label)).toEqual(['Open folder…'])
  })
})
