// Drawing charts as SVG. One series takes the accent color; several take the chart colors in
// a fixed order (`--tk-chart-1`…), which a theme can set. Every chart answers the pointer
// and the arrow keys: the values there show in the hover card. The arithmetic is in
// chartModel.ts. All text goes in as text, never as markup.

import type { Chart } from './parse'
import { atWidth, clipText, el, svg } from './dom'
import { formatNumber } from './formula'
import type { HoverCard } from './hover'
import { inUnit, parseLook, perColumn, readX, shade, stack, valueScale, xScale, xText, type Heatmap, type Histogram, type Look, type Scale, type Scatter, type Tick } from './chartModel'

export { ticks } from './chartModel'

/** A series' color: the accent for one series, the chart colors in order for several. Also used by the chart components (src/kit). */
export const color = (chart: { series: unknown[] }, i: number) => (chart.series.length > 1 ? `var(--tk-chart-${i + 1})` : 'var(--tk-accent)')

const short = (n: number) => (Math.abs(n) >= 10_000 ? new Intl.NumberFormat('en-US', { notation: 'compact' }).format(n) : formatNumber(n))

type At = { x: number; y: number }

/** The difference between two values with its sign, or '' when either is missing. */
export function changed(now: number | null | undefined, before: number | null | undefined, unit: string) {
  if (now === null || now === undefined || before === null || before === undefined) return ''
  const by = now - before
  return `${by > 0 ? '+' : by < 0 ? '−' : '±'}${inUnit(formatNumber(Math.abs(by)), unit)}`
}

/** Dim every mark that isn't the wanted one; `null` shows all again. */
function emphasize(root: Element, key: 'i' | 's', wanted: number | null) {
  for (const mark of root.querySelectorAll<SVGElement | HTMLElement>(`[data-${key}]`)) {
    mark.classList.toggle('tkb-dim', wanted !== null && mark.dataset[key] !== String(wanted))
  }
}

/** The keys that move a selection along `count` things; null for any other key. */
export function moved(key: string, at: number, count: number) {
  if (key === 'ArrowRight' || key === 'ArrowDown') return Math.min(count - 1, at + 1)
  if (key === 'ArrowLeft' || key === 'ArrowUp') return Math.max(0, at - 1)
  return key === 'Home' ? 0 : key === 'End' ? count - 1 : null
}

/**
 * Let the pointer and the keyboard read a drawing one thing at a time. `under` says which
 * thing is at a place in the drawing, `place` where a thing is (for the keyboard), and
 * `step` where an arrow key goes from `at` (-1: nowhere yet).
 */
function readable(
  root: SVGSVGElement,
  how: {
    under(x: number, y: number): number
    place(i: number): At
    show(i: number, point: At): void
    clear(): void
    count: number
    step?(key: string, at: number): number | null
  },
) {
  let at = -1
  const clear = () => {
    at = -1
    how.clear()
  }
  const read = (i: number, point: At) => {
    at = i
    how.show(i, point)
  }
  root.addEventListener('pointermove', (e) => {
    const box = root.getBoundingClientRect()
    const i = how.under(e.clientX - box.left, e.clientY - box.top)
    if (i < 0) return clear()
    read(i, { x: e.clientX, y: e.clientY })
  })
  root.addEventListener('pointerleave', clear)
  root.addEventListener('blur', clear)
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return clear()
    const next = how.step ? how.step(e.key, at) : moved(e.key, at, how.count)
    if (next === null) return
    // A card in a gallery must not page while its chart is being read.
    e.preventDefault()
    e.stopPropagation()
    const i = Math.max(0, next)
    const box = root.getBoundingClientRect()
    const point = how.place(i)
    read(i, { x: box.left + point.x, y: box.top + point.y })
  })
}

const figure = (width: number, height: number, summary: string) =>
  svg('svg', { width, height, role: 'img', tabindex: 0, 'aria-label': `${summary}. Use the arrow keys to read the values.` })

/** A line of names with their colors; pointing at one picks out its series in `area`. */
function legend(names: string[], colorOf: (i: number) => string, area: HTMLElement) {
  const items = names.map((name, i) => {
    const item = el('span', { tabindex: 0, 'data-series': name }, el('i', { style: `background:${colorOf(i)}` }), name)
    for (const on of ['pointerenter', 'focus']) item.addEventListener(on, () => emphasize(area, 's', i))
    for (const off of ['pointerleave', 'blur']) item.addEventListener(off, () => emphasize(area, 's', null))
    return item
  })
  return el('div', { class: 'tkb-legend' }, ...items)
}

/** A value axis: grid lines across and their numbers at the left. `root` is the drawing or a group in it. */
export function gridLines(root: SVGElement, scale: Scale, y: (v: number) => number, left: number, right: number, unit: string) {
  // Close together (a short chart), the numbers are thinned so they stay readable.
  let last = Infinity
  for (const v of scale.ticks) {
    const at = y(v)
    root.append(svg('line', { class: v === 0 ? 'tkb-axis' : 'tkb-grid', x1: left, x2: right, y1: at, y2: at }))
    if (last - at < 11) continue
    last = at
    root.append(svg('text', { x: 0, y: at + 4 }, inUnit(short(v), unit)))
  }
}

/** Room at the left for the value axis' numbers. */
export const tickWidth = (scale: Scale, unit: string) => Math.max(...scale.ticks.map((v) => inUnit(short(v), unit).length)) * 7 + 8

/** Names under the plot at places that don't run into each other. `root` is the drawing or a group in it. */
export function marksAlong(root: SVGElement, marks: Tick[], x: (v: number) => number, y: number, left: number, right: number) {
  let end = -Infinity
  for (const mark of marks) {
    const half = (mark.label.length * 6.8) / 2
    const at = Math.min(right - half, Math.max(left + half - 8, x(mark.at)))
    if (at - half < end + 6) continue
    end = at + half
    root.append(svg('text', { x: at, y, 'text-anchor': 'middle' }, mark.label))
  }
}

/** A dashed line at a value, with its label at the right end. */
function referenceLine(root: SVGSVGElement, label: string, y: number, left: number, right: number) {
  root.append(svg('line', { class: 'tkb-ref', x1: left, x2: right, y1: y, y2: y }))
  if (label) root.append(svg('text', { class: 'tkb-ref-label', x: right, y: y - 3, 'text-anchor': 'end' }, label))
}

/** A dashed line at a place on x, with its label beside the top. */
function annotation(root: SVGSVGElement, label: string, x: number, top: number, bottom: number, right: number) {
  root.append(svg('line', { class: 'tkb-annotation', x1: x, x2: x, y1: top, y2: bottom }))
  if (!label) return
  const flip = x + 4 + label.length * 6.8 > right
  root.append(svg('text', { class: 'tkb-annotation-label', x: flip ? x - 4 : x + 4, y: top + 10, 'text-anchor': flip ? 'end' : 'start' }, label))
}

export interface ChartSettings {
  look?: Look
  /** A number or date axis for a line or area chart; without it the labels are evenly spaced. */
  x?: { date: boolean; values: number[] }
  /** Told anything that isn't drawn, to say so under the chart. */
  note?: (text: string) => void
}

/** Bars from `zero` to `top`, rounded at the data's end and square at the baseline. */
function barPath(from: number, wide: number, zero: number, top: number) {
  const r = Math.min(4, wide / 2, Math.abs(zero - top))
  const up = zero >= top ? 1 : -1
  return `M${from} ${zero}V${top + r * up}Q${from} ${top} ${from + r} ${top}H${from + wide - r}Q${from + wide} ${top} ${from + wide} ${top + r * up}V${zero}Z`
}

/**
 * The unbroken stretches of `order` (indexes, left to right) where `keep` holds: a gap lifts
 * the pen, and the next kept point starts a new stretch. Empty stretches are left out.
 */
export function runsOf(order: number[], keep: (i: number) => boolean) {
  const runs: number[][] = [[]]
  for (const i of order) {
    if (keep(i)) runs.at(-1)!.push(i)
    else if (runs.at(-1)!.length) runs.push([])
  }
  return runs.filter((r) => r.length)
}

/** Below this a chart changes its layout rather than only shrinking. */
const NARROW = 360

/**
 * Whether upright bars should lie down instead: in a narrow card, where long names would
 * mostly be left off the axis.
 */
export function liesDown(labels: string[], width: number) {
  const longest = Math.max(...labels.map((l) => l.length))
  const band = (width - 40) / labels.length
  return width < NARROW && labels.length <= 16 && longest > 4 && Math.min(longest, 12) * 7 + 8 > band
}

/** Line, area, bar and stacked bar charts, in one plot or in panels that share x. */
function columns(host: HTMLElement, chart: Chart, look: Look, settings: ChartSettings, say: (text: string) => void, tips?: HoverCard) {
  const type = chart.type
  const count = chart.labels.length
  const panelled = look.panels && chart.series.length > 1
  if (look.panels && type === 'stacked bar') throw new Error('"panels:" works with line, area and bar charts.')
  const stacked = type === 'stacked bar' || (type === 'area' && chart.series.length > 1 && !panelled)
  if (stacked && look.log) throw new Error(`A stacked chart can't have a log scale: use ${type === 'area' ? 'a line chart' : 'bar'}.`)
  if (type === 'area' && stacked && chart.series.some((s) => s.values.some((v) => (v ?? 0) < 0))) throw new Error("Areas can't be stacked with values below zero: use a line chart.")
  if (type === 'area' && stacked && chart.series.some((s) => s.values.includes(null))) say('Missing values count as zero in the stack.')

  // An area can't have a hole in a stack, so there a missing value is zero.
  const stacks = stacked ? stack(type === 'area' ? chart.series.map((s) => ({ values: s.values.map((v) => v ?? 0) })) : chart.series) : null
  const units = perColumn(look.unit, chart.series.map((s) => s.name))
  const panels = (panelled ? chart.series.map((_, i) => [i]) : [chart.series.map((_, i) => i)]).map((members) => {
    const names = members.map((i) => chart.series[i]!.name.toLowerCase())
    const lines = look.lines.filter((l) => !panelled || !l.column || names.includes(l.column.toLowerCase()))
    const values = members.flatMap((i) => (stacks ? stacks[i]!.flatMap((p) => p ?? []) : chart.series[i]!.values.filter((v) => v !== null)))
    // Bars and areas are read by their size, so they keep zero. A line is read by its shape: zero would
    // squash values like 99.1 to 99.99 into a flat line at the top.
    const scale = valueScale([...values, ...lines.map((l) => l.value)], { log: look.log, zero: type !== 'line' })
    return { members, lines, scale, unit: units(chart.series[members[0]!]!.name), title: panelled ? chart.series[members[0]!]!.name : look.yTitle }
  })
  if (panelled && look.lines.some((l) => l.column && !chart.series.some((s) => s.name.toLowerCase() === l.column!.toLowerCase()))) say("A line: names a column that isn't drawn, so it isn't shown.")
  if (look.log) {
    const hidden = chart.series.reduce((n, s) => n + s.values.filter((v) => v !== null && v <= 0).length, 0)
    if (hidden) say(`${hidden} ${hidden === 1 ? 'value of zero or less is' : 'values of zero or less are'} not shown on the log scale.`)
  }

  const along = type === 'line' || type === 'area' ? settings.x : undefined
  const notes = look.notes.flatMap((note) => {
    const label = chart.labels.findIndex((l) => l.toLowerCase() === note.x.toLowerCase())
    if (label >= 0) return [{ ...note, index: label as number | null, value: 0 }]
    const value = along ? readX(note.x, along.date) : null
    if (value !== null && value >= Math.min(...along!.values) && value <= Math.max(...along!.values)) return [{ ...note, index: null, value }]
    say(`"${note.x}" isn't on the x axis, so its note isn't drawn.`)
    return []
  })

  const total = look.height ?? (panelled ? 96 * panels.length : 200)
  const base = panelled ? Math.max(64, Math.round(total / panels.length)) : total

  const plot = (width: number, grow: number) => {
    const each = base + Math.floor(grow / panels.length)
    const titled = panels.some((p) => p.title)
    const head = titled ? 16 : 0
    const tops = panels.map((_, p) => 8 + head + p * (each + head + 16))
    const bottom = tops.at(-1)! + each
    const left = Math.max(...panels.map((p) => tickWidth(p.scale, p.unit)))
    const band = (width - left) / count
    const axis = along ? xScale(along.values, along.date, Math.floor((width - left) / 70)) : null
    const inner = width - left - 16
    const place = (v: number) => left + 8 + axis!.at(v) * inner
    const x = (i: number) => (axis ? place(along!.values[i]!) : left + band * (i + 0.5))
    /** The labels from left to right, which on a number axis needn't be their own order. */
    const order = chart.labels.map((_, i) => i).sort((a, b) => x(a) - x(b))
    const height = bottom + 22 + (look.xTitle ? 16 : 0)
    const root = figure(width, height, `${type} chart of ${chart.series.map((s) => s.name).join(', ')}`)
    const ys = panels.map((p, n) => (v: number) => tops[n]! + each * (1 - Math.min(1, Math.max(0, p.scale.at(v) ?? 0))))
    const dots = (axis ? count * 16 < inner : band > 14)

    panels.forEach((panel, n) => {
      const y = ys[n]!
      const baseline = y(look.log ? panel.scale.low : 0)
      gridLines(root, panel.scale, y, left, width, panel.unit)
      if (panel.title) root.append(svg('text', { class: 'tkb-title', x: 0, y: tops[n]! - 8 }, panel.title))

      panel.members.forEach((s) => {
        const series = chart.series[s]!
        const shown = (i: number) => series.values[i] !== null && (!look.log || series.values[i]! > 0)
        const paint = color(chart, s)
        if (type === 'bar' || type === 'stacked bar') {
          const beside = stacked ? 1 : panel.members.length
          const wide = Math.min(48, (band * 0.75) / beside)
          series.values.forEach((v, i) => {
            if (v === null || !shown(i)) return
            const from = x(i) - (wide * beside) / 2 + (stacked ? 0 : wide * panel.members.indexOf(s)) + 1
            const w = Math.max(1, wide - 2)
            if (stacked) {
              const [low, high] = stacks![s]![i]!
              const [a, b] = [y(low), y(high)]
              if (a !== b) root.append(svg('rect', { class: 'tkb-mark', x: from, width: w, y: Math.min(a, b), height: Math.max(1, Math.abs(a - b) - 1), rx: 2, 'data-i': i, 'data-s': s, 'data-series': series.name, style: `fill:${paint}` }))
              return
            }
            root.append(svg('path', { class: 'tkb-mark', d: barPath(from, w, baseline, y(v)), 'data-i': i, 'data-s': s, 'data-series': series.name, style: `fill:${paint}` }))
          })
          return
        }
        // A gap lifts the pen: the next point starts a new stretch.
        const runs = runsOf(order, (i) => shown(i) || (stacked && series.values[i] === null))
        const top = (i: number) => y(stacks ? stacks[s]![i]![1] : series.values[i]!)
        for (const run of runs) {
          const line = run.map((i, k) => `${k ? 'L' : 'M'}${x(i)} ${top(i)}`).join('')
          if (type === 'area' && run.length > 1) {
            const under = [...run].reverse().map((i) => `L${x(i)} ${stacks ? y(stacks[s]![i]![0]) : baseline}`).join('')
            root.append(svg('path', { class: stacked ? 'tkb-mark tkb-area' : 'tkb-mark tkb-area tkb-soft', d: `${line}${under}Z`, 'data-s': s, 'data-series': series.name, style: `fill:${paint}` }))
          }
          if (type === 'line' || !stacked) root.append(svg('path', { class: 'tkb-mark', d: line, fill: 'none', 'stroke-width': 2, 'data-s': s, 'data-series': series.name, style: `stroke:${paint}` }))
          // A point with gaps on both sides has no line, so it keeps its dot.
          for (const i of run) {
            if (series.values[i] === null || (!(type === 'line' && dots) && run.length > 1)) continue
            root.append(svg('circle', { class: 'tkb-dot tkb-mark', cx: x(i), cy: top(i), r: 4, 'data-s': s, 'data-series': series.name, style: `fill:${paint}` }))
          }
        }
      })
      for (const line of panel.lines) if (!look.log || line.value > 0) referenceLine(root, line.label, y(line.value), left, width)
    })

    for (const note of notes) annotation(root, note.label, note.index === null ? place(note.value) : x(note.index), tops[0]!, bottom, width)

    if (axis) marksAlong(root, axis.marks, place, bottom + 17, left, width)
    else {
      // Every label if they fit, else every second, third…
      const longest = Math.max(...chart.labels.map((l) => l.length))
      const every = Math.max(1, Math.ceil((Math.min(longest, 12) * 7 + 8) / band))
      chart.labels.forEach((label, i) => {
        if (i % every) return
        root.append(svg('text', { x: x(i), y: bottom + 17, 'text-anchor': 'middle' }, clipText(label, band * every)))
      })
    }
    if (look.xTitle) root.append(svg('text', { class: 'tkb-title', x: left + (width - left) / 2, y: height - 4, 'text-anchor': 'middle' }, look.xTitle))

    const traced = type === 'line' || type === 'area' || panelled
    const crosshair = svg('line', { class: 'tkb-crosshair', y1: tops[0]!, y2: bottom, visibility: 'hidden' })
    if (traced) root.append(crosshair)
    const marks = svg('g', {})
    root.append(marks)
    readable(root, {
      count,
      under(px) {
        if (px < left) return -1
        if (!axis) return Math.min(count - 1, Math.floor((px - left) / band))
        return order.reduce((best, i) => (Math.abs(x(i) - px) < Math.abs(x(best) - px) ? i : best), order[0]!)
      },
      // The keyboard walks from left to right.
      step: (key, at) => {
        const next = moved(key, at < 0 ? -1 : order.indexOf(at), count)
        return next === null ? null : order[Math.max(0, next)]!
      },
      place: (i) => ({ x: x(i), y: tops[0]! }),
      clear() {
        crosshair.setAttribute('visibility', 'hidden')
        marks.replaceChildren()
        emphasize(root, 'i', null)
        tips?.hide()
      },
      show(i, point) {
        crosshair.setAttribute('x1', String(x(i)))
        crosshair.setAttribute('x2', String(x(i)))
        crosshair.setAttribute('visibility', 'visible')
        marks.replaceChildren(
          ...(type === 'line' || type === 'area'
            ? panels.flatMap((panel, n) =>
                panel.members.flatMap((s) => {
                  const v = chart.series[s]!.values[i]
                  if (v === null || v === undefined || (look.log && v <= 0)) return []
                  return [svg('circle', { class: 'tkb-dot', cx: x(i), cy: ys[n]!(stacks ? stacks[s]![i]![1] : v), r: 5, 'data-series': chart.series[s]!.name, style: `fill:${color(chart, s)}` })]
                }),
              )
            : []),
        )
        emphasize(root, 'i', i)
        // Along a line, how far each value moved from the point to its left.
        const before = type === 'line' || type === 'area' ? order[order.indexOf(i) - 1] : undefined
        const rows: { label: string; value: string; color?: string }[] = chart.series.map((series, s) => {
          const v = series.values[i]
          const value = v === null || v === undefined ? '–' : inUnit(formatNumber(v), units(series.name))
          const moved = changed(v, before === undefined ? null : series.values[before], units(series.name))
          return { label: series.name, value: moved && chart.series.length > 1 ? `${value} (${moved})` : value, color: color(chart, s) }
        })
        if (before !== undefined && chart.series.length === 1) {
          const moved = changed(chart.series[0]!.values[i], chart.series[0]!.values[before], units(chart.series[0]!.name))
          if (moved) rows.push({ label: 'change', value: moved })
        }
        if (stacked && chart.series.length > 1) rows.push({ label: 'Total', value: inUnit(formatNumber(chart.series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0)), units(chart.series[0]!.name)) })
        tips?.show(point, { title: chart.labels[i], rows })
      },
    })
    return root
  }

  const area = el('div', { class: 'tkb-plot' })
  if (chart.series.length > 1 && !panelled) host.append(legend(chart.series.map((s) => s.name), (i) => color(chart, i), area))
  host.append(area)
  // Narrower than this per point, and the chart scrolls sideways instead.
  const least = along ? 200 : 60 + count * (stacked || panelled ? 1 : chart.series.length) * 6
  const flat = type === 'bar' && !panelled ? horizontalPlot(chart, look, say, tips) : null
  return atWidth(
    area,
    (width, grow) => {
      tips?.hide()
      if (flat && liesDown(chart.labels, width)) return [flat(Math.max(width, 200))]
      return [plot(Math.max(width, least), grow)]
    },
    true,
  )
}

/** Bars lying down, for long names: one row of bars per label, read from the top. */
function horizontalPlot(chart: Chart, look: Look, say: (text: string) => void, tips?: HoverCard) {
  const count = chart.labels.length
  const each = chart.series.length
  const units = perColumn(look.unit, chart.series.map((s) => s.name))
  const unit = units(chart.series[0]!.name)
  const values = chart.series.flatMap((s) => s.values.filter((v) => v !== null))
  const scale = valueScale([...values, ...look.lines.map((l) => l.value)], { log: look.log, zero: true })
  const hidden = look.log ? values.filter((v) => v <= 0).length : 0
  if (hidden) say(`${hidden} ${hidden === 1 ? 'value of zero or less is' : 'values of zero or less are'} not shown on the log scale.`)
  const noted = new Map<number, string>()
  for (const note of look.notes) {
    const i = chart.labels.findIndex((l) => l.toLowerCase() === note.x.toLowerCase())
    if (i < 0) say(`"${note.x}" isn't one of the bars, so its note isn't drawn.`)
    else noted.set(i, note.label)
  }
  const thick = each > 1 ? 10 : 15
  const band = look.height ? Math.max(each * 3 + 4, look.height / count) : Math.max(24, thick * each + 8)
  const bar = Math.max(2, Math.min(thick, (band - 6) / each))

  const plot = (width: number) => {
    const longest = Math.max(...chart.labels.map((l) => l.length))
    // In a narrow card a long name goes on a line of its own, above its bars.
    const above = width < NARROW && longest * 6.8 + 10 > width * 0.3 ? 15 : 0
    const row = band + above
    const left = above ? 0 : Math.min(width * 0.4, longest * 6.8 + 10)
    // Room for the number after the longest bar.
    const after = each === 1 ? Math.max(...values.map((v) => inUnit(formatNumber(v), unit).length), 1) * 7 + 8 : 8
    const right = width - after - (scale.low < 0 ? after : 0)
    const from = left + (scale.low < 0 ? after : 0)
    const x = (v: number) => from + Math.min(1, Math.max(0, scale.at(v) ?? 0)) * (right - from)
    // Room above the bars for the names of lines across them.
    const top = look.lines.some((l) => l.label) ? 16 : 4
    const bottom = top + row * count
    const height = bottom + 20 + (look.xTitle ? 16 : 0)
    const root = figure(width, height, `horizontal bar chart of ${chart.series.map((s) => s.name).join(', ')}`)
    // With names above the bars a line down the chart would strike them, so there is none
    // unless bars go both ways from zero.
    for (const v of above ? (scale.low < 0 ? [0] : []) : scale.ticks) root.append(svg('line', { class: v === 0 ? 'tkb-axis' : 'tkb-grid', x1: x(v), x2: x(v), y1: top, y2: bottom }))
    marksAlong(root, scale.ticks.map((v) => ({ at: v, label: inUnit(short(v), unit) })), x, bottom + 14, above ? 8 : from, width)
    const zero = x(look.log ? scale.low : 0)
    chart.labels.forEach((label, i) => {
      const y = top + row * i + above + (band - bar * each) / 2
      if (above) root.append(svg('text', { x: 0, y: top + row * i + 12 }, clipText(label, width)))
      else root.append(svg('text', { x: 0, y: top + row * i + row / 2 + 4 }, clipText(label, left - 8)))
      chart.series.forEach((series, s) => {
        const v = series.values[i]
        if (v === null || v === undefined || (look.log && v <= 0)) return
        const end = x(v)
        root.append(svg('rect', { class: 'tkb-mark', x: Math.min(zero, end), width: Math.max(1, Math.abs(end - zero)), y: y + bar * s, height: Math.max(1, bar - (each > 1 ? 1 : 0)), rx: 3, 'data-i': i, 'data-s': s, 'data-series': series.name, style: `fill:${color(chart, s)}` }))
        if (each === 1) {
          const text = inUnit(formatNumber(v), unit)
          const note = noted.get(i)
          root.append(svg('text', { class: 'tkb-value', x: v < 0 ? end - 4 : end + 4, y: y + bar / 2 + 4, 'text-anchor': v < 0 ? 'end' : 'start' }, note ? `${text} · ${note}` : text))
        }
      })
      if (each > 1 && noted.get(i)) root.append(svg('text', { class: 'tkb-annotation-label', x: width, y: top + row * i + above + band / 2 + 4, 'text-anchor': 'end' }, noted.get(i)!))
    })
    for (const line of look.lines) {
      if (look.log && line.value <= 0) continue
      root.append(svg('line', { class: 'tkb-ref', x1: x(line.value), x2: x(line.value), y1: top, y2: bottom }))
      if (line.label) root.append(svg('text', { class: 'tkb-ref-label', x: x(line.value), y: top - 4, 'text-anchor': 'middle' }, line.label))
    }
    if (look.xTitle) root.append(svg('text', { class: 'tkb-title', x: from + (right - from) / 2, y: height - 4, 'text-anchor': 'middle' }, look.xTitle))
    readable(root, {
      count,
      under: (_, py) => (py < top || py >= bottom ? -1 : Math.floor((py - top) / row)),
      place: (i) => ({ x: left, y: top + row * i }),
      clear() {
        emphasize(root, 'i', null)
        tips?.hide()
      },
      show(i, point) {
        emphasize(root, 'i', i)
        tips?.show(point, {
          title: chart.labels[i],
          rows: chart.series.map((series, s) => {
            const v = series.values[i]
            return { label: series.name, value: v === null || v === undefined ? '–' : inUnit(formatNumber(v), units(series.name)), color: color(chart, s) }
          }),
        })
      },
    })
    return root
  }
  return plot
}

function horizontal(host: HTMLElement, chart: Chart, look: Look, say: (text: string) => void, tips?: HoverCard) {
  if (look.panels) throw new Error('"panels:" works with line, area and bar charts.')
  const plot = horizontalPlot(chart, look, say, tips)
  const area = el('div', { class: 'tkb-plot tkb-tall' })
  if (chart.series.length > 1) host.append(legend(chart.series.map((s) => s.name), (i) => color(chart, i), area))
  host.append(area)
  return atWidth(area, (width) => {
    tips?.hide()
    return [plot(Math.max(width, 200))]
  })
}

function donut(chart: Chart, look: Look, say: (text: string) => void, tips?: HoverCard) {
  if (chart.series.length > 1) throw new Error('A donut takes one series.')
  const name = chart.series[0]!.name
  const unit = perColumn(look.unit, [name])(name)
  const gaps = chart.series[0]!.values.filter((v) => v === null).length
  if (gaps) say(`${gaps} ${gaps === 1 ? 'slice has' : 'slices have'} no value and ${gaps === 1 ? 'is' : 'are'} shown as zero.`)
  const values = chart.series[0]!.values.map((v) => v ?? 0)
  const total = values.reduce((a, b) => a + b, 0)
  const root = svg('svg', { class: 'tkb-donut', viewBox: '0 0 42 42', role: 'img', 'aria-label': 'donut chart' })
  const wrap = el('div', { class: 'tkb-donut-row' })
  // A circle of length 100, so a slice's dash is its percentage.
  const radius = 100 / (2 * Math.PI)
  let before = 0
  const rows = values.map((v, i) => {
    const percent = (v / total) * 100
    const paint = `var(--tk-chart-${i + 1})`
    const gap = percent < 100 ? Math.min(0.6, percent / 2) : 0
    const text = `${inUnit(formatNumber(v), unit)} (${formatNumber(percent)}%)`
    const row = el('span', { tabindex: 0, 'data-i': i, 'data-series': chart.labels[i]! }, el('i', { style: `background:${paint}` }), `${chart.labels[i]} · ${text}`)
    const read = (point: At) => {
      emphasize(wrap, 'i', i)
      tips?.show(point, { title: chart.labels[i], rows: [{ label: name, value: text, color: paint }] })
    }
    const clear = () => {
      emphasize(wrap, 'i', null)
      tips?.hide()
    }
    if (v > 0) {
      const slice = svg('circle', { class: 'tkb-mark', cx: 21, cy: 21, r: radius, fill: 'none', 'stroke-width': 8, 'stroke-dasharray': `${percent - gap} ${100 - percent + gap}`, 'stroke-dashoffset': 25 - before, 'data-i': i, 'data-series': chart.labels[i]!, style: `stroke:${paint}` })
      slice.addEventListener('pointermove', (e) => read({ x: e.clientX, y: e.clientY }))
      slice.addEventListener('pointerleave', clear)
      root.append(slice)
    }
    // The legend row says it all already, so it only lights its slice.
    row.addEventListener('pointerenter', () => emphasize(wrap, 'i', i))
    row.addEventListener('pointerleave', clear)
    row.addEventListener('focus', () => emphasize(wrap, 'i', i))
    row.addEventListener('blur', clear)
    before += percent
    return row
  })
  wrap.append(root, el('div', { class: 'tkb-legend tkb-column', 'aria-label': name }, ...rows))
  return wrap
}

/**
 * Draw a chart of labels and series: line, area, bar, stacked bar, horizontal bar or
 * donut. Returns the cleanup, if there is anything to clean up.
 */
export function drawChart(host: HTMLElement, chart: Chart, tips?: HoverCard, settings: ChartSettings = {}) {
  const look = settings.look ?? parseLook(chart.options ?? {})
  const said = new Set<string>()
  const say = (text: string) => {
    if (said.has(text)) return
    said.add(text)
    if (settings.note) settings.note(text)
    else host.append(el('div', { class: 'tkb-source' }, text))
  }
  if (chart.type === 'donut') {
    host.append(donut(chart, look, say, tips))
    return
  }
  if (chart.type === 'horizontal bar') return horizontal(host, chart, look, say, tips)
  return columns(host, chart, look, settings, say, tips)
}

export function drawScatter(host: HTMLElement, data: Scatter, look: Look, say: (text: string) => void, tips?: HoverCard) {
  const names = [data.xName, ...(data.yName ? [data.yName] : data.series)]
  const units = perColumn(look.unit, names)
  const yUnit = units(data.yName || data.series[0]!)
  const xUnit = units(data.xName, false)
  const xFormat = (v: number) => inUnit(xText(v, data.xDate), xUnit)
  const colorOf = (s: number) => color(data, s)
  const points = data.points.filter((p) => !look.log || p.y > 0)
  const hidden = data.points.length - points.length
  if (hidden) say(`${hidden} ${hidden === 1 ? 'point of zero or less is' : 'points of zero or less are'} not shown on the log scale.`)
  const scale = valueScale([...points.map((p) => p.y), ...look.lines.map((l) => l.value)], { log: look.log })
  const xs = points.map((p) => p.x)
  const notes = look.notes.flatMap((note) => {
    const value = readX(note.x, data.xDate)
    if (value !== null && value >= Math.min(...xs) && value <= Math.max(...xs)) return [{ value, label: note.label }]
    say(`"${note.x}" isn't on the x axis, so its note isn't drawn.`)
    return []
  })
  const base = look.height ?? 220
  const yTitle = look.yTitle || data.yName
  const xTitle = look.xTitle || data.xName
  const about = (p: Scatter['points'][number]) => data.about.map((i) => xText2(p.row[i]!)).filter(Boolean).join(' · ') || data.series[p.series]!

  const plot = (width: number, grow: number) => {
    const top = yTitle ? 24 : 8
    const tall = base + grow
    const bottom = top + tall
    const left = tickWidth(scale, yUnit)
    const axis = xScale(xs, data.xDate, Math.floor((width - left) / 70))
    const x = (v: number) => left + 8 + axis.at(v) * (width - left - 16)
    const y = (v: number) => top + tall * (1 - (scale.at(v) ?? 0))
    const height = bottom + 38
    const root = figure(width, height, `scatter chart of ${yTitle || data.series.join(', ')} by ${xTitle}, ${points.length} points`)
    gridLines(root, scale, y, left, width, yUnit)
    if (yTitle) root.append(svg('text', { class: 'tkb-title', x: 0, y: 12 }, yTitle))
    for (const p of points) root.append(svg('circle', { class: 'tkb-point tkb-mark', cx: x(p.x), cy: y(p.y), r: 4, 'data-s': p.series, 'data-series': data.series[p.series]!, style: `fill:${colorOf(p.series)}` }))
    for (const line of look.lines) if (!look.log || line.value > 0) referenceLine(root, line.label, y(line.value), left, width)
    for (const note of notes) annotation(root, note.label, x(note.value), top, bottom, width)
    marksAlong(root, axis.marks.map((m) => ({ at: m.at, label: inUnit(m.label, xUnit) })), x, bottom + 17, left, width)
    root.append(svg('text', { class: 'tkb-title', x: width, y: height - 4, 'text-anchor': 'end' }, `${xTitle} →`))
    const marks = svg('g', {})
    root.append(marks)
    readable(root, {
      count: points.length,
      under(px, py) {
        let best = -1
        // Only a point close by: empty space says nothing.
        let nearest = 24 * 24
        points.forEach((p, i) => {
          const d = (x(p.x) - px) ** 2 + (y(p.y) - py) ** 2
          if (d < nearest) [best, nearest] = [i, d]
        })
        return best
      },
      place: (i) => ({ x: x(points[i]!.x), y: y(points[i]!.y) }),
      clear() {
        marks.replaceChildren()
        tips?.hide()
      },
      show(i, point) {
        const p = points[i]!
        marks.replaceChildren(svg('circle', { class: 'tkb-ring', cx: x(p.x), cy: y(p.y), r: 6, style: `fill:${colorOf(p.series)}` }))
        tips?.show(point, {
          title: about(p),
          rows: [
            { label: data.xName, value: xFormat(p.x) },
            { label: data.yName || data.series[p.series]!, value: inUnit(formatNumber(p.y), yUnit), color: colorOf(p.series) },
          ],
        })
      },
    })
    return root
  }

  const area = el('div', { class: 'tkb-plot' })
  if (data.series.length > 1) host.append(legend(data.series, colorOf, area))
  host.append(area)
  return atWidth(
    area,
    (width, grow) => {
      tips?.hide()
      return [plot(Math.max(width, 200), grow)]
    },
    true,
  )
}

/** A cell of the row a point came from, for the hover card. */
const xText2 = (v: Scatter['points'][number]['row'][number]) => (v === null ? '' : v instanceof Date ? xText(v.getTime(), true) : String(v))

export function drawHistogram(host: HTMLElement, data: Histogram, look: Look, say: (text: string) => void, tips?: HoverCard) {
  const unit = perColumn(look.unit, [data.name])(data.name)
  const count = data.counts.length
  const [low, high] = [data.edges[0]!, data.edges.at(-1)!]
  const scale = valueScale([...data.counts, ...look.lines.map((l) => l.value)], { log: look.log, zero: true })
  const notes = look.notes.flatMap((note) => {
    const value = readX(note.x, false)
    if (value !== null && value >= low && value <= high) return [{ value, label: note.label }]
    say(`"${note.x}" isn't on the x axis, so its note isn't drawn.`)
    return []
  })
  const base = look.height ?? 200
  const yTitle = look.yTitle || 'count'
  const range = (i: number) => `${formatNumber(data.edges[i]!)} to ${inUnit(formatNumber(data.edges[i + 1]!), unit)}`

  const plot = (width: number, grow: number) => {
    const top = 24
    const tall = base + grow
    const bottom = top + tall
    const left = tickWidth(scale, '')
    const band = (width - left - 8) / count
    const x = (v: number) => left + ((v - low) / (high - low)) * (width - left - 8)
    const y = (v: number) => top + tall * (1 - Math.min(1, Math.max(0, scale.at(v) ?? 0)))
    const height = bottom + 38
    const root = figure(width, height, `histogram of ${data.name}, ${data.total} values in ${count} bins`)
    gridLines(root, scale, y, left, width, '')
    root.append(svg('text', { class: 'tkb-title', x: 0, y: 12 }, yTitle))
    data.counts.forEach((n, i) => {
      if (!n) return
      const at = y(n)
      root.append(svg('rect', { class: 'tkb-mark', x: left + band * i + 1, width: Math.max(1, band - 2), y: at, height: Math.max(1, bottom - at), rx: 2, 'data-i': i, 'data-series': data.name, style: 'fill:var(--tk-accent)' }))
    })
    for (const line of look.lines) if (!look.log || line.value > 0) referenceLine(root, line.label, y(line.value), left, width)
    for (const note of notes) annotation(root, note.label, x(note.value), top, bottom, width)
    marksAlong(root, data.edges.map((v) => ({ at: v, label: short(v) })), x, bottom + 17, left, width)
    root.append(svg('text', { class: 'tkb-title', x: width, y: height - 4, 'text-anchor': 'end' }, `${look.xTitle || data.name}${unit ? ` (${unit})` : ''} →`))
    readable(root, {
      count,
      under: (px) => (px < left ? -1 : Math.min(count - 1, Math.floor((px - left) / band))),
      place: (i) => ({ x: left + band * (i + 0.5), y: top }),
      clear() {
        emphasize(root, 'i', null)
        tips?.hide()
      },
      show(i, point) {
        emphasize(root, 'i', i)
        const n = data.counts[i]!
        tips?.show(point, {
          title: range(i),
          rows: [
            { label: 'count', value: formatNumber(n), color: 'var(--tk-accent)' },
            { label: 'share', value: `${formatNumber((n / data.total) * 100)}%` },
          ],
        })
      },
    })
    return root
  }

  const area = el('div', { class: 'tkb-plot' })
  host.append(area)
  return atWidth(
    area,
    (width, grow) => {
      tips?.hide()
      return [plot(Math.max(width, 60 + count * 6), grow)]
    },
    true,
  )
}

/**
 * Where a key moves the selection in a grid of `nx` by `ny` cells, numbered row by row
 * (`at` -1: nowhere yet); null for a key that doesn't move it. Four directions, and Home
 * and End along the row.
 */
export function gridStep(key: string, at: number, nx: number, ny: number) {
  if (!/^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(key)) return null
  if (at < 0) return 0
  let i = at % nx
  let j = Math.floor(at / nx)
  if (key === 'ArrowLeft') i = Math.max(0, i - 1)
  else if (key === 'ArrowRight') i = Math.min(nx - 1, i + 1)
  else if (key === 'ArrowUp') j = Math.max(0, j - 1)
  else if (key === 'ArrowDown') j = Math.min(ny - 1, j + 1)
  else i = key === 'Home' ? 0 : nx - 1
  return j * nx + i
}

export function drawHeatmap(host: HTMLElement, data: Heatmap, look: Look, say: (text: string) => void, tips?: HoverCard) {
  const unit = perColumn(look.unit, [data.valueName])(data.valueName)
  const text = (v: number) => inUnit(formatNumber(v), unit)
  if (look.lines.length || look.notes.length || look.log) say("A heatmap has no lines, notes or log scale; they aren't applied.")
  const [nx, ny] = [data.xs.length, data.ys.length]
  const tall = look.height ? Math.max(10, look.height / ny) : 22
  const fill = (v: number) => `color-mix(in srgb, var(--tk-chart-1) ${shade(v, data.low, data.high)}%, var(--tk-surface))`

  const plot = (width: number) => {
    const longest = Math.max(...data.ys.map((l) => l.length))
    const left = Math.min(width * 0.35, longest * 6.8 + 8)
    const wide = (width - left) / nx
    const top = 2
    const bottom = top + tall * ny
    const height = bottom + 20 + (look.xTitle ? 16 : 0)
    const root = figure(width, height, `heatmap of ${data.valueName}, ${ny} rows by ${nx} columns`)
    data.ys.forEach((name, j) => root.append(svg('text', { x: 0, y: top + tall * j + tall / 2 + 4 }, clipText(name, left - 6))))
    data.cells.forEach((row, j) =>
      row.forEach((v, i) => {
        const box = { x: left + wide * i + 1, y: top + tall * j + 1, width: Math.max(1, wide - 2), height: Math.max(1, tall - 2), rx: 3 }
        root.append(v === null ? svg('rect', { class: 'tkb-cell-empty', ...box }) : svg('rect', { ...box, style: `fill:${fill(v)}` }))
      }),
    )
    const longestX = Math.max(...data.xs.map((l) => l.length))
    const every = Math.max(1, Math.ceil((Math.min(longestX, 12) * 7 + 6) / wide))
    data.xs.forEach((name, i) => {
      if (i % every) return
      root.append(svg('text', { x: left + wide * (i + 0.5), y: bottom + 14, 'text-anchor': 'middle' }, clipText(name, wide * every)))
    })
    if (look.xTitle) root.append(svg('text', { class: 'tkb-title', x: left + (width - left) / 2, y: height - 4, 'text-anchor': 'middle' }, look.xTitle))
    const ring = svg('rect', { class: 'tkb-cell-on', width: Math.max(1, wide - 2), height: Math.max(1, tall - 2), rx: 3, visibility: 'hidden' })
    root.append(ring)
    readable(root, {
      count: nx * ny,
      under(px, py) {
        const i = Math.floor((px - left) / wide)
        const j = Math.floor((py - top) / tall)
        return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i
      },
      step: (key, at) => gridStep(key, at, nx, ny),
      place: (n) => ({ x: left + wide * ((n % nx) + 0.5), y: top + tall * Math.floor(n / nx) }),
      clear() {
        ring.setAttribute('visibility', 'hidden')
        tips?.hide()
      },
      show(n, point) {
        const [i, j] = [n % nx, Math.floor(n / nx)]
        ring.setAttribute('x', String(left + wide * i + 1))
        ring.setAttribute('y', String(top + tall * j + 1))
        ring.setAttribute('visibility', 'visible')
        const v = data.cells[j]![i]!
        tips?.show(point, { title: `${data.ys[j]}, ${data.xs[i]}`, rows: [{ label: data.valueName, value: v === null ? 'no value' : text(v), color: v === null ? undefined : fill(v) }] })
      },
    })
    return root
  }

  const area = el('div', { class: 'tkb-plot tkb-tall' })
  host.append(area)
  const empty = data.cells.some((row) => row.includes(null))
  host.append(
    el(
      'div',
      { class: 'tkb-scale' },
      el('span', {}, text(data.low)),
      el('i', {}),
      el('span', {}, `${text(data.high)} ${data.valueName}`),
      ...(empty ? [el('span', {}, '· outlined: no value')] : []),
    ),
  )
  return atWidth(area, (width) => {
    tips?.hide()
    // Cells may narrow to 10px before the chart scrolls.
    return [plot(Math.max(width, Math.min(80 + nx * 14, 60 + nx * 10)))]
  })
}
