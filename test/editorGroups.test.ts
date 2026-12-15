import { describe, expect, test } from 'bun:test'
import { cards, isRow } from '../src/layout/tree'
import { arrange, dropAt } from '../src/layout/geometry'
import { GROUP_GAP, freshId, idsOfPath, moveTab, neighbor, previewDrop, reconcile, removePath, removeTab, renamePath, resizer, reveal, splitOff, tabPath } from '../src/editor/groups'

const tabsOf = (root: ReturnType<typeof reconcile>) => cards(root).map((c) => c.tabs)

describe('tab ids', () => {
  test('a file is its own id; another tab of it gets a marker and a number', () => {
    const root = reconcile(null, ['a.ts'])
    expect(freshId(root, 'a.ts')).toBe('a.ts\u00012')
    expect(freshId(root, 'b.ts')).toBe('b.ts')
    expect(tabPath('a.ts\u00012')).toBe('a.ts')
    expect(tabPath('a.ts')).toBe('a.ts')
  })
})

describe('reconcile', () => {
  test('open files get tabs in the active group, closed files lose them', () => {
    let root = reconcile(null, ['a', 'b'])
    expect(tabsOf(root)).toEqual([['a', 'b']])
    const group = cards(root)[0].id
    root = reconcile(root, ['a', 'b', 'c'], group)
    expect(tabsOf(root)).toEqual([['a', 'b', 'c']])
    root = reconcile(root, ['a', 'c'], group)
    expect(tabsOf(root)).toEqual([['a', 'c']])
    expect(reconcile(root, ['a', 'c'], group)).toBe(root)
    expect(reconcile(root, [], group)).toBeNull()
  })

  test('a group left empty goes away', () => {
    const root = reconcile(null, ['a', 'b'])
    const split = splitOff(root, cards(root)[0].id, 'b', 'right', false)!
    expect(tabsOf(split.root)).toEqual([['a'], ['b']])
    expect(tabsOf(reconcile(split.root, ['a'], split.group))).toEqual([['a']])
  })
})

describe('splitting', () => {
  test('moving a tab out makes a group beside it, and the last tab of a group cannot split off', () => {
    const root = reconcile(null, ['a', 'b'])
    const group = cards(root)[0].id
    const split = splitOff(root, group, 'b', 'right', false)!
    expect(isRow(split.root) && split.root.direction).toBe('row')
    expect(tabsOf(split.root)).toEqual([['a'], ['b']])
    expect(splitOff(split.root, split.group, 'b', 'right', false)).toBeNull()
  })

  test('a copy shows the same file in both groups, with its own id', () => {
    const root = reconcile(null, ['a'])
    const split = splitOff(root, cards(root)[0].id, 'a', 'bottom', true)!
    expect(tabsOf(split.root)).toEqual([['a'], ['a\u00012']])
    expect(idsOfPath(split.root, 'a')).toEqual(['a', 'a\u00012'])
    expect(isRow(split.root) && split.root.direction).toBe('column')
  })

  test('there is no limit on how many groups', () => {
    let root = reconcile(null, ['a'])
    let group = cards(root)[0].id
    for (let i = 0; i < 6; i++) {
      const split = splitOff(root, group, cards(root).find((c) => c.id === group)!.tabs[0], i % 2 ? 'bottom' : 'right', true)!
      root = split.root
      group = split.group
    }
    expect(cards(root).length).toBe(7)
  })
})

describe('closing and renaming', () => {
  test('closing one tab keeps the file while another tab shows it', () => {
    const root = reconcile(null, ['a'])
    const split = splitOff(root, cards(root)[0].id, 'a', 'right', true)!
    const left = removeTab(split.root, 'a\u00012')
    expect(idsOfPath(left, 'a')).toEqual(['a'])
  })

  test('closing a file removes every tab of it', () => {
    const root = reconcile(null, ['a', 'b'])
    const split = splitOff(root, cards(root)[0].id, 'a', 'right', true)!
    expect(tabsOf(removePath(split.root, 'a'))).toEqual([['b']])
  })

  test('a saved new file keeps its places', () => {
    const root = reconcile(null, ['untitled:1', 'b'])
    const split = splitOff(root, cards(root)[0].id, 'untitled:1', 'right', true)!
    expect(tabsOf(renamePath(split.root, 'untitled:1', 'C:/x/new.txt'))).toEqual([['C:/x/new.txt', 'b'], ['C:/x/new.txt\u00012']])
  })

  test('after closing, the neighbor is the next tab, else the previous', () => {
    const root = reconcile(null, ['a', 'b', 'c'])
    const group = cards(root)[0].id
    expect(neighbor(root, group, 'a')).toBe('b')
    expect(neighbor(root, group, 'c')).toBe('b')
    expect(neighbor(reconcile(null, ['a']), cards(reconcile(null, ['a']))[0].id, 'a')).toBeNull()
  })
})

describe('showing a file', () => {
  test('goes to the group that has it, else adds it to the preferred one', () => {
    const root = reconcile(null, ['a', 'b'])
    const split = splitOff(root, cards(root)[0].id, 'b', 'right', false)!
    const [left, right] = cards(split.root)
    expect(reveal(split.root, 'a', right.id).group).toBe(left.id)
    expect(reveal(split.root, 'b', left.id).group).toBe(right.id)
    const withC = reconcile(split.root, ['a', 'b', 'c'], right.id)
    expect(tabsOf(withC)).toEqual([['a'], ['b', 'c']])
  })
})

describe('dragging', () => {
  test('dropping a tab on the side of a group splits it; the preview is where it would land', () => {
    const root = reconcile(null, ['a', 'b'])
    const group = cards(root)[0].id
    const target = dropAt(380, 100, 400, 200, [{ id: group, box: { x: 0, y: 0, width: 400, height: 200 } }])!
    expect(target).toEqual({ to: 'beside', card: group, side: 'right' })
    const moved = moveTab(root, { panel: 'b' }, target)!
    expect(tabsOf(moved)).toEqual([['a'], ['b']])
    const box = previewDrop(root, { panel: 'b' }, target, 400, 200)!
    expect(box.x).toBeGreaterThan(100)
    expect(box.height).toBe(200)
  })

  test('dropping a tab on another group moves it there', () => {
    const root = reconcile(null, ['a', 'b'])
    const split = splitOff(root, cards(root)[0].id, 'b', 'right', false)!
    const [left, right] = cards(split.root)
    const moved = moveTab(split.root, { panel: 'b' }, { to: 'tab', card: left.id })!
    expect(tabsOf(moved)).toEqual([['a', 'b']])
    expect(right.id).not.toBe(left.id)
  })
})

describe('sizes', () => {
  test('dragging the divider changes how the room is shared, and never below the minimum', () => {
    const root = reconcile(null, ['a', 'b'])
    const split = splitOff(root, cards(root)[0].id, 'b', 'right', false)!
    const widths = () => cards(split.root).map((c) => arrange(split.root, 801, 300, GROUP_GAP).boxes.get(c.id)!.width)
    expect(widths()).toEqual([400, 400])
    const row = split.root as Extract<typeof split.root, { children: unknown[] }>
    const drag = resizer(split.root, 801, 300, row.id, 0)
    drag(100)
    expect(widths()).toEqual([500, 300])
    drag(-1000)
    expect(widths()[0]).toBe(100)
    drag(0)
    expect(widths()).toEqual([400, 400])
  })
})
