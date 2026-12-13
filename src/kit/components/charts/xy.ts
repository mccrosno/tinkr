// tk-line-chart and tk-area-chart: a line (or filled) chart over labelled points, for
// panels. They are drawn with Tinkr's reply chart engine: the same scale and ticks, the same
// value axis and label placing (`gridLines`, `marksAlong`), series colors, gap rule and
// hover-card rows (via ./data.ts), and the same hover card (`block.hoverCard`, hover.ts).
//
// What is their own is what a panel needs and a reply doesn't: drawing into one persistent
// <svg> at the width the shared ResizeObserver reports, a legend that hides and shows
// series, dashed baselines, shaded ranges and fixed y ends. The reply charts' plot function
// (chat/blocks/chart.ts `columns`) is tied to the reply card (its own ResizeObserver, a
// layout read on every pointer move, per-item legend listeners), so it isn't called here.
//
// How they stay cheap:
//  - a redraw happens only when the width changes by a pixel or more, or the data or a
//    drawing prop does, and at most once a frame (one shared frame queue);
//  - one listener per event type on the drawing and one on the legend;
//  - the drawing's place on screen is measured once when the pointer comes in (and again
//    after a scroll), so a pointer move costs a subtraction in a frame callback; the
//    crosshair and dots move by `transform`, and the hover card is filled only when the
//    label under the pointer changes.

import type { ComponentContext, ComponentDefinition } from '../../../plugins/api'
import { gridLines, marksAlong, moved } from '../../../chat/blocks/chart'
import { stack } from '../../../chat/blocks/chartModel'
import { clipText } from '../../../chat/blocks/dom'
import { hoverCardFor } from '../../../chat/blocks/hover'
// The shared frame queue itself, not `ctx.frame`: a pointer move queues the same function
// every time, and only the queue's own dedupe keeps that to one call (and one entry) a frame.
import { frame } from '../../shared'
import { chartData, indexAt, legendKey, numberOrNone, pointRows, regionsOf, sameChartData, sameRegions, seriesColor, seriesPaths, TONES, xyLayout, yScale, type ChartData, type XYLayout } from './data'

type Kind = 'line' | 'area'

/** Props whose change means drawing again (data and regions are compared by content). */
const DRAWN = ['unit', 'yMin', 'yMax', 'zero', 'height', 'stacked']

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const LINE_EXAMPLE = {
  label: 'Requests per month',
  labels: MONTHS,
  series: [
    { name: 'Requests', values: [120, 132, 101, 134, 90, 230, 210, 182, 191, 234, 290, 330] },
    { name: 'Errors', values: [20, 18, 19, 23, 29, 33, 31, 12, null, 14, 18, 16] },
    { name: 'Target', values: [200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 200], dashed: true, tone: 'muted' },
  ],
  regions: [{ from: 'Jun', to: 'Aug', label: 'Summer' }],
}

const AREA_EXAMPLE = {
  label: 'Storage by kind',
  labels: MONTHS.slice(0, 8),
  unit: 'GB',
  stacked: true,
  series: [
    { name: 'Images', values: [12, 14, 15, 18, 21, 22, 26, 29] },
    { name: 'Video', values: [8, 9, 13, 13, 15, 19, 20, 24] },
    { name: 'Text', values: [3, 3, 4, 4, 5, 5, 6, 6] },
  ],
}

function css(P: string) {
  return `
.${P} { position: relative; display: block; min-width: 0; }
.${P}-legend { display: flex; flex-wrap: wrap; gap: var(--${P}-legend-gap, 2px 4px); margin: 0 0 6px; }
.${P}-legend[hidden] { display: none; }
.${P}-key { display: inline-flex; align-items: center; gap: 6px; min-width: 0; max-width: 100%; min-height: 22px; padding: 0 6px; border: 0; border-radius: var(--tk-radius-sm); background: transparent; color: var(--tk-text-muted); font: inherit; font-size: calc(12px * var(--tk-text-scale)); cursor: pointer; transition: opacity calc(0.1s * var(--tk-motion)), background-color calc(0.1s * var(--tk-motion)); }
.${P}-key span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.${P}-key:hover { color: var(--tk-text); background: color-mix(in srgb, var(--tk-text) 8%, transparent); }
.${P}-key[aria-pressed='false'] { opacity: 0.55; }
.${P}-key[aria-pressed='false'] span { text-decoration: line-through; }
.${P}-key:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px; }
.${P}-swatch { flex: none; width: 12px; height: 3px; border-radius: 2px; background: var(--${P}-swatch); }
.${P}-swatch[data-dashed] { background: repeating-linear-gradient(90deg, var(--${P}-swatch) 0 4px, transparent 4px 6px); }
.${P}-plot { min-width: 0; overflow: hidden; }
.${P}-svg { display: block; max-width: none; touch-action: pan-x pan-y; }
.${P}-svg:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px; border-radius: var(--tk-radius-sm); }
.${P}-svg text { fill: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); }
.${P} .tkb-grid { stroke: var(--tk-border); }
.${P} .tkb-axis { stroke: var(--tk-text-muted); }
.${P}-line { fill: none; stroke-width: var(--${P}-stroke, 2px); stroke-linejoin: round; stroke-linecap: round; }
.${P}-line[data-dashed] { stroke-width: var(--${P}-dashed-stroke, 1.5px); stroke-dasharray: 5 4; }
.${P}-area { stroke: none; fill-opacity: var(--${P}-fill-opacity, 0.25); }
.${P}-area[data-stacked] { stroke: var(--tk-surface); stroke-width: 1; fill-opacity: 0.75; }
.${P}-region { fill: var(--${P}-region, color-mix(in srgb, var(--tk-text) 7%, transparent)); }
.${P}-svg text.${P}-region-label { font-size: calc(10px * var(--tk-text-scale)); }
.${P}-crosshair { stroke: var(--tk-text-muted); stroke-dasharray: 3 3; pointer-events: none; }
.${P}-dot { stroke: var(--tk-surface); stroke-width: 2; pointer-events: none; }
.${P}-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`
}

function create(kind: Kind, P: string, initial: Record<string, unknown>, ctx: ComponentContext) {
  let props = initial
  let data: ChartData = chartData(props.labels, props.series)
  let regions = regionsOf(props.regions, data.labels)
  /** What the legend shows now (null: not built yet), so it is rebuilt only when that changes. */
  let drawnKey: string | null = null
  /** Series the legend turned off, by name, so they stay off when the data is updated. */
  const hidden = new Set<string>()
  /** The width last measured; 0 until it is. */
  let width = 0
  let layout: XYLayout | null = null
  /** The series drawn (indexes into data.series), and where each one's point is at a label (null: no value). */
  let shown: number[] = []
  let pointY: ((i: number) => number | null)[] = []
  let stacked = false
  let at = -1
  /** The drawing's box on screen, measured when first needed after the pointer comes in, a scroll or a redraw. */
  let rect: DOMRect | null = null
  let pointerX: number | null = null
  let session: AbortController | null = null

  const part = (piece: string) => `component.${P}.${piece}`
  const { h, svg } = ctx
  const legend = h(`div.${P}-legend`, { role: 'group', 'aria-label': 'Series', 'data-tk-part': part('legend') })
  const drawing = svg('g', { class: `${P}-drawing` })
  const crosshair = svg('line', { class: `${P}-crosshair`, x1: 0, x2: 0, visibility: 'hidden', 'data-tk-part': part('crosshair') })
  const dots = svg('g', { class: `${P}-dots` })
  const plot = svg('svg', { class: `${P}-svg`, role: 'img', tabindex: 0, width: '100%', height: Number(props.height), 'data-tk-part': part('plot') }, drawing, crosshair, dots)
  const box = h(`div.${P}-plot`, null, plot)
  const live = h(`span.${P}-live`, { 'aria-live': 'polite' })
  const root = h(`div.${P}`, { 'data-tk-part': part('root') }, legend, box, live)
  const tips = hoverCardFor(ctx.onDispose)
  const unit = () => String(props.unit ?? '')

  function buildLegend() {
    const key = props.legend === true && data.series.length > 1 ? legendKey(data) : ''
    if (key === drawnKey) return
    drawnKey = key
    legend.hidden = !key
    legend.replaceChildren(
      ...(key
        ? data.series.map((series, i) =>
            h(`button.${P}-key`, { type: 'button', 'aria-pressed': String(!hidden.has(series.name)), 'data-i': i, 'data-tk-part': part('key') },
              h(`i.${P}-swatch`, { 'data-dashed': series.dashed, style: { [`--${P}-swatch`]: seriesColor(data, i) } }),
              h('span', { text: series.name }),
            ),
          )
        : []),
    )
  }

  function describe() {
    const names = data.series.map((s) => s.name).join(', ')
    const own = props.label ? `${String(props.label)}. ` : ''
    plot.setAttribute('aria-label', `${own}${kind === 'area' ? 'Area' : 'Line'} chart of ${names || 'no series'}. Use the arrow keys to read the values.`)
  }

  function draw() {
    setAt(-1)
    rect = null
    if (width <= 0) return
    shown = data.series.map((_, i) => i).filter((i) => !hidden.has(data.series[i]!.name))
    stacked = kind === 'area' && props.stacked === true && shown.length > 1
    // As in reply charts, a stack has no holes: a missing value counts as zero there.
    const stacks = stacked ? stack(shown.map((i) => ({ values: data.series[i]!.values.map((v) => v ?? 0) }))) : null
    const values = stacks ? stacks.flatMap((st) => st.flatMap((p) => p ?? [])) : shown.flatMap((i) => data.series[i]!.values.filter((v): v is number => v !== null))
    const scale = yScale(values, { zero: props.zero !== false, min: numberOrNone(props.yMin), max: numberOrNone(props.yMax) })
    const height = Number(props.height)
    const l = xyLayout(width, height, data.labels.length, scale, unit())
    layout = l
    plot.setAttribute('width', String(width))
    plot.setAttribute('height', String(height))
    drawing.replaceChildren()

    for (const r of regions) {
      const x = l.left + l.band * r.from
      const wide = l.band * (r.to - r.from + 1)
      drawing.append(svg('rect', { class: `${P}-region`, x, y: l.top, width: wide, height: l.bottom - l.top, 'data-tk-part': part('region') }))
      if (r.label) drawing.append(svg('text', { class: `${P}-region-label`, x: x + 4, y: l.top + 11 }, clipText(r.label, wide - 8)))
    }
    gridLines(drawing, scale, l.y, l.left, width, unit())
    marksAlong(drawing, data.labels.map((label, i) => ({ at: i, label: clipText(label, 120) })), l.x, l.bottom + 16, l.left, width)

    pointY = shown.map((s, k) => {
      const series = data.series[s]!
      const paint = seriesColor(data, s)
      const top = (i: number) => l.y(stacks ? stacks[k]![i]![1] : series.values[i]!)
      const base = kind === 'area' ? (i: number) => (stacks ? l.y(stacks[k]![i]![0]) : l.y(0)) : undefined
      const paths = seriesPaths(data.labels.length, (i) => stacks !== null || series.values[i] !== null, l.x, top, base)
      if (paths.area) drawing.append(svg('path', { class: `${P}-area`, d: paths.area, 'data-stacked': stacked, 'data-tk-part': part('area'), style: `fill:${paint}` }))
      // Stacked areas are read by their fills, as in reply charts; everything else has its line.
      if (paths.line && !stacked) drawing.append(svg('path', { class: `${P}-line`, d: paths.line, 'data-dashed': series.dashed, 'data-tk-part': part('series'), style: `stroke:${paint}` }))
      for (const i of paths.alone) drawing.append(svg('circle', { class: `${P}-dot`, cx: l.x(i), cy: top(i), r: 3, style: `fill:${paint}` }))
      return (i: number) => (series.values[i] === null ? null : top(i))
    })
    crosshair.setAttribute('y1', String(l.top))
    crosshair.setAttribute('y2', String(l.bottom))
    dots.replaceChildren(...shown.map((s) => svg('circle', { class: `${P}-dot`, r: 4.5, visibility: 'hidden', 'data-tk-part': part('dot'), style: `fill:${seriesColor(data, s)}` })))
  }

  /** Read label `i` (-1: nothing): crosshair, dots, the hover card, and the `hover` event. */
  function setAt(i: number, byKey = false) {
    if (i === at) return
    at = i
    if (i < 0 || !layout) {
      crosshair.setAttribute('visibility', 'hidden')
      for (const dot of dots.children) dot.setAttribute('visibility', 'hidden')
      tips.hide()
      ctx.emit('hover', { index: -1, label: null })
      return
    }
    const x = layout.x(i)
    crosshair.setAttribute('transform', `translate(${x} 0)`)
    crosshair.setAttribute('visibility', 'visible')
    pointY.forEach((y, k) => {
      const dot = dots.children[k]
      const top = y(i)
      if (!dot) return
      if (top === null) dot.setAttribute('visibility', 'hidden')
      else {
        dot.setAttribute('transform', `translate(${x} ${top})`)
        dot.setAttribute('visibility', 'visible')
      }
    })
    rect ??= plot.getBoundingClientRect()
    const rows = pointRows(data, shown, i, unit(), stacked)
    // The card follows the point, not the pointer, so it only moves when the label does.
    tips.show({ x: rect.left + x, y: rect.top + layout.top }, { title: data.labels[i], rows })
    if (byKey) live.textContent = `${data.labels[i]}: ${rows.map((r) => `${r.label} ${r.value}`).join(', ')}`
    ctx.emit('hover', { index: i, label: data.labels[i] })
  }

  // Both run in the shared frame queue; the same function queued twice runs once.
  const drawFrame = () => {
    if (!ctx.signal.aborted) draw()
  }
  const pointFrame = () => {
    if (ctx.signal.aborted || pointerX === null || !layout) return
    rect ??= plot.getBoundingClientRect()
    setAt(indexAt(pointerX - rect.left, layout))
  }
  /** How to take each function out of the queue again, for dispose. */
  const cancels = new Map<() => void, () => void>()
  const later = (fn: () => void) => void cancels.set(fn, frame(fn))
  ctx.onDispose(() => {
    for (const cancel of cancels.values()) cancel()
    session?.abort()
  })

  const signal = ctx.signal
  legend.addEventListener('click', (e) => {
    const key = (e.target as Element).closest<HTMLElement>(`.${P}-key`)
    const series = key && legend.contains(key) ? data.series[Number(key.dataset.i)] : undefined
    if (!key || !series) return
    const visible = hidden.has(series.name)
    if (visible) hidden.delete(series.name)
    else hidden.add(series.name)
    key.setAttribute('aria-pressed', String(visible))
    later(drawFrame)
    ctx.emit('toggle', { name: series.name, index: Number(key.dataset.i), visible })
  }, { signal })

  plot.addEventListener('pointerenter', () => {
    rect = null
    session?.abort()
    session = new AbortController()
    // While the pointer is in, a scroll moves the drawing under it: measure again, and let the
    // card go (hover.ts hides it on any scroll too).
    window.addEventListener('scroll', () => {
      rect = null
      setAt(-1)
    }, { capture: true, passive: true, signal: session.signal })
  }, { signal })
  plot.addEventListener('pointermove', (e) => {
    pointerX = (e as PointerEvent).clientX
    later(pointFrame)
  }, { signal })
  plot.addEventListener('pointerleave', () => {
    session?.abort()
    session = null
    pointerX = null
    setAt(-1)
  }, { signal })
  plot.addEventListener('keydown', (e) => {
    const key = (e as KeyboardEvent).key
    if (key === 'Escape') {
      setAt(-1)
      live.textContent = ''
      return
    }
    if (!layout || !data.labels.length) return
    const next = moved(key, at, data.labels.length)
    if (next === null) return
    e.preventDefault()
    // A key isn't a pointer move: measure now, so the card lands by the point.
    rect = null
    setAt(Math.max(0, next), true)
  }, { signal })
  plot.addEventListener('blur', () => {
    if (pointerX === null) setAt(-1)
  }, { signal })

  ctx.observeSize(box, (w) => {
    const next = Math.floor(w)
    // Hidden (0) keeps what is drawn; less than a pixel isn't worth a redraw.
    if (next <= 0 || Math.abs(next - width) < 1) return
    width = next
    later(drawFrame)
  })

  buildLegend()
  describe()

  return {
    el: root,
    update(next: Record<string, unknown>, prev: Record<string, unknown>) {
      props = next
      const fresh = chartData(next.labels, next.series)
      const changedData = !sameChartData(fresh, data)
      if (changedData) {
        data = fresh
        for (const name of [...hidden]) if (!data.series.some((s) => s.name === name)) hidden.delete(name)
        describe()
      }
      const nextRegions = regionsOf(next.regions, data.labels)
      const changedRegions = !sameRegions(nextRegions, regions)
      regions = nextRegions
      if (changedData || next.legend !== prev.legend) buildLegend()
      if (next.label !== prev.label) describe()
      if (changedData || changedRegions || DRAWN.some((k) => !Object.is(next[k], prev[k]))) later(drawFrame)
    },
  }
}

function definition(kind: Kind): ComponentDefinition {
  const name = `${kind}-chart`
  const P = `tk-${name}`
  const props: ComponentDefinition['props'] = {
    labels: { type: 'array', description: 'The points along x, as text. Left out: the points are numbered.' },
    series: { type: 'array', required: true, description: `Up to 8 of { name, values: (number | null)[], dashed?, tone? }. null is a gap; dashed draws a baseline or target; tone is one of ${TONES.join(', ')}.` },
    unit: { type: 'string', default: '', description: 'Shown with every value: "ms", "%", "$" (in front), "GB".' },
    yMin: { type: 'number', description: 'Fixes the bottom of the value axis.' },
    yMax: { type: 'number', description: 'Fixes the top of the value axis.' },
    zero: { type: 'boolean', default: true, description: 'Keep zero on the value axis (false fits it to the data).' },
    height: { type: 'number', default: 160, min: 60, max: 800, description: 'Height in pixels, with the labels under the plot.' },
    legend: { type: 'boolean', default: true, description: 'With two or more series, a legend whose items hide and show them.' },
    regions: { type: 'array', description: 'Shaded ranges: [{ from, to, label? }], from and to a label or its index.' },
    label: { type: 'string', description: 'What the chart shows, read by screen readers.' },
  }
  if (kind === 'area') props.stacked = { type: 'boolean', default: false, description: 'Stack the series on each other (a missing value counts as zero).' }
  return {
    name,
    version: '1.0.0',
    docs:
      kind === 'line'
        ? 'A line chart over labelled points, drawn like reply charts: hover or arrow keys read the values, the legend hides series, and dashed series, shaded ranges and fixed y ends are for baselines and periods.'
        : 'An area chart over labelled points, drawn like reply charts: filled series, optionally stacked, with the line chart\'s hover, legend, ranges and fixed y ends.',
    props,
    events: ['hover', 'toggle'],
    parts: {
      root: 'The chart',
      legend: 'The row of series names',
      key: 'One legend item, a toggle button (aria-pressed="false" when its series is hidden)',
      plot: 'The drawing (<svg>)',
      series: 'One series\' line',
      ...(kind === 'area' ? { area: 'One series\' fill' } : {}),
      region: 'A shaded range',
      crosshair: 'The line at the label being read',
      dot: 'A series\' point at the label being read',
    },
    tokens: {
      [`--${P}-stroke`]: 'Line width (2px)',
      [`--${P}-dashed-stroke`]: 'Width of dashed series (1.5px)',
      ...(kind === 'area' ? { [`--${P}-fill-opacity`]: 'Opacity of fills that aren\'t stacked (0.25)' } : {}),
      [`--${P}-region`]: 'Fill of shaded ranges',
      [`--${P}-legend-gap`]: 'Space between legend items',
    },
    example: kind === 'line' ? LINE_EXAMPLE : AREA_EXAMPLE,
    css: css(P),
    create: (props, ctx) => create(kind, P, props, ctx),
  }
}

export const lineChart = definition('line')
export const areaChart = definition('area')
