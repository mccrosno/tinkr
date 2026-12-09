import { describe, expect, test } from 'bun:test'
import { CROSS_START, fluidResize } from '../src/layout/fluid'
import { Dock } from '../src/layout/dock'
import { junctions, nearestJunction } from '../src/layout/geometry'

const LOCATIONS = { chats: 'left', chat: 'center', editor: 'right', terminal: 'bottom' } as const

/** Sidebar on the left; to its right, the chat over the terminal. No gaps, 1200×800. */
function built() {
  const dock = new Dock((id) => ({ location: LOCATIONS[id as keyof typeof LOCATIONS] }), () => 0)
  dock.setArea(1200, 800)
  const card = (tabs: string) => ({ tabs: [tabs], weight: 1 })
  const root = { direction: 'row', children: [{ tabs: ['chats'], px: 300 }, { direction: 'column', children: [card('chat'), card('terminal')] }] }
  expect(dock.restore({ tinkrLayout: 1, root })).toBe(true)
  return dock
}
const box = (dock: Dock, panel: string) => dock.view().cards.find((c) => c.tabs.includes(panel))!.box

describe('where sashes meet', () => {
  test('a sideways sash and an up-and-down one that touch make a junction at their middle', () => {
    const dock = built()
    const found = junctions(dock.view().sashes)
    expect(found).toHaveLength(1)
    expect(found[0].sideways.direction).toBe('row')
    expect(found[0].vertical.direction).toBe('column')
    expect([found[0].x, found[0].y]).toEqual([300, 400])
  })

  test('a layout with no second axis has none, and a sash with none finds none', () => {
    const dock = new Dock((id) => ({ location: LOCATIONS[id as keyof typeof LOCATIONS] }), () => 0)
    dock.setArea(1200, 800)
    dock.restore({ tinkrLayout: 1, root: { direction: 'row', children: [{ tabs: ['chats'] }, { tabs: ['chat'] }] } })
    const sashes = dock.view().sashes
    expect(junctions(sashes)).toEqual([])
    expect(nearestJunction([], sashes[0], 0, 0)).toBeNull()
  })
})

describe('a resize that bends', () => {
  const calls: string[] = []
  const input = (over: Partial<Parameters<typeof fluidResize>[0]> = {}) => {
    calls.length = 0
    return {
      own: 'x' as const,
      from: { x: 100, y: 100 },
      ownResize: (d: number) => calls.push(`own ${d}`),
      other: () => {
        calls.push('made')
        return (d: number) => calls.push(`other ${d}`)
      },
      ...over,
    }
  }

  test('along its own line only the pressed sash moves', () => {
    const move = fluidResize(input())
    move(130, 103)
    move(160, 100)
    expect(calls).toEqual(['own 30', 'own 60'])
  })

  test('moving off the line starts the other sash from there, without a jump', () => {
    const move = fluidResize(input())
    move(110, 100 + CROSS_START + 4)
    expect(calls).toEqual(['own 10', 'made', 'other 0'])
    move(110, 100 + CROSS_START + 24)
    expect(calls.slice(3)).toEqual(['own 10', 'other 20'])
    // Moving back the other way undoes only that.
    move(110, 100 + CROSS_START + 4)
    expect(calls.slice(5)).toEqual(['own 10', 'other 0'])
  })

  test('a drag that began up and down turns sideways the same way', () => {
    const move = fluidResize(input({ own: 'y', from: { x: 100, y: 100 } }))
    move(100, 140)
    move(100 + CROSS_START + 10, 140)
    expect(calls).toEqual(['own 40', 'own 40', 'made', 'other 0'])
    move(100 + CROSS_START + 30, 150)
    expect(calls.slice(4)).toEqual(['own 50', 'other 20'])
  })

  test('pressed at the meeting, both follow from the first move', () => {
    const move = fluidResize(input({ corner: true }))
    expect(calls).toEqual(['made'])
    move(105, 90)
    expect(calls.slice(1)).toEqual(['own 5', 'other -10'])
  })

  test('a sash that meets nothing never starts a second one', () => {
    const move = fluidResize(input({ other: null }))
    move(110, 400)
    expect(calls).toEqual(['own 10'])
  })
})

describe('on a real dock', () => {
  test('pressed at the meeting, one drag changes the sidebar width and the chat height', () => {
    const dock = built()
    const [j] = junctions(dock.view().sashes)
    const move = fluidResize({
      own: 'x',
      from: { x: j.x, y: j.y },
      ownResize: dock.resizer(j.sideways.row, j.sideways.index),
      other: () => dock.resizer(j.vertical.row, j.vertical.index),
      corner: true,
    })
    move(j.x + 100, j.y + 150)
    expect(box(dock, 'chats').width).toBe(400)
    expect(box(dock, 'chat').height).toBe(550)
    expect(box(dock, 'terminal').height).toBe(250)
    // Back where it started puts everything back exactly.
    move(j.x, j.y)
    expect(box(dock, 'chats').width).toBe(300)
    expect(box(dock, 'chat').height).toBe(400)
  })

  test('dragging the sidebar sash, then moving up and down, moves the chat and terminal split', () => {
    const dock = built()
    const [j] = junctions(dock.view().sashes)
    const move = fluidResize({
      own: 'x',
      from: { x: j.x, y: 100 },
      ownResize: dock.resizer(j.sideways.row, j.sideways.index),
      other: () => dock.resizer(j.vertical.row, j.vertical.index),
    })
    move(j.x + 50, 100)
    expect([box(dock, 'chats').width, box(dock, 'chat').height]).toEqual([350, 400])
    move(j.x + 50, 100 + CROSS_START) // far enough: the chat and terminal split starts following here
    expect([box(dock, 'chats').width, box(dock, 'chat').height]).toEqual([350, 400])
    move(j.x + 50, 100 + CROSS_START + 60)
    expect([box(dock, 'chats').width, box(dock, 'chat').height]).toEqual([350, 460])
  })
})
