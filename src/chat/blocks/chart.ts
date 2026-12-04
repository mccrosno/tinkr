// The `chart` block: line, bar and donut charts as SVG. One series takes the accent color;
// several take the chart colors in a fixed order (`--tk-chart-1`…), which a theme can set.

import type { Chart } from './parse'
import { atWidth, clipText, el, svg } from './dom'
import { formatNumber } from './formula'

const color = (chart: Chart, i: number) => (chart.series.length > 1 ? `var(--tk-chart-${i + 1})` : 'var(--tk-accent)')

/** Round tick values covering `min` to `max`, about five of them. */
export function ticks(min: number, max: number) {
  const span = max - min || 1
  const rough = span / 4
  const unit = 10 ** Math.floor(Math.log10(rough))
  const step = unit * ([1, 2, 2.5, 5, 10].find((m) => m * unit >= rough) ?? 10)
  const first = Math.floor(min / step)
  const last = Math.max(first + 1, Math.ceil(max / step))
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)))
}

const short = (n: number) => (Math.abs(n) >= 10_000 ? new Intl.NumberFormat('en-US', { notation: 'compact' }).format(n) : formatNumber(n))

function plot(chart: Chart, width: number) {
  const values = chart.series.flatMap((s) => s.values)
  // Bars are read by their length, so they start at zero; so does a line of one sign.
  const scale = ticks(Math.min(0, ...values), Math.max(0, ...values))
  const [low, high] = [scale[0]!, scale.at(-1)!]
  const height = 200
  const left = Math.max(...scale.map((v) => short(v).length)) * 7 + 8
  const band = (width - left) / chart.labels.length
  const x = (i: number) => left + band * (i + 0.5)
  const y = (v: number) => 8 + (height - 8) * (1 - (v - low) / (high - low))
  const root = svg('svg', { width, height: height + 22, role: 'img', 'aria-label': `${chart.type} chart` })

  for (const v of scale) {
    root.append(svg('line', { class: v === 0 ? 'tkb-axis' : 'tkb-grid', x1: left, x2: width, y1: y(v), y2: y(v) }))
    root.append(svg('text', { x: 0, y: y(v) + 4 }, short(v)))
  }
  // Every label if they fit, else every second, third…
  const longest = Math.max(...chart.labels.map((l) => l.length))
  const every = Math.max(1, Math.ceil((Math.min(longest, 12) * 7 + 8) / band))
  chart.labels.forEach((label, i) => {
    if (i % every) return
    root.append(svg('text', { x: x(i), y: height + 17, 'text-anchor': 'middle' }, clipText(label, band * every)))
  })

  chart.series.forEach((series, s) => {
    const tip = (i: number) => svg('title', {}, `${series.name}, ${chart.labels[i]}: ${formatNumber(series.values[i]!)}`)
    if (chart.type === 'bar') {
      const wide = Math.min(48, (band * 0.75) / chart.series.length)
      series.values.forEach((v, i) => {
        const from = x(i) - (wide * chart.series.length) / 2 + wide * s + 1
        const w = Math.max(1, wide - 2)
        const [top, zero] = [y(v), y(0)]
        // Rounded at the data's end, square at the baseline.
        const r = Math.min(4, w / 2, Math.abs(zero - top))
        const up = v >= 0 ? 1 : -1
        const d = `M${from} ${zero}V${top + r * up}Q${from} ${top} ${from + r} ${top}H${from + w - r}Q${from + w} ${top} ${from + w} ${top + r * up}V${zero}Z`
        root.append(svg('path', { class: 'tkb-mark', d, style: `fill:${color(chart, s)}` }, tip(i)))
      })
      return
    }
    const d = series.values.map((v, i) => `${i ? 'L' : 'M'}${x(i)} ${y(v)}`).join('')
    root.append(svg('path', { d, fill: 'none', 'stroke-width': 2, style: `stroke:${color(chart, s)}` }))
    const dots = band > 14
    series.values.forEach((v, i) => {
      if (dots) root.append(svg('circle', { class: 'tkb-dot', cx: x(i), cy: y(v), r: 4, style: `fill:${color(chart, s)}` }))
      // Easier to point at than the dot itself.
      root.append(svg('circle', { cx: x(i), cy: y(v), r: Math.min(11, band / 2), fill: 'transparent' }, tip(i)))
    })
  })
  return root
}

function legend(items: { name: string; color: string }[]) {
  return el('div', { class: 'tkb-legend' }, ...items.map((item) => el('span', {}, el('i', { style: `background:${item.color}` }), item.name)))
}

function donut(chart: Chart) {
  const { name, values } = chart.series[0]!
  const total = values.reduce((a, b) => a + b, 0)
  const root = svg('svg', { class: 'tkb-donut', viewBox: '0 0 42 42', role: 'img', 'aria-label': 'donut chart' })
  // A circle of length 100, so a slice's dash is its percentage.
  const radius = 100 / (2 * Math.PI)
  let before = 0
  const rows = values.map((v, i) => {
    const percent = (v / total) * 100
    const shade = `var(--tk-chart-${i + 1})`
    const gap = percent < 100 ? Math.min(0.6, percent / 2) : 0
    if (v > 0) {
      root.append(
        svg(
          'circle',
          { cx: 21, cy: 21, r: radius, fill: 'none', 'stroke-width': 8, 'stroke-dasharray': `${percent - gap} ${100 - percent + gap}`, 'stroke-dashoffset': 25 - before, style: `stroke:${shade}` },
          svg('title', {}, `${chart.labels[i]}: ${formatNumber(v)} (${formatNumber(percent)}%)`),
        ),
      )
    }
    before += percent
    return el('span', {}, el('i', { style: `background:${shade}` }), `${chart.labels[i]} · ${formatNumber(v)} (${formatNumber(percent)}%)`)
  })
  return el('div', { class: 'tkb-donut-row' }, root, el('div', { class: 'tkb-legend tkb-column', 'aria-label': name }, ...rows))
}

export function drawChart(host: HTMLElement, chart: Chart) {
  if (chart.type === 'donut') {
    host.append(donut(chart))
    return
  }
  if (chart.series.length > 1) host.append(legend(chart.series.map((s, i) => ({ name: s.name, color: color(chart, i) }))))
  const area = el('div', { class: 'tkb-plot' })
  host.append(area)
  // Narrower than this per point, and the chart scrolls sideways instead.
  return atWidth(area, (width) => [plot(chart, Math.max(width, 60 + chart.labels.length * chart.series.length * 6))])
}
