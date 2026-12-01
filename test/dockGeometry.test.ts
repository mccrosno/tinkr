import { describe, expect, test } from 'bun:test'
import { applyLengths, arrange, dragLengths, dropAt, rowLengths } from '../src/layout/geometry'
import { card, insert, move, normalize, panelsIn, row, type Node, type Row } from '../src/layout/tree'

const mins = (n: number) => Array<number>(n).fill(100)

/** A tree as nested arrays of tabs and sizes, without ids. */
function shape(node: Node | null): unknown {
  if (!node) return null
  const size = node.px !== undefined ? ` ${node.px}px` : node.weight !== undefined ? ` ×${+node.weight.toFixed(2)}` : ''
  if (!('children' in node)) return node.tabs.join('+') + size
  return { [node.direction + size]: node.children.map(shape) }
}

describe('sharing out a row', () => {
  test('by weight, a card without one counting as 1', () => {
    expect(rowLengths([{ weight: 3 }, {}], mins(2), 800)).toEqual([600, 200])
  })

  test('fixed cards keep their length and the others share the rest', () => {
    expect(rowLengths([{ px: 240 }, {}, {}], mins(3), 1040)).toEqual([240, 400, 400])
  })

  test('with only fixed cards, their lengths become proportions', () => {
    expect(rowLengths([{ px: 100 }, { px: 300 }], mins(2), 800)).toEqual([200, 600])
  })

  test('nobody goes below the minimum while there is room', () => {
    expect(rowLengths([{ weight: 99 }, { weight: 1 }], mins(2), 500)).toEqual([400, 100])
    // A fixed card gives way so the others have their minimum.
    expect(rowLengths([{ px: 900 }, {}], mins(2), 600)).toEqual([500, 100])
    // Too little for everyone: all shrink together.
    expect(rowLengths([{ px: 240 }, {}], mins(2), 100)).toEqual([50, 50])
  })
})

describe('where things are', () => {
  test('boxes fill the area, with a sash in every gap', () => {
    const side = card(['files'], { px: 240 })
    const chat = card(['chat'])
    const terminal = card(['terminal'], { px: 200 })
    const top = row('row', [side, chat])
    const { boxes, sashes } = arrange(row('column', [top, terminal]), 1004, 804, 4)
    expect(boxes.get(side.id)).toEqual({ x: 0, y: 0, width: 240, height: 600 })
    expect(boxes.get(chat.id)).toEqual({ x: 244, y: 0, width: 760, height: 600 })
    expect(boxes.get(terminal.id)).toEqual({ x: 0, y: 604, width: 1004, height: 200 })
    expect(sashes.map((s) => [s.direction, s.box])).toEqual([
      ['row', { x: 240, y: 0, width: 4, height: 600 }],
      ['column', { x: 0, y: 600, width: 1004, height: 4 }],
    ])
  })

  test('rounding never leaves a pixel over or short', () => {
    const three = [card(['a']), card(['b']), card(['c'])]
    const { boxes } = arrange(row('row', three), 1000, 500, 3)
    const last = boxes.get(three[2].id)!
    expect(last.x + last.width).toBe(1000)
  })

  test('hidden cards take no room, and an all-hidden row none at all', () => {
    const shown = card(['chat'])
    const inner = row('row', [card(['a'], { hidden: true }), card(['b'], { hidden: true })])
    const { boxes, sashes } = arrange(row('column', [shown, inner]), 500, 500, 3)
    expect(boxes.get(shown.id)!.height).toBe(500)
    expect(boxes.has(inner.id)).toBe(false)
    expect(sashes).toEqual([])
  })
})

describe('dragging a sash', () => {
  test('moves room from one side to the other, nearest card first', () => {
    expect(dragLengths([300, 300, 300], mins(3), 0, 50)).toEqual([350, 250, 300])
    expect(dragLengths([300, 300, 300], mins(3), 0, 350)).toEqual([650, 100, 150])
    expect(dragLengths([300, 300, 300], mins(3), 1, -350)).toEqual([150, 100, 650])
  })

  test('stops where the other side has nothing more to give', () => {
    expect(dragLengths([300, 150], mins(2), 0, 900)).toEqual([350, 100])
  })

  test('saves the result as sizes, keeping the weight hidden cards are measured against', () => {
    const children = [{ weight: 1 }, { weight: 3 }]
    applyLengths(children, [200, 600], [400, 400])
    expect(children).toEqual([{ weight: 2 }, { weight: 2 }])
    const fixed = [{ px: 240 }, {}]
    applyLengths(fixed, [240, 560], [300, 500])
    expect(fixed[0]).toEqual({ px: 300 })
    // With no flexible card, lengths shown scaled up are written as they look.
    const both = [{ px: 100 }, { px: 100 }]
    applyLengths(both, [400, 400], [500, 300])
    expect(both).toEqual([{ px: 500 }, { px: 300 }])
  })
})

describe('where a drop goes', () => {
  const cards = [{ id: 'a', box: { x: 0, y: 0, width: 400, height: 400 } }]
  const at = (x: number, y: number) => dropAt(x, y, 800, 400, cards)

  test('near the dock’s edge: along the whole edge', () => {
    expect(at(3, 200)).toEqual({ to: 'edge', side: 'left' })
    expect(at(200, 398)).toEqual({ to: 'edge', side: 'bottom' })
  })

  test('near a card’s side: beside it; in its middle: a tab', () => {
    expect(at(50, 200)).toEqual({ to: 'beside', card: 'a', side: 'left' })
    expect(at(390, 200)).toEqual({ to: 'beside', card: 'a', side: 'right' })
    expect(at(200, 350)).toEqual({ to: 'beside', card: 'a', side: 'bottom' })
    expect(at(200, 200)).toEqual({ to: 'tab', card: 'a' })
  })

  test('over nothing, or outside the dock: nowhere', () => {
    expect(at(600, 200)).toBeNull()
    expect(at(-4, 200)).toBeNull()
  })
})

describe('the tree', () => {
  test('tidying merges rows running the same way and drops empty ones', () => {
    const inner = row('row', [card(['b']), card(['c'], { weight: 3 })], { weight: 2 })
    const tidy = normalize(row('row', [card(['a']), inner, row('column', [])]))
    // b and c share what their row had, in the same proportion.
    expect(shape(tidy)).toEqual({ row: ['a', 'b ×0.5', 'c ×1.5'] })
  })

  test('a row left with one child is replaced by it, at the row’s size', () => {
    const tidy = normalize(row('row', [row('column', [card(['a'], { weight: 5 })], { px: 200 }), card(['b'])]))
    expect(shape(tidy)).toEqual({ row: ['a 200px', 'b'] })
  })

  test('inserting across a row wraps the neighbor, which keeps its size outside', () => {
    const a = card(['a'], { px: 300 })
    const root = insert(row('row', [a, card(['b'])]), card(['c']), 'bottom', a.id, { px: 150 })
    expect(shape(root)).toEqual({ row: [{ 'column 300px': ['a ×1', 'c 150px'] }, 'b'] })
  })

  test('a share leaves the others in proportion', () => {
    const root = insert(row('row', [card(['a'], { weight: 9 }), card(['b'], { weight: 1 })]), card(['c']), 'right', undefined, { share: 0.5 })
    expect(shape(root)).toEqual({ row: ['a ×9', 'b ×1', 'c ×10'] })
  })

  const two = () => {
    const left = card(['a', 'b'])
    const right = card(['c'])
    return { left, right, root: row('row', [left, right]) as Row }
  }

  test('moving a tab onto another card, and a card’s tabs into order', () => {
    const { left, right, root } = two()
    expect(shape(move(root, { panel: 'b' }, { to: 'tab', card: right.id, index: 0 }))).toEqual({ row: ['a', 'b+c'] })
    expect(shape(move(root, { panel: 'b' }, { to: 'tab', card: left.id, index: 0 }))).toEqual({ row: ['b+a', 'c'] })
    expect(shape(root)).toEqual({ row: ['a+b', 'c'] }) // the tree given isn't changed
  })

  test('moving beside a card takes half of it', () => {
    const { right, root } = two()
    expect(shape(move(root, { panel: 'b' }, { to: 'beside', card: right.id, side: 'right' }))).toEqual({ row: ['a', 'c ×0.5', 'b ×0.5'] })
  })

  test('moving a whole card keeps its tabs together', () => {
    const { left, right, root } = two()
    const moved = move(root, { card: left.id }, { to: 'beside', card: right.id, side: 'bottom' })
    expect(shape(moved)).toEqual({ column: ['c ×1', 'a+b ×1'] })
    expect(panelsIn(moved)).toEqual(['c', 'a', 'b'])
  })

  test('moves that would change nothing are refused', () => {
    const { left, right, root } = two()
    expect(move(root, { panel: 'c' }, { to: 'beside', card: right.id, side: 'left' })).toBeNull()
    expect(move(root, { panel: 'c' }, { to: 'tab', card: right.id })).toBeNull()
    expect(move(root, { panel: 'a' }, { to: 'tab', card: left.id, index: 0 })).toBeNull()
    expect(move(root, { panel: 'a' }, { to: 'tab', card: left.id, index: 1 })).toBeNull()
    expect(move(root, { card: left.id }, { to: 'tab', card: left.id })).toBeNull()
    expect(move(card(['x']), { panel: 'x' }, { to: 'edge', side: 'left' })).toBeNull()
  })
})
