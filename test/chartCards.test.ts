import { describe, expect, test } from 'bun:test'
import { parseFence } from '../shared/data/query'
import { BUILT_IN_CHART_TYPES, typedData } from '../src/chat/blocks/chartBlock'
import { chartTypeName, dateTicks, heatmapFrom, histogramFrom, inUnit, optionLines, parseLook, perColumn, scatterFrom, shade, stack, valueScale, xScale } from '../src/chat/blocks/chartModel'
import { chartTypeFor, registerChartType } from '../src/chat/blocks/chartTypes'
import { CHART_OPTIONS, shapeChart } from '../src/chat/blocks/dataChart'
import { parseChart } from '../src/chat/blocks/parse'
import { blockFor, registerBlock } from '../src/chat/blocks/registry'
import { isDataStats, STATS_OPTIONS, statsFromData } from '../src/chat/blocks/statsData'
import { groupChoices, groupColumn, pickedText, tableView, totalColumns, type TableState } from '../src/chat/blocks/tableView'
import { loadData } from '../src/data/load'
import type { BlockData } from '../src/plugins/api'

const load = async (source: string, options = CHART_OPTIONS): Promise<BlockData> => {
  const fence = parseFence(source, options)
  return { ...(await loadData(fence.query, null)), options: fence.options }
}

describe('chart lines', () => {
  test('type names, in either order', () => {
    expect(['Bar Horizontal', 'bar  stacked', 'heatmap'].map(chartTypeName)).toEqual(['horizontal bar', 'stacked bar', 'heatmap'])
    expect(BUILT_IN_CHART_TYPES.map((t) => t.name)).toEqual(['line', 'area', 'bar', 'stacked bar', 'horizontal bar', 'donut', 'scatter', 'histogram', 'heatmap'])
  })

  test('look: repeated lines are all kept, and rows are left alone', () => {
    const found = optionLines('line: 90 | target\nline: 120\nnote: 2026-04 | new vendor\nheight: tall\nscale: log\nrows:\nline: 3', ['line', 'note', 'height', 'scale'])
    const look = parseLook(found)
    expect(look.lines).toEqual([{ value: 90, label: 'target' }, { value: 120, label: '' }])
    expect([look.notes, look.height, look.log]).toEqual([[{ x: '2026-04', label: 'new vendor' }], 340, true])
    expect(() => parseLook({ height: ['9'] })).toThrow('height')
    expect(() => parseLook({ line: ['soon'] })).toThrow('number | label')
  })

  test('units, shared or by column', () => {
    const units = perColumn('Average minutes m, $', ['Outages', 'Average minutes'])
    expect([units('Average minutes'), units('Outages'), units('Outages', false)]).toEqual(['m', '$', ''])
    expect([inUnit('-5', '$'), inUnit('90', 'm'), inUnit('3', 'outages'), inUnit('–', 'm')]).toEqual(['-$5', '90m', '3 outages', '–'])
  })

  test('the typed format takes the new lines, and a series with their name stays a series', () => {
    const chart = parseChart('type: area\nx: a, b\nunit: ms\nline: 5 | goal\nheight: 300\nErrors: 1, -', ['unit', 'line', 'height'])
    expect(chart.series).toEqual([{ name: 'Errors', values: [1, null] }])
    expect(chart.options).toEqual({ unit: ['ms'], line: ['5 | goal'], height: ['300'] })
    expect(parseChart('x: a, b\nline: 1, 2\nunit: 3, 4', ['unit', 'line']).series.map((s) => s.name)).toEqual(['line', 'unit'])
    expect(typedData(parseChart('type: scatter\nx: 1, 2\ny: 3, 4')).columns.map((c) => c.type)).toEqual(['number', 'number'])
  })
})

describe('scales', () => {
  test('without zero the scale fits the data, so 99.1 to 99.99 is not flat', () => {
    const fit = valueScale([99.1, 99.99])
    expect(fit.low).toBeGreaterThan(98)
    expect(fit.at(99.1)).toBeLessThan(fit.at(99.99)! - 0.3)
    expect(valueScale([99.1, 99.99], { zero: true }).low).toBe(0)
  })
  test('log marks the powers of ten, and cannot place zero', () => {
    const scale = valueScale([2, 900], { log: true })
    expect([scale.low, scale.high, scale.at(10), scale.at(0)]).toEqual([1, 1000, 1 / 3, null])
    expect(() => valueScale([0, -1], { log: true })).toThrow('above zero')
  })

  test('a date axis is marked in months, a year axis in whole years', () => {
    const marks = dateTicks(Date.UTC(2026, 0, 1), Date.UTC(2026, 5, 1), 8)
    expect(marks.map((m) => m.label)).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'])
    expect(xScale([2025, 2026], false, 5).marks.map((m) => m.label)).toEqual(['2025', '2026'])
  })

  test('stacking goes up and down from zero, with gaps', () => {
    expect(stack([{ values: [1, -1] }, { values: [2, null] }, { values: [3, -2] }])).toEqual([[[0, 1], [0, -1]], [[1, 3], null], [[3, 6], [-1, -3]]])
  })

  test('a number or date x column gives the axis its places', async () => {
    const source = 'rows:\nday,n\n2026-01-01,1\n2026-01-05,2'
    expect(shapeChart(source, await load(source)).x).toEqual({ date: true, values: [Date.UTC(2026, 0, 1), Date.UTC(2026, 0, 5)] })
    const words = 'rows:\nk,n\na,1'
    expect(shapeChart(words, await load(words)).x).toBeUndefined()
  })
})

describe('scatter, histogram, heatmap', () => {
  test('every row is a point, and missing ones are counted', async () => {
    const points = scatterFrom(await load('color: region\nrows:\nregion,customers,minutes\nNorth,10,5\nSouth,10,6\nNorth,3,'))
    expect(points.points.map((p) => [p.x, p.y, p.series])).toEqual([[10, 5, 0], [10, 6, 1]])
    expect([points.xName, points.yName, points.notes]).toEqual(['customers', 'minutes', ['1 point with a missing value is not drawn.']])
  })

  test('more than eight colors become Other without losing points', async () => {
    const rows = Array.from({ length: 12 }, (_, i) => `g${i},${i},${i}`).join('\n')
    const points = scatterFrom(await load(`color: g\nrows:\ng,a,b\n${rows}`))
    expect([points.series.length, points.series.at(-1), points.points.length]).toEqual([8, 'Other', 12])
  })

  test('histogram bins hold every value', async () => {
    const data = await load('rows:\nid,minutes\na,0\nb,29\nc,30\nd,90\ne,')
    const bins = histogramFrom(data, 3)
    expect([bins.edges, bins.counts, bins.total]).toEqual([[0, 30, 60, 90], [2, 1, 1], 4])
    expect(bins.notes).toEqual(['1 row without a value is left out.'])
    const own = histogramFrom(data)
    expect(own.counts.reduce((a, b) => a + b)).toBe(4)
  })

  test('heatmap from two groups, in the sides own order, with empty cells', async () => {
    const data = await load('group: day, hour\nvalue: count() as n\nrows:\nday,hour\nMon,10\nMon,2\nTue,2\nTue,2')
    const grid = heatmapFrom(data, ['day', 'hour'])
    expect([grid.xs, grid.ys, grid.cells]).toEqual([['Mon', 'Tue'], ['2', '10'], [[1, 2], [1, null]]])
    expect([shade(grid.low, grid.low, grid.high), shade(grid.high, grid.low, grid.high)]).toEqual([12, 100])
  })

  test('heatmap of a typed chart: a row of cells per series', () => {
    const grid = heatmapFrom(typedData(parseChart('type: heatmap\nx: a, b\nMon: 1, 2\nTue: 3, -')))
    expect([grid.xs, grid.ys, grid.cells]).toEqual([['a', 'b'], ['Mon', 'Tue'], [[1, 2], [3, null]]])
  })
})

describe('chart types', () => {
  test('a plugin replaces one until it is unloaded, and chart blocks are redrawn', () => {
    const block = registerBlock('chat', true, { name: 'chart', render: () => {} })
    const built = registerChartType('chat', { name: 'line', draw: () => {} })
    const before = blockFor('chart')!.def
    const mine = registerChartType('mine', { name: 'line', draw: () => {} })
    expect(chartTypeFor('line')!.plugin).toBe('mine')
    expect(blockFor('chart')!.def).not.toBe(before)
    mine.dispose()
    expect(chartTypeFor('line')!.plugin).toBe('chat')
    built.dispose()
    expect(chartTypeFor('line')).toBeUndefined()
    block.dispose()
    expect(blockFor('chart')).toBeUndefined()
    expect(() => registerChartType('mine', { name: 'Radar!', draw: () => {} })).toThrow("can't name")
    expect(() => registerChartType('mine', { name: 'radar', options: ['max-r'], draw: () => {} })).toThrow("can't name")
  })
})

describe('table groups and picked rows', () => {
  const source = 'totals: minutes\nrowgroups: region\nrows:\nregion,opened,minutes\nNorth,a,5\nSouth,b,20\nNorth,c,7\nEast,d,1'
  const options = ['totals', 'page', 'rowgroups']
  const state = (more: Partial<TableState> = {}): TableState => ({ filter: '', sort: null, page: 0, group: 0, ...more })

  test('headings with counts and totals, ordered by the total being sorted', async () => {
    const data = await load(source, options)
    expect([groupColumn(data), groupChoices(data)]).toEqual([0, [0]])
    const view = tableView(data, state({ sort: { column: 2, descending: true } }), totalColumns(data))
    expect(view.lines.flatMap((l) => (l.heading ? [[l.heading.key, l.heading.count, l.heading.totals[2]]] : []))).toEqual([['South', 1, 20], ['North', 2, 12], ['East', 1, 1]])
    expect([view.groups, view.rows.length, view.totals![2]]).toEqual([3, 4, 33])
    const closed = tableView(data, state({ open: new Map([['North', false]]) }))
    expect(closed.rows.map((r) => r[1])).toEqual(['d', 'b'])
    // Closed rows are still part of the table.
    expect(closed.all.length).toBe(4)
  })

  test('a page that starts mid-group says which group', async () => {
    const data = await load(`page: 3\nrows:\ng,n\n${'a,1\n'.repeat(7)}`, options)
    const view = tableView(data, state({ page: 1 }))
    expect(view.lines[0]!.heading).toMatchObject({ key: 'a', continued: true })
    expect(view.rows.length).toBe(3)
  })

  test('what is told names every column, and counts what does not fit', async () => {
    const data = await load(source, options)
    expect(pickedText(data, [data.rows[0]!])).toBe('Picked 1 row. region: North, opened: a, minutes: 5')
    const long = pickedText(data, Array.from({ length: 100 }, () => data.rows[0]!))
    expect(long.length).toBeLessThanOrEqual(1000)
    expect(long).toContain('more picked rows too long to list here')
  })
})

describe('stats from data', () => {
  const stats = async (source: string) => statsFromData(source, await load(source, STATS_OPTIONS))
  const rows = 'rows:\nmonth,Outages,Minutes\n2026-01,3,100\n2026-02,5,88'

  test('the typed format is told apart', () => {
    expect(isDataStats('from | 3\nOpen | 7')).toBe(false)
    expect(isDataStats('from: here | 3')).toBe(false)
    expect(isDataStats('from: a.csv')).toBe(true)
    expect(isDataStats('rows:\na\n1')).toBe(true)
  })

  test('the last row, its change and the history', async () => {
    const { tiles, labels, current } = await stats(`good: down\nunit: Minutes m\nwarn: Outages > 4\n${rows}`)
    expect(current).toBe('2026-02')
    expect(labels).toEqual(['2026-01', '2026-02'])
    expect(tiles[0]).toMatchObject({ value: '5', state: 'warn', values: [3, 5], change: { text: '▲ 2 vs 2026-01 · worse', tone: 'danger' }, limit: { text: '⚠ over the limit of 4' } })
    expect(tiles[1]).toMatchObject({ value: '88m', state: 'ok', limit: null, change: { text: '▼ 12m vs 2026-01 · better' } })
  })

  test('without good: the change has no color, and danger wins over warn', async () => {
    const { tiles } = await stats(`warn: > 1\ndanger: Outages >= 5\n${rows}`)
    expect(tiles[0]!.change!.tone).toBeNull()
    expect(tiles[0]!.limit).toEqual({ state: 'danger', text: '✖ at the critical limit of 5 or over' })
    expect(tiles[1]!.state).toBe('warn')
    expect((await stats(`compare: none\n${rows}`)).tiles[0]!.change).toBeNull()
  })

  test('totals of a file, and mistakes', async () => {
    const one = await stats('value: count() as Outages\nrows:\na\n1\n2')
    expect([one.tiles[0]!.value, one.tiles[0]!.change, one.current]).toEqual(['2', null, null])
    await expect(stats(`good: sideways\n${rows}`)).rejects.toThrow('up or down')
    await expect(stats(`warn: Outage > 1\n${rows}`)).rejects.toThrow('no column `Outage`')
    await expect(stats('rows:\na\nx')).rejects.toThrow('no number')
  })
})
