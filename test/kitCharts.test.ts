import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { color, gridStep, runsOf } from '../src/chat/blocks/chart'
import { CHART_COMPONENTS } from '../src/kit/components/charts'
import {
  cellAt,
  chartData,
  heatGrid,
  heatLayout,
  heatShade,
  indexAt,
  pointRows,
  regionsOf,
  ringShape,
  sameChartData,
  seriesColor,
  seriesPaths,
  sparkShape,
  xyLayout,
  yScale,
} from '../src/kit/components/charts/data'
import { heatmap } from '../src/kit/components/charts/heatmap'
import { ringGauge } from '../src/kit/components/charts/ring'
import { sparkline, sparkSummary } from '../src/kit/components/charts/sparkline'
import { areaChart, lineChart } from '../src/kit/components/charts/xy'
import { FakeResizeObserver, installDom, settle } from './dom'
import { TRAP, checkContract, newKit } from './kitHarness'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

const key = (el: Element, name: string) => el.dispatchEvent(new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))

/** Make a component, give its plot a width and wait for the drawing. */
async function drawn(def: typeof lineChart, props: Record<string, unknown>, width = 400) {
  const { kit } = newKit()
  kit.register('tk', true, def)
  const handle = kit.create(`tk-${def.name}`, props, 'me')
  document.body.append(handle.el)
  const box = handle.el.querySelector(`[class$='-plot']`)!
  FakeResizeObserver.resize(box, width, 160)
  await settle()
  return { kit, handle, box }
}

describe('the engine pieces the components share', () => {
  test('runsOf lifts the pen over gaps and leaves out empty stretches', () => {
    const values = [1, null, 2, 3, null, null, 4]
    expect(runsOf([0, 1, 2, 3, 4, 5, 6], (i) => values[i] !== null)).toEqual([[0], [2, 3], [6]])
    expect(runsOf([0, 1], () => false)).toEqual([])
  })
  test('gridStep walks a grid in four directions, Home and End along the row', () => {
    expect(gridStep('ArrowRight', -1, 3, 2)).toBe(0)
    expect(gridStep('ArrowRight', 0, 3, 2)).toBe(1)
    expect(gridStep('ArrowDown', 1, 3, 2)).toBe(4)
    expect(gridStep('ArrowDown', 4, 3, 2)).toBe(4)
    expect(gridStep('End', 3, 3, 2)).toBe(5)
    expect(gridStep('Home', 5, 3, 2)).toBe(3)
    expect(gridStep('x', 0, 3, 2)).toBeNull()
  })
  test('series colors follow the engine: accent alone, chart colors in order, a tone wins', () => {
    const one = chartData(['a'], [{ name: 'x', values: [1] }])
    const three = chartData(['a'], [{ name: 'x', values: [1] }, { name: 'y', values: [2] }, { name: 'z', values: [3], tone: 'muted' }])
    expect(seriesColor(one, 0)).toBe(color(one, 0))
    expect(seriesColor(one, 0)).toBe('var(--tk-accent)')
    expect(seriesColor(three, 1)).toBe('var(--tk-chart-2)')
    expect(seriesColor(three, 2)).toBe('var(--tk-text-muted)')
  })
})

describe('chart data', () => {
  test('props become the engine model: gaps, padding, numbered labels, bad entries dropped', () => {
    const data = chartData(['a', 'b', 'c'], [{ name: 'x', values: [1, 'nope', Infinity, 4] }, null, 'junk', { values: [2], dashed: true, tone: 'red; background:url(x)' }])
    expect(data.labels).toEqual(['a', 'b', 'c'])
    expect(data.series).toEqual([
      { name: 'x', values: [1, null, null], dashed: false, tone: null },
      { name: 'Series 2', values: [2, null, null], dashed: true, tone: null },
    ])
    expect(chartData(undefined, [{ name: 'x', values: [5, 6] }]).labels).toEqual(['1', '2'])
  })
  test('more than eight series are left out and counted', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ name: `s${i}`, values: [i] }))
    const data = chartData(['a'], many)
    expect(data.series.length).toBe(8)
    expect(data.dropped).toBe(2)
  })
  test('equal data in new arrays is the same data', () => {
    const a = chartData(['a', 'b'], [{ name: 'x', values: [1, null] }])
    expect(sameChartData(a, chartData(['a', 'b'], [{ name: 'x', values: [1, null] }]))).toBe(true)
    expect(sameChartData(a, chartData(['a', 'b'], [{ name: 'x', values: [1, 2] }]))).toBe(false)
    expect(sameChartData(a, chartData(['a', 'b'], [{ name: 'x', values: [1, null], dashed: true }]))).toBe(false)
  })
  test('the y scale is the engine\'s unless an end is fixed', () => {
    expect(yScale([3, 7], { zero: true }).ticks[0]).toBe(0)
    expect(yScale([980, 1020], { zero: false }).low).toBeGreaterThan(900)
    const fixed = yScale([5, 50], { zero: true, min: 10, max: 40 })
    expect([fixed.low, fixed.high]).toEqual([10, 40])
    expect(fixed.ticks.every((t) => t >= 10 && t <= 40)).toBe(true)
    expect(fixed.at(25)).toBeCloseTo(0.5)
    // One fixed end: the other comes from the data.
    const top = yScale([5, 50], { zero: false, max: 100 })
    expect(top.high).toBe(100)
    expect(top.low).toBeLessThanOrEqual(5)
    // Data wholly past a fixed end still leaves a plot with height.
    const past = yScale([500], { zero: false, max: 10 })
    expect(past.high).toBe(10)
    expect(past.low).toBeLessThan(10)
  })
  test('a point maps to the label under it; off the plot is -1', () => {
    const layout = xyLayout(420, 160, 4, yScale([0, 10], { zero: true }), '')
    expect(indexAt(layout.left - 1, layout)).toBe(-1)
    expect(indexAt(layout.left + 1, layout)).toBe(0)
    expect(indexAt(layout.x(2), layout)).toBe(2)
    expect(indexAt(419, layout)).toBe(3)
    expect(indexAt(421, layout)).toBe(-1)
    expect(layout.y(10)).toBe(layout.top)
    expect(layout.y(0)).toBe(layout.bottom)
    // Values past the scale stay on the plot.
    expect(layout.y(1000)).toBe(layout.top)
  })
  test('series paths: one line with the pen lifted, a dot for a lone point, an area down to its base', () => {
    const values = [1, 2, null, 3, null, 4, 5]
    const p = seriesPaths(values.length, (i) => values[i] !== null, (i) => i * 10, (i) => values[i]!, () => 0)
    expect(p.line).toBe('M0 1L10 2M30 3M50 4L60 5')
    expect(p.alone).toEqual([3])
    expect(p.area).toBe('M0 1L10 2L10 0L0 0ZM50 4L60 5L60 0L50 0Z')
    expect(seriesPaths(2, () => true, (i) => i, () => 0).area).toBe('')
  })
  test('hover rows: values with units, the change, and a total when stacked', () => {
    const data = chartData(['a', 'b'], [{ name: 'x', values: [10, 12] }, { name: 'y', values: [5, null] }])
    expect(pointRows(data, [0, 1], 1, 'ms', false)).toEqual([
      { label: 'x', value: '12ms (+2ms)', color: 'var(--tk-chart-1)' },
      { label: 'y', value: '–', color: 'var(--tk-chart-2)' },
    ])
    expect(pointRows(data, [0], 1, '', false)).toEqual([
      { label: 'x', value: '12', color: 'var(--tk-chart-1)' },
      { label: 'change', value: '+2' },
    ])
    expect(pointRows(data, [0, 1], 0, '', true).at(-1)).toEqual({ label: 'Total', value: '15' })
  })
  test('regions take labels or indexes, are ordered and kept on the axis', () => {
    const labels = ['a', 'b', 'c', 'd']
    expect(regionsOf([{ from: 'c', to: 'a', label: 'x' }, { from: 2 }, { from: -3, to: 1 }, { from: 9, to: 12 }, { from: 'nope', to: 'b' }, 'junk'], labels)).toEqual([
      { from: 0, to: 2, label: 'x' },
      { from: 2, to: 2, label: '' },
      { from: 0, to: 1, label: '' },
    ])
    expect(regionsOf(undefined, labels)).toEqual([])
  })
})

describe('sparkline, heatmap and gauge arithmetic', () => {
  test('a sparkline is one path, scaled to its values and its baseline', () => {
    const s = sparkShape([1, 3, null, 2], 24)
    expect(s.d).toBe('M0 21L33.3 3M100 12l0.01 0')
    expect(s.last).toEqual({ x: 100, y: 12 })
    expect(s.base).toBeNull()
    // The baseline is kept in view.
    expect(sparkShape([1, 2], 24, 4).base).toBe(3)
    expect(sparkShape([5, 5], 24).d).toBe('M0 12L100 12')
    expect(sparkShape([null], 24)).toEqual({ d: '', last: null, base: null })
    expect(sparkShape([1, 2, null], 24).last).toEqual({ x: 50, y: 3 })
    expect(sparkSummary([3, null, 13])).toBe('3 values, from 3 to 13')
  })
  test('a heatmap grid is padded, numbered and capped at the engine\'s 2,000 cells', () => {
    const g = heatGrid(['r1'], ['c1', 'c2'], [[1, 'x', 3], [null]])
    expect(g.rows).toEqual(['r1', '2'])
    expect(g.cols).toEqual(['c1', 'c2', '3'])
    expect(g.cells).toEqual([[1, null, 3], [null, null, null]])
    expect([g.low, g.high, g.gaps, g.dropped]).toEqual([1, 3, true, 0])
    const big = heatGrid([], [], Array.from({ length: 100 }, () => Array.from({ length: 100 }, () => 1)))
    expect([big.rows.length, big.cols.length, big.dropped]).toEqual([20, 100, 80])
    expect(heatGrid([], [], [[1, 2]], 0, 10).high).toBe(10)
  })
  test('shading is the engine\'s, kept in range when the ends are fixed', () => {
    const g = heatGrid([], [], [[0, 10]])
    expect([heatShade(0, g), heatShade(10, g)]).toEqual([12, 100])
    const fixed = heatGrid([], [], [[-5, 50]], 0, 10)
    expect([heatShade(-5, fixed), heatShade(50, fixed)]).toEqual([12, 100])
  })
  test('the cell at a point', () => {
    const g = heatGrid(['a', 'b'], ['x', 'y', 'z'], [[1, 2, 3], [4, 5, 6]])
    const l = heatLayout(300, g, 20)
    expect(cellAt(l.left + 1, l.top + 1, l)).toBe(0)
    expect(cellAt(l.left + l.wide * 2.5, l.top + 25, l)).toBe(5)
    expect(cellAt(l.left - 1, l.top + 1, l)).toBe(-1)
    expect(cellAt(l.left + 1, l.bottom + 1, l)).toBe(-1)
  })
  test('a ring is a dash of its circle\'s length, empty to full', () => {
    const r = ringShape(25, 100, 56, 6)
    expect(r.radius).toBe(25)
    expect(r.offset).toBeCloseTo(r.length * 0.75)
    expect(ringShape(150, 100, 56, 6).offset).toBe(0)
    expect(ringShape(-1, 100, 56, 6).fraction).toBe(0)
    expect(ringShape(5, 0, 56, 6).fraction).toBe(0)
    // Thicker than the ring can be is brought in.
    expect(ringShape(1, 2, 20, 50).thickness).toBe(9)
  })
})

describe('contracts', () => {
  test('the group exports all five', () => {
    expect(CHART_COMPONENTS.map((c) => c.name)).toEqual(['line-chart', 'area-chart', 'sparkline', 'heatmap', 'ring-gauge'])
  })
  for (const def of CHART_COMPONENTS) {
    test(`tk-${def.name} meets the component contract`, () => {
      checkContract(def)
    })
  }
  test('the examples are plain data', () => {
    for (const def of CHART_COMPONENTS) expect(JSON.parse(JSON.stringify(def.example))).toEqual(def.example as Record<string, unknown>)
  })
})

describe('tk-line-chart and tk-area-chart', () => {
  test('nothing is drawn until the width is known, then one path per series', async () => {
    const { kit } = newKit()
    kit.register('tk', true, lineChart)
    const handle = kit.create('tk-line-chart', lineChart.example, 'me')
    expect(handle.el.querySelectorAll('.tk-line-chart-line').length).toBe(0)
    FakeResizeObserver.resize(handle.el.querySelector('.tk-line-chart-plot')!, 400, 160)
    await settle()
    const lines = handle.el.querySelectorAll('.tk-line-chart-line')
    expect(lines.length).toBe(3)
    expect(lines[2]!.hasAttribute('data-dashed')).toBe(true)
    expect(handle.el.querySelectorAll('.tk-line-chart-region').length).toBe(1)
    expect(handle.el.querySelector('svg')!.getAttribute('width')).toBe('400')
    handle.dispose()
  })
  test('redraws only for a new width of a pixel or more, or new data', async () => {
    const { handle, box } = await drawn(lineChart, lineChart.example!)
    const first = handle.el.querySelector('.tk-line-chart-line')
    FakeResizeObserver.resize(box, 400.6, 160)
    await settle()
    expect(handle.el.querySelector('.tk-line-chart-line')).toBe(first)
    // Equal data in new arrays, and props that don't draw, change nothing drawn.
    handle.update({ series: JSON.parse(JSON.stringify(lineChart.example!.series)), label: 'Other' })
    await settle()
    expect(handle.el.querySelector('.tk-line-chart-line')).toBe(first)
    expect(handle.el.querySelector('svg')!.getAttribute('aria-label')).toContain('Other')
    FakeResizeObserver.resize(box, 402, 160)
    await settle()
    expect(handle.el.querySelector('.tk-line-chart-line')).not.toBe(first)
    expect(handle.el.querySelector('svg')!.getAttribute('width')).toBe('402')
    handle.dispose()
  })
  test('legend items toggle their series and say so', async () => {
    const seen: unknown[] = []
    const { handle } = await drawn(lineChart, { ...lineChart.example, onToggle: (d: unknown) => seen.push(d) })
    const keys = handle.el.querySelectorAll<HTMLButtonElement>('.tk-line-chart-key')
    expect(keys.length).toBe(3)
    const legendBefore = handle.el.querySelector('.tk-line-chart-legend')!.firstElementChild
    keys[1]!.click()
    expect(seen).toEqual([{ name: 'Errors', index: 1, visible: false }])
    expect(keys[1]!.getAttribute('aria-pressed')).toBe('false')
    await settle()
    expect(handle.el.querySelectorAll('.tk-line-chart-line').length).toBe(2)
    // New values keep the legend (and the hidden series hidden).
    handle.update({ series: [{ name: 'Requests', values: [1, 2] }, { name: 'Errors', values: [3, 4] }, { name: 'Target', values: [2, 2], dashed: true, tone: 'muted' }] })
    await settle()
    expect(handle.el.querySelector('.tk-line-chart-legend')!.firstElementChild).toBe(legendBefore)
    expect(handle.el.querySelectorAll('.tk-line-chart-line').length).toBe(2)
    keys[1]!.click()
    await settle()
    expect(handle.el.querySelectorAll('.tk-line-chart-line').length).toBe(3)
    handle.update({ legend: false })
    expect((handle.el.querySelector('.tk-line-chart-legend') as HTMLElement).hidden).toBe(true)
    handle.dispose()
  })
  test('one series has no legend', async () => {
    const { handle } = await drawn(lineChart, { labels: ['a', 'b'], series: [{ name: 'x', values: [1, 2] }] })
    expect((handle.el.querySelector('.tk-line-chart-legend') as HTMLElement).hidden).toBe(true)
    handle.dispose()
  })
  test('arrow keys read the values into the shared hover card; dispose takes it away', async () => {
    const seen: unknown[] = []
    const { handle } = await drawn(lineChart, { ...lineChart.example, onHover: (d: unknown) => seen.push(d) })
    const plot = handle.el.querySelector('svg')!
    key(plot, 'ArrowRight')
    expect(seen).toEqual([{ index: 0, label: 'Jan' }])
    const card = document.querySelector('.tk-hover-card')!
    expect(card).not.toBeNull()
    expect(card.querySelector('strong')!.textContent).toBe('Jan')
    expect(card.querySelectorAll('div').length).toBe(3)
    expect(handle.el.querySelector('.tk-line-chart-crosshair')!.getAttribute('visibility')).toBe('visible')
    expect(handle.el.querySelector('.tk-line-chart-live')!.textContent).toContain('Requests 120')
    key(plot, 'End')
    expect(seen.at(-1)).toEqual({ index: 11, label: 'Dec' })
    key(plot, 'Escape')
    expect(seen.at(-1)).toEqual({ index: -1, label: null })
    expect(document.querySelector('.tk-hover-card')).toBeNull()
    key(plot, 'ArrowRight')
    expect(document.querySelector('.tk-hover-card')).not.toBeNull()
    handle.dispose()
    expect(document.querySelector('.tk-hover-card')).toBeNull()
  })
  test('the pointer is read once a frame, from the place measured when it came in', async () => {
    const seen: { index: number; label: string | null }[] = []
    const { handle } = await drawn(lineChart, { ...lineChart.example, onHover: (d: { index: number; label: string | null }) => seen.push(d) })
    const plot = handle.el.querySelector('svg')!
    plot.dispatchEvent(new window.PointerEvent('pointerenter'))
    for (const x of [100, 200, 399]) plot.dispatchEvent(new window.PointerEvent('pointermove', { clientX: x, bubbles: true }))
    expect(seen).toEqual([])
    await settle()
    // Three moves in one frame: one reading, of the last place.
    expect(seen).toEqual([{ index: 11, label: 'Dec' }])
    plot.dispatchEvent(new window.PointerEvent('pointerleave'))
    expect(seen.at(-1)!.index).toBe(-1)
    expect(document.querySelector('.tk-hover-card')).toBeNull()
    handle.dispose()
  })
  test('a stacked area draws fills and totals', async () => {
    const { handle } = await drawn(areaChart, areaChart.example!)
    expect(handle.el.querySelectorAll('.tk-area-chart-area[data-stacked]').length).toBe(3)
    expect(handle.el.querySelectorAll('.tk-area-chart-line').length).toBe(0)
    key(handle.el.querySelector('svg')!, 'ArrowRight')
    expect(document.querySelector('.tk-hover-card')!.textContent).toContain('Total')
    handle.update({ stacked: false })
    await settle()
    expect(handle.el.querySelectorAll('.tk-area-chart-area:not([data-stacked])').length).toBe(3)
    expect(handle.el.querySelectorAll('.tk-area-chart-line').length).toBe(3)
    handle.dispose()
  })
  test('names, labels and regions are text, never markup', async () => {
    const { handle } = await drawn(lineChart, { labels: [TRAP, 'b'], series: [{ name: TRAP, values: [1, 2] }, { name: 'y', values: [2, 1] }], regions: [{ from: 0, to: 1, label: TRAP }], label: TRAP, unit: TRAP })
    expect(handle.el.querySelector('img')).toBeNull()
    expect(handle.el.querySelector('script')).toBeNull()
    expect(handle.el.querySelector('.tk-line-chart-key span')!.textContent).toBe(TRAP)
    key(handle.el.querySelector('svg')!, 'ArrowRight')
    expect(document.querySelector('.tk-hover-card img, .tk-hover-card script')).toBeNull()
    handle.dispose()
    expect((globalThis as { __trap?: number }).__trap).toBeUndefined()
  })
})

describe('tk-sparkline', () => {
  test('one path, updated in place; no dot or baseline unless asked', () => {
    const { kit } = newKit()
    kit.register('tk', true, sparkline)
    const handle = kit.create('tk-sparkline', { values: [1, 2, 3] }, 'me')
    const paths = handle.el.querySelectorAll('path')
    expect(paths.length).toBe(2)
    expect(handle.el.querySelector('.tk-sparkline-last')!.hasAttribute('hidden')).toBe(true)
    expect(handle.el.querySelector('.tk-sparkline-base')!.hasAttribute('hidden')).toBe(true)
    expect(handle.el.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('3 values, from 1 to 3')
    const line = handle.el.querySelector('.tk-sparkline-line')!
    const before = line.getAttribute('d')
    handle.update({ values: [1, 2, 3] })
    expect(line.getAttribute('d')).toBe(before)
    handle.update({ values: [3, 2, 1], last: true, baseline: 2, tone: 'danger', label: TRAP })
    expect(handle.el.querySelector('.tk-sparkline-line')).toBe(line)
    expect(line.getAttribute('d')).not.toBe(before)
    expect(handle.el.querySelector('.tk-sparkline-last')!.hasAttribute('hidden')).toBe(false)
    expect(handle.el.querySelector('.tk-sparkline-base')!.hasAttribute('hidden')).toBe(false)
    expect(handle.el.querySelector('.tk-sparkline')!.getAttribute('data-tone')).toBe('danger')
    expect(handle.el.querySelector('img, script')).toBeNull()
    handle.dispose()
  })
  test('it watches nothing and listens to nothing', () => {
    const { kit } = newKit()
    kit.register('tk', true, sparkline)
    const watching = [...FakeResizeObserver.all].reduce((n, o) => n + o.targets.size, 0)
    const handles = Array.from({ length: 50 }, (_, i) => kit.create('tk-sparkline', { values: [i, i + 1, i - 1] }, 'me'))
    expect([...FakeResizeObserver.all].reduce((n, o) => n + o.targets.size, 0)).toBe(watching)
    for (const handle of handles) handle.dispose()
  })
})

describe('tk-heatmap', () => {
  const rows = Array.from({ length: 20 }, (_, j) => `row ${j}`)
  const columns = Array.from({ length: 30 }, (_, i) => `c${i}`)
  const values = rows.map((_, j) => columns.map((_, i) => (i === 3 && j === 2 ? null : i + j)))

  test('one cell per value, moved but not made again for a new width', async () => {
    const { handle, box } = await drawn(heatmap as typeof lineChart, { rows, columns, values })
    const cells = handle.el.querySelectorAll('.tk-heatmap-cell')
    expect(cells.length).toBe(600)
    expect(handle.el.querySelectorAll('.tk-heatmap-cell[data-empty]').length).toBe(1)
    const x = cells[1]!.getAttribute('x')
    FakeResizeObserver.resize(box, 700, 160)
    await settle()
    expect(handle.el.querySelectorAll('.tk-heatmap-cell')[1]).toBe(cells[1]!)
    expect(cells[1]!.getAttribute('x')).not.toBe(x)
    // No listener is on a cell: they are plain rects.
    expect(cells[0]!.getAttributeNames().sort()).toEqual(['class', 'height', 'rx', 'style', 'width', 'x', 'y'])
    handle.dispose()
  })
  test('new values repaint the same cells; a new shape makes new ones', async () => {
    const { handle } = await drawn(heatmap as typeof lineChart, { rows, columns, values })
    const cell = handle.el.querySelector('.tk-heatmap-cell')!
    const style = cell.getAttribute('style')
    handle.update({ values: values.map((row) => row.map((v) => (v === null ? null : 60 - v))) })
    expect(handle.el.querySelector('.tk-heatmap-cell')).toBe(cell)
    expect(cell.getAttribute('style')).not.toBe(style)
    handle.update({ rows: ['a', 'b'], values: [[1, 2], [3, 4]], columns: ['x', 'y'] })
    await settle()
    expect(handle.el.querySelectorAll('.tk-heatmap-cell').length).toBe(4)
    handle.dispose()
  })
  test('click and Enter pick a cell; arrows read cells into the hover card', async () => {
    const seen: unknown[] = []
    const { handle } = await drawn(heatmap as typeof lineChart, { rows, columns, values, unit: '%', onPick: (d: unknown) => seen.push(d) })
    const plot = handle.el.querySelector('svg')!
    const layout = heatLayout(400, heatGrid(rows, columns, values), 22)
    // happy-dom puts the drawing at 0,0, so a client point is a point in the drawing.
    plot.dispatchEvent(new window.MouseEvent('click', { clientX: layout.left + layout.wide * 3.5, clientY: layout.top + 22 * 2.5, bubbles: true }))
    expect(seen).toEqual([{ row: 2, col: 3, value: null, rowLabel: 'row 2', colLabel: 'c3' }])
    key(plot, 'ArrowRight')
    key(plot, 'ArrowDown')
    expect(document.querySelector('.tk-hover-card strong')!.textContent).toBe('row 1, c0')
    expect(document.querySelector('.tk-hover-card b')!.textContent).toBe('1%')
    expect(handle.el.querySelector('.tk-heatmap-cursor')!.getAttribute('visibility')).toBe('visible')
    key(plot, 'Enter')
    expect(seen.at(-1)).toEqual({ row: 1, col: 0, value: 1, rowLabel: 'row 1', colLabel: 'c0' })
    handle.dispose()
    expect(document.querySelector('.tk-hover-card')).toBeNull()
  })
  test('the scale says the range, gaps and rows left out; format wins over unit', async () => {
    const { handle } = await drawn(heatmap as typeof lineChart, { values: [[1, null], [3, 4]], format: (v: number) => `${v} pts`, label: 'score' })
    expect(handle.el.querySelector('.tk-heatmap-scale')!.textContent).toBe('1 pts4 pts score· outlined: no value')
    handle.update({ legend: false })
    expect((handle.el.querySelector('.tk-heatmap-scale') as HTMLElement).hidden).toBe(true)
    handle.dispose()
  })
  test('names are text, never markup', async () => {
    const { handle } = await drawn(heatmap as typeof lineChart, { rows: [TRAP], columns: [TRAP], values: [[1]], label: TRAP, unit: TRAP })
    expect(handle.el.querySelector('img, script')).toBeNull()
    key(handle.el.querySelector('svg')!, 'ArrowRight')
    expect(document.querySelector('.tk-hover-card strong')!.textContent).toBe(`${TRAP}, ${TRAP}`)
    expect(document.querySelector('.tk-hover-card img, .tk-hover-card script')).toBeNull()
    handle.dispose()
  })
})

describe('tk-ring-gauge', () => {
  test('a meter whose value moves the same arc', () => {
    const { kit } = newKit()
    kit.register('tk', true, ringGauge)
    const handle = kit.create('tk-ring-gauge', { value: 30, max: 60, name: 'Disk used' }, 'me')
    const root = handle.el.querySelector('[role="meter"]')!
    expect(root.getAttribute('aria-valuenow')).toBe('30')
    expect(root.getAttribute('aria-valuemax')).toBe('60')
    expect(root.getAttribute('aria-valuetext')).toBe('50%')
    expect(root.getAttribute('aria-label')).toBe('Disk used')
    expect(handle.el.querySelector('.tk-ring-gauge-label')!.textContent).toBe('50%')
    const arc = handle.el.querySelector<SVGElement>('.tk-ring-gauge-value')!
    const half = Number(arc.style.strokeDashoffset)
    handle.update({ value: 60, label: TRAP, tone: 'ok' })
    expect(handle.el.querySelector('.tk-ring-gauge-value')).toBe(arc)
    expect(Number(arc.style.strokeDashoffset)).toBe(0)
    expect(half).toBeGreaterThan(0)
    expect(handle.el.querySelector('.tk-ring-gauge-label')!.textContent).toBe(TRAP)
    expect(handle.el.querySelector('img, script')).toBeNull()
    expect(root.getAttribute('data-tone')).toBe('ok')
    handle.update({ value: 0 })
    expect(arc.hasAttribute('hidden')).toBe(true)
    handle.update({ label: '' })
    expect((handle.el.querySelector('.tk-ring-gauge-label') as HTMLElement).hidden).toBe(true)
    expect(root.getAttribute('aria-valuetext')).toBe('0%')
    handle.dispose()
  })
})
