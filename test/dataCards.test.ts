import { describe, expect, test } from 'bun:test'
import { parseFence } from '../shared/data/query'
import { CHART_OPTIONS, chartFromData, isDataChart, sourceLine } from '../src/chat/blocks/dataChart'
import { changed, liesDown } from '../src/chat/blocks/chart'
import { placeCard } from '../src/chat/blocks/hover'
import { tableView, totalColumns } from '../src/chat/blocks/tableView'
import { loadData } from '../src/data/load'
import type { BlockData } from '../src/plugins/api'

const load = async (source: string, options = CHART_OPTIONS): Promise<BlockData> => {
  const fence = parseFence(source, options)
  return { ...(await loadData(fence.query, null)), options: fence.options }
}
const chart = async (source: string) => chartFromData(source, await load(source))
const SALES = 'rows:\nmonth,region,sales\n2026-01,North,3\n2026-01,South,5\n2026-02,North,4'

test('upright bars lie down where a narrow card would drop their long names', () => {
  const rituals = ['Ritual one', 'Ritual two', 'Ritual three', 'Ritual four', 'Ritual five', 'Ritual six']
  expect([liesDown(rituals, 230), liesDown(rituals, 700), liesDown(['Q1', 'Q2', 'Q3', 'Q4'], 230)]).toEqual([true, false, false])
})

test('the change from the point before is said with its sign', () => {
  expect([changed(12, 9, ''), changed(9, 12, '%'), changed(5, 5, ''), changed(5, null, '')]).toEqual(['+3', '−3%', '±0', ''])
})

describe('chart from data', () => {
  test('the typed format is still read the old way', () => {
    expect(isDataChart('x: a, b\nfrom: 1, 2')).toBe(false)
    expect(isDataChart('x: a, b\nrows: 1, 2')).toBe(false)
    expect(isDataChart('from: data/a.csv')).toBe(true)
    expect(isDataChart('type: bar\nrows:\na\n1')).toBe(true)
  })

  test('the second group makes the series, with gaps where there is nothing', async () => {
    const { chart: c } = await chart(`type: bar\ngroup: month, region\nvalue: sum(sales) as sales\n${SALES}`)
    expect(c).toEqual({ type: 'bar', labels: ['2026-01', '2026-02'], series: [{ name: 'North', values: [3, 4] }, { name: 'South', values: [5, null] }] })
  })

  test('a second group stays in view even when no x has two of it', async () => {
    const { chart: c } = await chart('group: month, region\nvalue: sum(sales)\nrows:\nmonth,region,sales\n2026-01,North,3\n2026-02,South,5')
    expect(c.series).toEqual([{ name: 'North', values: [3, null] }, { name: 'South', values: [null, 5] }])
  })

  test('grouping by numbers puts the group on the x axis', async () => {
    const { chart: c } = await chart('group: year\nvalue: count()\nrows:\nyear,n\n2025,1\n2026,2\n2026,3')
    expect([c.labels, c.series]).toEqual([['2025', '2026'], [{ name: 'count()', values: [1, 2] }]])
  })

  test('x, y and color pick columns', async () => {
    const { chart: c } = await chart(`x: region\ny: sales\ncolor: month\n${SALES}`)
    expect(c.labels).toEqual(['North', 'South'])
    expect(c.series.map((s) => s.name)).toEqual(['2026-01', '2026-02'])
  })

  test('more than eight series become Other, only when adding them is right', async () => {
    const rows = `rows:\nk,s,n\n${Array.from({ length: 10 }, (_, i) => `a,s${i},${i + 1}`).join('\n')}`
    const summed = await chart(`group: k, s\nvalue: sum(n)\n${rows}`)
    expect(summed.chart.series.map((s) => s.name)).toEqual(['s3', 's4', 's5', 's6', 's7', 's8', 's9', 'Other'])
    expect(summed.chart.series.at(-1)!.values).toEqual([6])
    expect(summed.notes).toEqual(['3 series are added together as "Other".'])
    await expect(chart(`group: k, s\nvalue: avg(n)\n${rows}`)).rejects.toThrow("can't be added together")
    const donut = await chart(`type: donut\ngroup: s\nvalue: count()\n${rows}`)
    expect(donut.chart.labels).toHaveLength(8)
  })

  test('mistakes', async () => {
    await expect(chart('rows:\nm,n\na,1\na,2')).rejects.toThrow('appears more than once')
    await expect(chart('rows:\na,b\nx,y')).rejects.toThrow('no number column')
    await expect(chart(`type: pie\n${SALES}`)).rejects.toThrow("isn't a chart type")
    await expect(chart(`where: sales > 100\n${SALES}`)).rejects.toThrow('No rows')
    await expect(chart(`x: regon\n${SALES}`)).rejects.toThrow('no column `regon`')
  })
})

describe('loading', () => {
  const query = (from: string) => parseFence(`from: ${from}`).query
  const bytes = (text: string) => async () => new TextEncoder().encode(text)

  test('a file is read from the chat folder', async () => {
    const asked: string[][] = []
    const data = await loadData(query('data/a.csv'), '/p', async (folder, file) => {
      asked.push([folder, file])
      return new TextEncoder().encode('n\n1\n2')
    })
    expect(asked).toEqual([['/p', 'data/a.csv']])
    expect(data.rows).toEqual([[1], [2]])
    expect(sourceLine(data)).toStartWith('data/a.csv · 2 rows · read ')
  })

  test('what is refused is never read', async () => {
    const never = async () => {
      throw new Error('read')
    }
    await expect(loadData(query('a.csv'), null, never)).rejects.toThrow('no folder')
    await expect(loadData(query('.env'), '/p', never)).rejects.toThrow("isn't a .csv")
    await expect(loadData(query('https://x.test/a.csv'), '/p', never)).rejects.toThrow("isn't a file")
    await expect(loadData(query('a.csv'), '/p', async () => Promise.reject('there is no file a.csv'))).rejects.toThrow('There is no file a.csv.')
    expect((await loadData(query('a.json'), '/p', bytes('[{"a":1}]'))).rows).toEqual([[1]])
  })
})

describe('table', () => {
  const rows = Array.from({ length: 60 }, (_, i) => `r${i},${i % 3 === 0 ? '' : i}`).join('\n')

  test('filter, sort, pages and totals', async () => {
    const data = await load(`totals: n\nrows:\nname,n\n${rows}`, ['totals', 'page'])
    const totals = totalColumns(data)
    const first = tableView(data, { filter: '', sort: null, page: 0 }, totals)
    expect([first.rows.length, first.pages, first.matching, first.first]).toEqual([25, 3, 60, 1])
    expect(first.totals![0]).toBeNull()
    const down = tableView(data, { filter: '', sort: { column: 1, descending: true }, page: 9 }, totals)
    expect([down.page, down.rows.at(-1)![1]]).toEqual([2, null])
    const found = tableView(data, { filter: 'R5', sort: null, page: 0 }, totals)
    expect(found.matching).toBe(11)
    expect(found.totals![1]).toBe(5 + 50 + 52 + 53 + 55 + 56 + 58 + 59)
  })

  test('a total needs a number column', async () => {
    const data = await load('totals: name\nrows:\nname,n\na,1', ['totals'])
    expect(() => totalColumns(data)).toThrow("isn't a number column")
  })
})

describe('hover card', () => {
  const window = { width: 800, height: 600 }
  const card = { width: 100, height: 40 }

  test('sits beside the pointer and flips near an edge', () => {
    expect(placeCard({ x: 100, y: 100 }, card, window)).toEqual({ left: 112, top: 112 })
    expect(placeCard({ x: 760, y: 590 }, card, window)).toEqual({ left: 648, top: 538 })
    expect(placeCard({ x: 5, y: 5 }, { width: 900, height: 40 }, window).left).toBe(6)
    // At the edge of the reply card it mirrors, though the window has room.
    expect(placeCard({ x: 380, y: 100 }, card, window, 400).left).toBe(380 - 12 - card.width)
    // Unless the other side is off the window: a card too narrow for it is overhung.
    expect(placeCard({ x: 40, y: 100 }, card, window, 90).left).toBe(52)
  })
})
