import { describe, expect, test } from 'bun:test'
import { Dock, type PanelInfo } from '../src/layout/dock'
import { dropAt, GROUP_EDGE, GROUP_HEADER, GROUP_INSETS, GROUP_PAD } from '../src/layout/geometry'
import { card, move, normalize, row } from '../src/layout/tree'
import type { PanelLocation } from '../src/plugins/api'

const LOCATIONS: Record<string, PanelLocation> = {
  chat: 'center',
  chats: 'left',
  files: 'left',
  editor: 'right',
  terminal: 'bottom',
  plugins: 'right',
  'p.main': 'center',
}
const registered = (id: string): PanelInfo | undefined => (LOCATIONS[id] ? { location: LOCATIONS[id] } : undefined)

/** The Agent preset in a 1200×800 area with no gaps: [Chats|Files] [Chat] [Editor] over [Terminal]. */
function built() {
  const dock = new Dock(registered, () => 0)
  dock.setArea(1200, 800)
  dock.build('agent')
  return dock
}

const cardOf = (dock: Dock, panel: string) => dock.view().cards.find((c) => c.tabs.includes(panel))!
const groupsOf = (dock: Dock) => dock.view().groups

describe('making a group', () => {
  test('two cards become one group, and nothing else is in it', () => {
    const dock = built()
    expect(dock.groupWith('editor', 'chat', 'right')).toBe(true)
    const [group, ...others] = groupsOf(dock)
    expect(others).toEqual([])
    expect(group.name).toBe('Group')
    expect(group.panels.sort()).toEqual(['chat', 'editor'])
    expect(cardOf(dock, 'chat').group).toBe(group.id)
    expect(cardOf(dock, 'editor').group).toBe(group.id)
    expect(cardOf(dock, 'chats').group).toBeNull()
    expect(cardOf(dock, 'terminal').group).toBeNull()
  })

  test('the group keeps the room its first card had, and its cards sit inside the frame', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    const [group] = groupsOf(dock)
    for (const panel of ['chat', 'editor']) {
      const { box } = cardOf(dock, panel)
      expect(box.x).toBeGreaterThanOrEqual(group.box.x + GROUP_PAD)
      expect(box.x + box.width).toBeLessThanOrEqual(group.box.x + group.box.width - GROUP_PAD)
      expect(box.y).toBe(group.box.y + GROUP_HEADER)
    }
  })

  test('grouping a card with one already in a group adds it to that group', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    dock.groupWith('terminal', 'chat', 'bottom')
    expect(groupsOf(dock)).toHaveLength(1)
    expect(groupsOf(dock)[0].panels.sort()).toEqual(['chat', 'editor', 'terminal'])
  })

  test('a second group gets its own name', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    dock.groupWith('files', 'terminal')
    expect(groupsOf(dock).map((g) => g.name).sort()).toEqual(['Group', 'Group 2'])
  })

  test('a card does not group with itself, or with a card it shares tabs with', () => {
    const dock = built()
    expect(dock.groupWith('chat', 'chat')).toBe(false)
    expect(dock.groupWith('chats', 'files')).toBe(false)
    expect(groupsOf(dock)).toHaveLength(0)
  })
})

describe('a group acts as one panel', () => {
  test('dragging it to an edge takes every card with it', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    const id = groupsOf(dock)[0].id
    expect(dock.drop({ group: id }, { to: 'edge', side: 'left' })).toBe(true)
    const [group] = groupsOf(dock)
    expect(group.box.x).toBe(0)
    expect(group.panels.sort()).toEqual(['chat', 'editor'])
    expect(cardOf(dock, 'chat').box.x).toBeLessThan(cardOf(dock, 'chats').box.x)
    expect(cardOf(dock, 'editor').box.x).toBeLessThan(cardOf(dock, 'chats').box.x)
  })

  test('it can go beside a card, but not inside itself', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    const id = groupsOf(dock)[0].id
    expect(dock.drop({ group: id }, { to: 'beside', card: cardOf(dock, 'chat').id, side: 'left' })).toBe(false)
    expect(dock.drop({ group: id }, { to: 'beside', card: cardOf(dock, 'terminal').id, side: 'top' })).toBe(true)
    expect(groupsOf(dock)[0].panels.sort()).toEqual(['chat', 'editor'])
  })

  test('dropped beside a card in another group, it goes beside that group (groups do not nest)', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    dock.groupWith('files', 'terminal')
    const [a, b] = groupsOf(dock)
    const inB = cardOf(dock, b.panels[0]).id
    dock.drop({ group: a.id }, { to: 'beside', card: inB, side: 'right' })
    expect(groupsOf(dock)).toHaveLength(2)
    // Files shares a card with Chats, so that group holds three panels.
    expect(groupsOf(dock).map((g) => g.panels.length).sort()).toEqual([2, 3])
  })

  test('hiding a group hides all of it; showing one of its panels brings all back', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    dock.hideGroup(groupsOf(dock)[0].id)
    expect(dock.isVisible('chat')).toBe(false)
    expect(dock.isVisible('editor')).toBe(false)
    expect(groupsOf(dock)).toHaveLength(0)
    dock.show('editor')
    expect(dock.isVisible('chat')).toBe(true)
    expect(dock.isVisible('editor')).toBe(true)
    expect(groupsOf(dock)).toHaveLength(1)
  })

  test('hiding one panel of a group leaves the rest', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    dock.hide('editor')
    expect(dock.isVisible('chat')).toBe(true)
    expect(groupsOf(dock)).toHaveLength(1)
  })

  test('a group can keep its width while the others share the rest', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    const id = groupsOf(dock)[0].id
    expect(groupsOf(dock)[0].keep).toEqual({ axis: 'width', on: false })
    dock.toggleKeepGroup(id)
    expect(groupsOf(dock)[0].keep).toEqual({ axis: 'width', on: true })
  })
})

describe('new panels', () => {
  test('one that has never been placed opens beside the group, not between its cards', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    dock.show('plugins') // wants to be on the right, beside the chat
    expect(cardOf(dock, 'plugins').group).toBeNull()
    expect(groupsOf(dock)[0].panels.sort()).toEqual(['chat', 'editor'])
    const [group] = groupsOf(dock)
    expect(cardOf(dock, 'plugins').box.x).toBeGreaterThanOrEqual(group.box.x + group.box.width)
  })

  test('a panel closed from a group goes back into it', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    dock.groupWith('terminal', 'chat', 'bottom')
    dock.close('terminal')
    expect(groupsOf(dock)[0].panels.sort()).toEqual(['chat', 'editor'])
    dock.show('terminal')
    expect(groupsOf(dock)[0].panels.sort()).toEqual(['chat', 'editor', 'terminal'])
  })
})

describe('taking a group apart', () => {
  test('ungrouping leaves the cards where they are', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    const before = ['chat', 'editor'].map((p) => cardOf(dock, p).box)
    dock.ungroup(groupsOf(dock)[0].id)
    expect(groupsOf(dock)).toHaveLength(0)
    expect(cardOf(dock, 'chat').group).toBeNull()
    expect(['chat', 'editor'].map((p) => cardOf(dock, p).box.height)).toEqual(before.map((b) => b.height + GROUP_HEADER + GROUP_PAD))
  })

  test('a group left with one card is no longer a group', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    dock.close('editor')
    expect(groupsOf(dock)).toHaveLength(0)
    expect(cardOf(dock, 'chat').group).toBeNull()
  })

  test('dragging a card out of a three-card group leaves a two-card group', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    dock.groupWith('terminal', 'chat', 'bottom')
    dock.drop({ card: cardOf(dock, 'terminal').id }, { to: 'edge', side: 'bottom' })
    expect(groupsOf(dock)[0].panels.sort()).toEqual(['chat', 'editor'])
    expect(cardOf(dock, 'terminal').group).toBeNull()
  })

  test('renaming trims the name and ignores an empty one', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    const id = groupsOf(dock)[0].id
    dock.renameGroup(id, '  Work  ')
    expect(groupsOf(dock)[0].name).toBe('Work')
    dock.renameGroup(id, '   ')
    expect(groupsOf(dock)[0].name).toBe('Work')
  })
})

describe('saving', () => {
  test('a group, its name and its place survive a save and load', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    dock.renameGroup(groupsOf(dock)[0].id, 'Work')
    const saved = JSON.parse(JSON.stringify(dock.snapshot()))
    const other = new Dock(registered, () => 0)
    other.setArea(1200, 800)
    expect(other.restore(saved)).toBe(true)
    expect(groupsOf(other).map((g) => [g.name, g.panels.sort()])).toEqual([['Work', ['chat', 'editor']]])
  })

  test('a layout with no groups (the old format) loads as before', () => {
    const dock = new Dock(registered, () => 0)
    dock.setArea(1200, 800)
    const root = { direction: 'row', children: [{ tabs: ['chat'] }, { tabs: ['editor'] }] }
    expect(dock.restore({ tinkrLayout: 1, root })).toBe(true)
    expect(groupsOf(dock)).toHaveLength(0)
  })

  test('a group written inside another group loads as one', () => {
    const dock = new Dock(registered, () => 0)
    dock.setArea(1200, 800)
    const inner = { group: { name: 'In' }, direction: 'column', children: [{ tabs: ['chat'] }, { tabs: ['editor'] }] }
    const root = { group: { name: 'Out' }, direction: 'row', children: [inner, { tabs: ['terminal'] }] }
    expect(dock.restore({ tinkrLayout: 1, root })).toBe(true)
    expect(groupsOf(dock).map((g) => g.name)).toEqual(['Out'])
  })
})

describe('the tree', () => {
  test('a group running the same way as its parent is not merged into it', () => {
    const inner = row('row', [card(['a']), card(['b'])])
    inner.group = { name: 'G' }
    const root = normalize(row('row', [card(['x']), inner]))!
    expect('children' in root && root.children.length).toBe(2)
  })

  test('a plain row inside a group runs on into it', () => {
    const group = row('row', [card(['a']), row('row', [card(['b']), card(['c'])])])
    group.group = { name: 'G' }
    const tidy = normalize(group)!
    expect('children' in tidy && tidy.children).toHaveLength(3)
    expect('group' in tidy && tidy.group).toEqual({ name: 'G' })
  })

  test('a group is never moved onto a tab', () => {
    const inner = row('row', [card(['a']), card(['b'])])
    inner.group = { name: 'G' }
    const target = card(['c'])
    const root = row('row', [inner, target])
    expect(move(root, { group: inner.id }, { to: 'tab', card: target.id })).toBeNull()
  })
})

describe('dropping on a group', () => {
  const frame = { id: 'g', box: { x: 100, y: 100, width: 400, height: 300 } }
  const inside = { id: 'c', box: { x: 104, y: 126, width: 392, height: 270 } }
  const at = (x: number, y: number) => dropAt(x, y, 1000, 800, [inside], [frame])

  test('on the title strip it goes beside the whole group', () => {
    expect(at(300, 110)).toEqual({ to: 'beside', card: 'g', side: 'top' })
  })

  test('just inside the outer edge it goes beside the group', () => {
    expect(at(100 + GROUP_EDGE - 2, 250)).toEqual({ to: 'beside', card: 'g', side: 'left' })
  })

  test('over a card inside, it is about that card', () => {
    expect(at(300, 260)).toEqual({ to: 'tab', card: 'c' })
  })

  test('with no groups, drops are what they were', () => {
    expect(dropAt(300, 260, 1000, 800, [inside])).toEqual({ to: 'tab', card: 'c' })
  })
})

describe('the compact style', () => {
  /** The same dock, with groups drawn as a border only. */
  function compact() {
    const dock = new Dock(registered, () => 0, () => 0, () => 'compact')
    dock.setArea(1200, 800)
    dock.build('agent')
    return dock
  }

  test('the cards sit just inside the border, with no title strip', () => {
    const dock = compact()
    dock.groupWith('editor', 'chat')
    const [group] = groupsOf(dock)
    const { box } = cardOf(dock, 'chat')
    expect(box.y).toBe(group.box.y + GROUP_INSETS.compact.top)
    expect(box.x).toBe(group.box.x + GROUP_INSETS.compact.side)
    expect(box.y - group.box.y).toBeLessThan(GROUP_HEADER)
  })

  test('the cards get more room than with a title strip', () => {
    const framed = built()
    framed.groupWith('editor', 'chat')
    const slim = compact()
    slim.groupWith('editor', 'chat')
    expect(cardOf(slim, 'chat').box.height).toBeGreaterThan(cardOf(framed, 'chat').box.height)
    // The group itself is the same size: only what is inside it differs.
    expect(groupsOf(slim)[0].box).toEqual(groupsOf(framed)[0].box)
  })

  test('ungrouping gives the room back exactly', () => {
    const dock = compact()
    const before = cardOf(dock, 'chat').box
    dock.groupWith('editor', 'chat')
    dock.ungroup(groupsOf(dock)[0].id)
    expect(cardOf(dock, 'chat').box.height).toBe(before.height)
  })

  test('dropping near the border goes beside the group; a little further in, onto the card', () => {
    const frame = { id: 'g', box: { x: 100, y: 100, width: 400, height: 300 } }
    const inside = { id: 'c', box: { x: 104, y: 104, width: 392, height: 292 } }
    const at = (x: number, y: number) => dropAt(x, y, 1000, 800, [inside], [frame], GROUP_INSETS.compact)
    expect(at(103, 250)).toEqual({ to: 'beside', card: 'g', side: 'left' })
    expect(at(300, 103)).toEqual({ to: 'beside', card: 'g', side: 'top' })
    // 12px in: past the compact edge, which is narrower than the labelled one.
    expect(at(112, 250)).toEqual({ to: 'beside', card: 'c', side: 'left' })
  })

  test('the style is stored apart from the layout, so a saved layout loads in either style', () => {
    const dock = compact()
    dock.groupWith('editor', 'chat')
    const saved = JSON.parse(JSON.stringify(dock.snapshot()))
    const framed = new Dock(registered, () => 0)
    framed.setArea(1200, 800)
    expect(framed.restore(saved)).toBe(true)
    expect(groupsOf(framed)[0].panels.sort()).toEqual(['chat', 'editor'])
  })
})

describe('reordering inside a group', () => {
  test('moving a card to the other side of its neighbour keeps the group, even with just two cards', () => {
    const dock = built()
    dock.groupWith('editor', 'chat') // chat | editor
    const before = groupsOf(dock)[0].panels
    expect(dock.drop({ card: cardOf(dock, 'editor').id }, { to: 'beside', card: cardOf(dock, 'chat').id, side: 'left' })).toBe(true)
    expect(groupsOf(dock)).toHaveLength(1)
    expect(groupsOf(dock)[0].name).toBe('Group')
    expect(groupsOf(dock)[0].panels.slice().sort()).toEqual(before.slice().sort())
    expect(cardOf(dock, 'editor').box.x).toBeLessThan(cardOf(dock, 'chat').box.x)
  })

  test('the same in a group of three, where the group survives the removal anyway', () => {
    const dock = built()
    dock.groupWith('editor', 'chat')
    dock.groupWith('terminal', 'chat', 'bottom')
    dock.drop({ card: cardOf(dock, 'terminal').id }, { to: 'beside', card: cardOf(dock, 'editor').id, side: 'right' })
    expect(groupsOf(dock)).toHaveLength(1)
    expect(groupsOf(dock)[0].panels.slice().sort()).toEqual(['chat', 'editor', 'terminal'])
  })
})
