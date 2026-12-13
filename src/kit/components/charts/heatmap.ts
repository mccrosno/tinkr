// tk-heatmap: a grid of cells shaded by value, with row and column names, as the reply
// heatmap draws it: the same shading (`shade`, via ./data.ts), placing, keyboard model
// (`gridStep`) and hover card (hover.ts). A cell can be picked (click, or Enter on the cell
// being read). The reply heatmap (`drawHeatmap`) is tied to the reply card (its own
// ResizeObserver, a layout read on every pointer move), so it isn't called here.
//
// Large grids (up to the engine's 2,000 cells) stay cheap:
//  - cells are made when the grid's shape changes; new values only repaint their fill, and
//    a new width only moves them (x and width), never makes them again;
//  - one listener per event type on the drawing, none on cells: the cell under the pointer
//    is worked out from the pointer's place (`cellAt`) in a frame callback, with the
//    drawing's box measured once when the pointer comes in;
//  - the ring around the cell being read moves by `transform`, and the hover card is filled
//    only when the cell changes.

import type { ComponentDefinition } from '../../../plugins/api'
import { gridStep } from '../../../chat/blocks/chart'
import { inUnit } from '../../../chat/blocks/chartModel'
import { clipText } from '../../../chat/blocks/dom'
import { formatNumber } from '../../../chat/blocks/formula'
import { hoverCardFor } from '../../../chat/blocks/hover'
// The shared queue itself, not `ctx.frame`: see xy.ts.
import { frame } from '../../shared'
import { cellAt, heatGrid, heatLayout, heatShade, heatWidth, HEAT_COLORS, numberOrNone, toneColor, type HeatGrid, type HeatLayout } from './data'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'))

/** A week of hourly activity, busiest on weekday afternoons. */
const EXAMPLE_VALUES = DAYS.map((_, d) =>
  HOURS.map((_, hour) => {
    const day = Math.max(0, Math.sin(((hour - 6) / 16) * Math.PI))
    return d === 2 && hour === 3 ? null : Math.round((d < 5 ? 80 : 35) * day + ((d * 7 + hour * 3) % 11))
  }),
)

/** The color a cell's swatch shows in the hover card, which lives outside the component: tokens only. */
const swatch = (low: string, high: string, percent: number) => `color-mix(in srgb, var(--tk-heatmap-high, ${toneColor(high)}) ${percent}%, var(--tk-heatmap-low, ${toneColor(low)}))`

export const heatmap: ComponentDefinition = {
  name: 'heatmap',
  version: '1.0.0',
  docs: 'A grid of cells shaded by value, with row and column names, as reply heatmaps draw it. Hover or arrow keys read a cell; click or Enter picks it.',
  props: {
    rows: { type: 'array', description: 'The row names, down the side. Left out: numbered.' },
    columns: { type: 'array', description: 'The column names, along the bottom. Left out: numbered.' },
    values: { type: 'array', required: true, description: 'One list of numbers per row (null: no value). Up to 2,000 cells; later rows are left out past that.' },
    unit: { type: 'string', default: '', description: 'Shown with every value: "ms", "%", "$".' },
    format: { type: 'function', description: '(value) => text, for the hover card and the scale; otherwise the number with its unit.' },
    label: { type: 'string', default: 'value', description: 'What the values are: the hover card\'s row and the scale\'s name.' },
    lowColor: { type: 'enum', values: HEAT_COLORS, default: 'surface', description: 'The color the lowest values lean to.' },
    highColor: { type: 'enum', values: HEAT_COLORS, default: 'chart-1', description: 'The color of the highest values.' },
    min: { type: 'number', description: 'Fixes the low end of the shading (otherwise the lowest value).' },
    max: { type: 'number', description: 'Fixes the high end of the shading (otherwise the highest value).' },
    cellHeight: { type: 'number', default: 22, min: 8, max: 80, description: 'Height of a row of cells, in pixels.' },
    legend: { type: 'boolean', default: true, description: 'The low-to-high scale under the grid.' },
  },
  events: ['pick'],
  parts: {
    root: 'The heatmap',
    plot: 'The drawing (<svg>)',
    cells: 'The group of cells (each a <rect>; data-empty on those without a value)',
    cursor: 'The ring around the cell being read',
    scale: 'The low-to-high scale under the grid',
  },
  tokens: {
    '--tk-heatmap-low': 'The low end\'s color (over `lowColor`)',
    '--tk-heatmap-high': 'The high end\'s color (over `highColor`)',
  },
  example: { rows: DAYS, columns: HOURS, values: EXAMPLE_VALUES, label: 'builds', lowColor: 'surface', highColor: 'chart-1' },
  css: `
.tk-heatmap { --tk-hm-lo: var(--tk-heatmap-low, var(--tk-hm-lo-tone, var(--tk-surface))); --tk-hm-hi: var(--tk-heatmap-high, var(--tk-hm-hi-tone, var(--tk-chart-1))); position: relative; display: block; min-width: 0; }
.tk-heatmap-plot { min-width: 0; overflow-x: auto; overflow-y: hidden; }
.tk-heatmap-svg { display: block; max-width: none; cursor: pointer; touch-action: pan-x pan-y; }
.tk-heatmap-svg:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px; border-radius: var(--tk-radius-sm); }
.tk-heatmap-svg text { fill: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); }
.tk-heatmap-cell[data-empty] { fill: none; stroke: var(--tk-border); stroke-dasharray: 3 2; }
.tk-heatmap-cursor { fill: none; stroke: var(--tk-text); stroke-width: 2; pointer-events: none; }
.tk-heatmap-scale { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; min-width: 0; margin-top: 6px; color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); }
.tk-heatmap-scale[hidden] { display: none; }
.tk-heatmap-scale span { min-width: 0; overflow-wrap: anywhere; }
.tk-heatmap-scale i { flex: 0 1 90px; min-width: 24px; height: 8px; border-radius: min(99px, var(--tk-radius-sm)); background: linear-gradient(90deg, color-mix(in srgb, var(--tk-hm-hi) 12%, var(--tk-hm-lo)), var(--tk-hm-hi)); }
.tk-heatmap-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
`,
  create(initial, ctx) {
    let props = initial
    let grid: HeatGrid = heatGrid(props.rows, props.columns, props.values, numberOrNone(props.min), numberOrNone(props.max))
    let layout: HeatLayout | null = null
    /** The width last measured; 0 until it is. */
    let width = 0
    /** Placed for: the columns' left edge and width, and the rows' height, so a change moves only what it must. */
    let placedX = ''
    let placedTall = 0
    let at = -1
    let rect: DOMRect | null = null
    let pointer: { x: number; y: number } | null = null
    let session: AbortController | null = null
    let cells: SVGElement[] = []

    const part = (piece: string) => `component.tk-heatmap.${piece}`
    const { h, svg } = ctx
    const labels = svg('g', { class: 'tk-heatmap-labels' })
    const cellGroup = svg('g', { class: 'tk-heatmap-cells', 'data-tk-part': part('cells') })
    const cursor = svg('rect', { class: 'tk-heatmap-cursor', rx: 3, visibility: 'hidden', 'data-tk-part': part('cursor') })
    const plot = svg('svg', { class: 'tk-heatmap-svg', role: 'group', 'aria-roledescription': 'heatmap', tabindex: 0, width: '100%', 'data-tk-part': part('plot') }, labels, cellGroup, cursor)
    const box = h('div.tk-heatmap-plot', null, plot)
    const scale = h('div.tk-heatmap-scale', { 'data-tk-part': part('scale') })
    const live = h('span.tk-heatmap-live', { 'aria-live': 'polite' })
    const root = h('div.tk-heatmap', { 'data-tk-part': part('root') }, box, scale, live)
    const tips = hoverCardFor(ctx.onDispose)

    /** A value as text: the consumer's `format`, or the number with its unit. */
    function text(v: number) {
      if (typeof props.format === 'function') {
        try {
          return String((props.format as (v: number) => unknown)(v))
        } catch (e) {
          ctx.log('warn', `format failed: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
      return inUnit(formatNumber(v), String(props.unit ?? ''))
    }

    function colors() {
      root.style.setProperty('--tk-hm-lo-tone', toneColor(String(props.lowColor)))
      root.style.setProperty('--tk-hm-hi-tone', toneColor(String(props.highColor)))
    }

    function describe() {
      plot.setAttribute('aria-label', `Heatmap of ${String(props.label)}, ${grid.rows.length} rows by ${grid.cols.length} columns. Use the arrow keys to read the cells and Enter to pick one.`)
    }

    /** One cell per place in the grid, made only when the grid's shape changes. */
    function build() {
      const count = grid.rows.length * grid.cols.length
      if (cells.length !== count) {
        cells = Array.from({ length: count }, () => svg('rect', { class: 'tk-heatmap-cell', rx: 3 }))
        cellGroup.replaceChildren(...cells)
      }
      // A new shape puts every cell somewhere else, even with as many cells as before.
      placedX = ''
      placedTall = 0
      paint()
    }

    /** Each cell's fill from its value. */
    function paint() {
      const nx = grid.cols.length
      cells.forEach((cell, n) => {
        const v = grid.cells[Math.floor(n / nx)]![n % nx]!
        if (v === null) {
          cell.setAttribute('data-empty', '')
          cell.removeAttribute('style')
        } else {
          cell.removeAttribute('data-empty')
          cell.setAttribute('style', `fill:color-mix(in srgb, var(--tk-hm-hi) ${heatShade(v, grid)}%, var(--tk-hm-lo))`)
        }
      })
    }

    /** The low-to-high scale under the grid. */
    function legend() {
      scale.hidden = props.legend !== true || !grid.cols.length
      if (scale.hidden) return scale.replaceChildren()
      const notes = [grid.gaps ? '· outlined: no value' : '', grid.dropped ? `· first ${grid.rows.length} of ${grid.rows.length + grid.dropped} rows` : ''].filter(Boolean)
      scale.replaceChildren(h('span', { text: text(grid.low) }), h('i'), h('span', { text: `${text(grid.high)} ${String(props.label)}` }), ...notes.map((note) => h('span', { text: note })))
    }

    /** Put everything where it goes at the measured width. */
    function place() {
      setAt(-1)
      rect = null
      if (width <= 0) return
      const tall = Number(props.cellHeight)
      const l = heatLayout(heatWidth(width, grid), grid, tall)
      layout = l
      plot.setAttribute('width', String(l.width))
      plot.setAttribute('height', String(l.height))
      const nx = l.nx
      const columns = `${l.left} ${l.wide}`
      if (columns !== placedX) {
        cells.forEach((cell, n) => {
          cell.setAttribute('x', String(l.left + l.wide * (n % nx) + 1))
          cell.setAttribute('width', String(Math.max(1, l.wide - 2)))
        })
        placedX = columns
      }
      if (tall !== placedTall) {
        cells.forEach((cell, n) => {
          cell.setAttribute('y', String(l.top + tall * Math.floor(n / nx) + 1))
          cell.setAttribute('height', String(Math.max(1, tall - 2)))
        })
        placedTall = tall
      }
      cursor.setAttribute('width', String(Math.max(1, l.wide - 2)))
      cursor.setAttribute('height', String(Math.max(1, tall - 2)))
      // Names: every row, and as many columns as fit (every second, third...).
      const longest = grid.cols.reduce((n, name) => Math.max(n, name.length), 0)
      const every = Math.max(1, Math.ceil((Math.min(longest, 12) * 7 + 6) / Math.max(1, l.wide)))
      labels.replaceChildren(
        ...grid.rows.map((name, j) => svg('text', { x: 0, y: l.top + tall * j + tall / 2 + 4 }, clipText(name, l.left - 6))),
        ...grid.cols.flatMap((name, i) => (i % every ? [] : [svg('text', { x: l.left + l.wide * (i + 0.5), y: l.bottom + 14, 'text-anchor': 'middle' }, clipText(name, l.wide * every))])),
      )
    }

    /** Read cell `n` (-1: none): the ring and the hover card. */
    function setAt(n: number, byKey = false) {
      if (n === at) return
      at = n
      if (n < 0 || !layout) {
        cursor.setAttribute('visibility', 'hidden')
        tips.hide()
        return
      }
      const l = layout
      const [i, j] = [n % l.nx, Math.floor(n / l.nx)]
      cursor.setAttribute('transform', `translate(${l.left + l.wide * i + 1} ${l.top + l.tall * j + 1})`)
      cursor.setAttribute('visibility', 'visible')
      rect ??= plot.getBoundingClientRect()
      const v = grid.cells[j]![i]!
      const title = `${grid.rows[j]}, ${grid.cols[i]}`
      const value = v === null ? 'no value' : text(v)
      tips.show(
        { x: rect.left + l.left + l.wide * (i + 0.5), y: rect.top + l.top + l.tall * j },
        { title, rows: [{ label: String(props.label), value, color: v === null ? undefined : swatch(String(props.lowColor), String(props.highColor), heatShade(v, grid)) }] },
      )
      if (byKey) live.textContent = `${title}: ${value}`
    }

    function pick(n: number) {
      if (n < 0 || !layout) return
      const [i, j] = [n % layout.nx, Math.floor(n / layout.nx)]
      ctx.emit('pick', { row: j, col: i, value: grid.cells[j]![i]!, rowLabel: grid.rows[j], colLabel: grid.cols[i] })
    }

    const placeFrame = () => {
      if (!ctx.signal.aborted) place()
    }
    const pointFrame = () => {
      if (ctx.signal.aborted || !pointer || !layout) return
      rect ??= plot.getBoundingClientRect()
      setAt(cellAt(pointer.x - rect.left, pointer.y - rect.top, layout))
    }
    const cancels = new Map<() => void, () => void>()
    const later = (fn: () => void) => void cancels.set(fn, frame(fn))
    ctx.onDispose(() => {
      for (const cancel of cancels.values()) cancel()
      session?.abort()
    })

    const signal = ctx.signal
    plot.addEventListener('pointerenter', () => {
      rect = null
      session?.abort()
      session = new AbortController()
      // A scroll (the page's, or this grid's own sideways) moves the cells under the pointer.
      window.addEventListener('scroll', () => {
        rect = null
        setAt(-1)
      }, { capture: true, passive: true, signal: session.signal })
    }, { signal })
    plot.addEventListener('pointermove', (e) => {
      const p = e as PointerEvent
      pointer = { x: p.clientX, y: p.clientY }
      later(pointFrame)
    }, { signal })
    plot.addEventListener('pointerleave', () => {
      session?.abort()
      session = null
      pointer = null
      setAt(-1)
    }, { signal })
    plot.addEventListener('click', (e) => {
      if (!layout) return
      const p = e as MouseEvent
      rect ??= plot.getBoundingClientRect()
      pick(cellAt(p.clientX - rect.left, p.clientY - rect.top, layout))
    }, { signal })
    plot.addEventListener('keydown', (e) => {
      const key = (e as KeyboardEvent).key
      if (key === 'Escape') {
        setAt(-1)
        live.textContent = ''
        return
      }
      if (!layout || !layout.nx || !layout.ny) return
      if ((key === 'Enter' || key === ' ') && at >= 0) {
        e.preventDefault()
        pick(at)
        return
      }
      const next = gridStep(key, at, layout.nx, layout.ny)
      if (next === null) return
      e.preventDefault()
      rect = null
      setAt(next, true)
    }, { signal })
    plot.addEventListener('blur', () => {
      if (!pointer) setAt(-1)
    }, { signal })

    ctx.observeSize(box, (w) => {
      const next = Math.floor(w)
      if (next <= 0 || Math.abs(next - width) < 1) return
      width = next
      later(placeFrame)
    })

    colors()
    describe()
    build()
    legend()

    return {
      el: root,
      update(next, prev) {
        props = next
        const gridProps = ['rows', 'columns', 'values', 'min', 'max']
        if (gridProps.some((k) => !Object.is(next[k], prev[k]))) {
          const fresh = heatGrid(next.rows, next.columns, next.values, numberOrNone(next.min), numberOrNone(next.max))
          const shape = fresh.rows.join('\u0000') !== grid.rows.join('\u0000') || fresh.cols.join('\u0000') !== grid.cols.join('\u0000')
          const values = fresh.low !== grid.low || fresh.high !== grid.high || fresh.cells.some((row, j) => row.some((v, i) => !Object.is(v, grid.cells[j]![i])))
          grid = fresh
          if (shape) {
            build()
            describe()
            later(placeFrame)
          } else if (values) {
            paint()
            // The ring stays, but what the card says may not: read the cell again next time.
            setAt(-1)
          }
        }
        if (next.lowColor !== prev.lowColor || next.highColor !== prev.highColor) colors()
        if (next.label !== prev.label) describe()
        if (next.cellHeight !== prev.cellHeight) later(placeFrame)
        if (gridProps.some((k) => !Object.is(next[k], prev[k])) || ['unit', 'format', 'label', 'legend'].some((k) => !Object.is(next[k], prev[k]))) legend()
      },
    }
  },
}
