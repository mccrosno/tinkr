import { describe, expect, test } from 'bun:test'
import { parseDashboard } from '../src/chat/blocks/dashboard'
import { columnsAt, growth, packSections, type CardSize } from '../src/chat/blocks/dashboardLayout'

const cards = (...sizes: CardSize[]) => sizes.map((size) => ({ size }))
const shape = (rows: ReturnType<typeof packSections>) => rows.map((row) => row.map((c) => `${c.sections.join('+')}x${c.span}`).join(' '))

describe('dashboard packing', () => {
  test('every row is filled, whatever the cards and the columns', () => {
    const sizes: CardSize[] = ['small', 'medium', 'wide']
    for (const columns of [1, 2, 3]) {
      for (const fixed of [false, true]) {
        for (let n = 0; n < 3 ** 5; n++) {
          const list = cards(...Array.from({ length: 5 }, (_, i) => sizes[Math.floor(n / 3 ** i) % 3]!))
          const rows = packSections(list, columns, fixed)
          for (const row of rows) expect(row.reduce((sum, c) => sum + c.span, 0)).toBe(columns)
          const placed = rows.flatMap((row) => row.flatMap((c) => c.sections))
          expect([...placed].sort()).toEqual([0, 1, 2, 3, 4])
          if (fixed) expect(placed).toEqual([0, 1, 2, 3, 4])
        }
      }
    }
  })

  test('figures stack beside a chart, and share a row among themselves', () => {
    expect(shape(packSections(cards('small', 'small', 'medium'), 2))).toEqual(['0+1x1 2x1'])
    expect(shape(packSections(cards('small', 'small', 'wide'), 2))).toEqual(['0x1 1x1', '2x2'])
    expect(shape(packSections(cards('small', 'wide'), 3))).toEqual(['0x3', '1x3'])
  })

  test('where the charts pair up, figures are a strip above them', () => {
    expect(shape(packSections(cards('small', 'small', 'medium', 'medium', 'wide'), 2))).toEqual(['0x1 1x1', '2x1 3x1', '4x2'])
  })

  test('a card is brought forward to fill a row, unless the order is fixed', () => {
    expect(shape(packSections(cards('medium', 'wide', 'medium'), 2))).toEqual(['0x1 2x1', '1x2'])
    expect(shape(packSections(cards('medium', 'wide', 'medium'), 2, true))).toEqual(['0x2', '1x2', '2x2'])
  })

  test('narrow cards have one column', () => {
    expect([250, 460, 600, 900].map((w) => columnsAt(w, 3))).toEqual([1, 1, 2, 3])
    expect(shape(packSections(cards('small', 'small', 'medium'), 1))).toEqual(['0x1', '1x1', '2x1'])
  })

  test('size, span and order are read from the lines', () => {
    const dash = parseDashboard('order: fixed\n=== chart A\nsize: wide\n=== stats B\nspan: 2\n=== table C\nwide: no\n=== chart D\nsize: huge\nrows:\nspan: 1')
    expect(dash.fixed).toBe(true)
    expect(dash.sections.map((s) => [s.size, s.span])).toEqual([['wide', undefined], ['small', 2], ['medium', undefined], ['medium', undefined]])
    expect(dash.sections[3]!.lines).toEqual(['size: huge', 'rows:', 'span: 1'])
  })

  test('only what can grow is stretched to the tallest', () => {
    expect(growth([300, 180, 100], [false, true, false])).toEqual([0, 120, 0])
  })
})
