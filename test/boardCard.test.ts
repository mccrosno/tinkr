import { describe, expect, test } from 'bun:test'
import { parseFence, runQuery, typedRows } from '../shared/data/query'
import { BOARD_OPTIONS, boardChanges, boardFromData, boardMark, boardNote, isDataBoard, moveItem, parseBoard, placeOf, restoreBoard, type Arrangement } from '../src/chat/blocks/boardCard'
import type { BlockData } from '../src/plugins/api'

const SOURCE = `## To do
Write tests | boardCard
- Ship it
Tidy up

## Doing
Draw the card
## Done`

const board = parseBoard(SOURCE)

/** What block.data() would give for typed rows. */
function data(source: string): BlockData {
  const { query, options } = parseFence(source, BOARD_OPTIONS)
  const result = runQuery(typedRows(query), query)
  return { ...result, options } as unknown as BlockData
}

describe('board', () => {
  test('columns, items and notes', () => {
    expect(board.lanes).toEqual(['To do', 'Doing', 'Done'])
    expect(board.items[0]).toEqual({ text: 'Write tests', note: 'boardCard' })
    expect(board.items[1]).toEqual({ text: 'Ship it', note: '' })
    expect(board.start).toEqual([[0, 1, 2], [3], []])
    expect(parseBoard('## A\n#12 fix').items[0]!.text).toBe('#12 fix')
  })

  test('says what is wrong', () => {
    expect(() => parseBoard('')).toThrow('needs columns')
    expect(() => parseBoard('Loose item\n## A')).toThrow('Start with a column')
    expect(() => parseBoard('##\nx')).toThrow('needs a name')
    expect(() => parseBoard('## A\n## a')).toThrow('two "a" columns')
    expect(() => parseBoard('## A\n| note')).toThrow('no item')
    expect(() => parseBoard(Array.from({ length: 13 }, (_, i) => `## c${i}`).join('\n'))).toThrow('up to 12')
    expect(() => parseBoard(`## A\n${'x\n'.repeat(201)}`)).toThrow('up to 200')
  })

  test('data lines choose the lane', () => {
    const source = 'lanes: status\nnote: who\norder: To do, Doing, Done\nrows:\ntask,status,who\nOne,Done,Ann\nTwo,to do,\nThree,,Bo'
    expect(isDataBoard(source)).toBe(true)
    expect(isDataBoard(SOURCE)).toBe(false)
    expect(isDataBoard('## A\nfrom: me')).toBe(false)
    const made = boardFromData(data(source))
    expect(made.lanes).toEqual(['To do', 'Doing', 'Done', '(none)'])
    expect(made.start.map((ids) => ids.map((id) => made.items[id]!.text))).toEqual([['Two'], [], ['One'], ['Three']])
    expect(made.items[made.start[2]![0]!]!.note).toBe('Ann')
    expect(() => boardFromData(data('rows:\na,b\n1,2'))).toThrow('lanes: status')
    expect(() => boardFromData(data('lanes: nope\nrows:\na,b\n1,2'))).toThrow('no column `nope`')
    expect(() => boardFromData(data('lanes: a\nrows:\na\n1'))).toThrow('column for the items')
  })

  test('moving within and between columns', () => {
    expect(moveItem(board.start, 0, 2, 0)).toEqual([[1, 2], [3], [0]])
    expect(moveItem(board.start, 2, 0, 0)).toEqual([[2, 0, 1], [3], []])
    expect(moveItem(board.start, 3, 0, 99)).toEqual([[0, 1, 2, 3], [], []])
    expect(board.start).toEqual([[0, 1, 2], [3], []])
    expect(placeOf(board.start, 3)).toEqual({ lane: 1, index: 0 })
    expect(() => moveItem(board.start, 9, 0, 0)).toThrow('no item')
    expect(() => moveItem(board.start, 0, 5, 0)).toThrow('no column')
  })

  test('the note says how the board differs, and is empty once moved back', () => {
    expect(boardNote(board, board.start)).toBe('')
    const moved = moveItem(board.start, 0, 1, 1)
    expect(boardNote(board, moved)).toBe('On the board I moved "Write tests" from To do to Doing (2nd of 2).')
    expect(boardNote(board, moveItem(moved, 0, 0, 0))).toBe('')
    expect(boardChanges(board, moveItem(board.start, 2, 0, 0))).toEqual(['moved "Tidy up" to 1st of 3 in To do'])
    // One leaving a column doesn't count as reordering those it left behind.
    expect(boardChanges(board, moveItem(board.start, 1, 2, 0))).toEqual(['moved "Ship it" from To do to Done'])
  })

  test('the changes are enough to rebuild the board', () => {
    const many = parseBoard('## A\na\nb\nc\nd\n## B\ne\nf')
    let state: Arrangement = many.start
    for (const [id, lane, index] of [[0, 1, 1], [3, 0, 0], [4, 0, 2], [1, 0, 3]] as const) state = moveItem(state, id, lane, index)
    // Take out what was said to have moved, then put each back where it was said to be.
    const said = boardChanges(many, state).map((line) => {
      const name = /"(.)"/.exec(line)![1]!
      const lane = many.lanes.indexOf(/(?:to|in) ([AB])(?: \(|$)/.exec(line)![1]!)
      return { id: many.items.findIndex((i) => i.text === name), lane, at: Number(/(\d+)(?:st|nd|rd|th)/.exec(line)![1]) - 1 }
    })
    const rebuilt = many.start.map((ids) => ids.filter((id) => !said.some((s) => s.id === id)))
    for (const s of [...said].sort((a, b) => a.at - b.at)) rebuilt[s.lane]!.splice(s.at, 0, s.id)
    expect(rebuilt).toEqual(state)
  })

  test('a long list of moves fits what a card may tell', () => {
    const long = parseBoard(`## A\n${Array.from({ length: 60 }, (_, i) => `A fairly long item name number ${i}`).join('\n')}\n## B`)
    const all = long.start[0]!.reduce<Arrangement>((state, id) => moveItem(state, id, 1, id), long.start)
    const note = boardNote(long, all)
    expect(note.length).toBeLessThanOrEqual(1000)
    expect(note).toMatch(/and made \d+ more moves not listed here\.$/)
  })

  test('a kept arrangement comes back only for the same board', () => {
    const order = moveItem(board.start, 0, 2, 0)
    expect(restoreBoard(board, { mark: boardMark(board), order })).toEqual(order)
    expect(restoreBoard(parseBoard(`${SOURCE}\nExtra`), { mark: boardMark(board), order })).toEqual([[0, 1, 2], [3], [4]])
    expect(restoreBoard(board, { mark: boardMark(board), order: [[0, 0, 1], [3], []] })).toEqual(board.start)
    expect(restoreBoard(board, null)).toEqual(board.start)
  })
})
