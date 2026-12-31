// The `timeline` card: dated items and spans on a time axis, in lanes so nothing overlaps.
// A narrow card (or names too long to place) gets a list down the page instead. Reading and
// layout are pure; only `drawTimeline` touches the page. All text goes in as text.
//
//   name | start | end (optional) | note (optional)
//
// Dates are read as written, with no time zone of this computer involved: everything is held
// as UTC, as the data engine does, unless a time carries its own zone.

import { parseDate } from '../../../shared/data/read'
import { columnIndex, DataError, formatDate, noColumn, type Value } from '../../../shared/data/table'
import type { BlockData, HoverContent } from '../../plugins/api'
import { sourceNote, whenLoaded } from './dataBlocks'
import { atWidth, el, svg } from './dom'
import type { BuiltInContext } from './nextCard'
import { looksFor } from './styling'

export const MAX_TIMELINE_ITEMS = 2000
/** The lines a timeline from data takes besides the data steps: which column is which. */
export const TIMELINE_OPTIONS = ['name', 'start', 'end', 'note']

/** How finely a date was written, which says how it is shown and what an end includes. */
export type Precision = 'year' | 'quarter' | 'month' | 'day' | 'minute'

export interface When {
  at: number
  precision: Precision
  /** A time of day with no date. */
  clock: boolean
}

export interface TimelineItem {
  name: string
  start: When
  end: When | null
  note: string
  /** Where it begins and ends on the axis. An end day (month, year) is part of the span. */
  from: number
  to: number
}

export interface Timeline {
  items: TimelineItem[]
  /** Every item is a time of day. */
  clock: boolean
}

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const FULL_MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

/** `Date.UTC` reads years under 100 as 19xx, so the year is set on its own. */
function utc(year: number, month = 0, day = 1) {
  const date = new Date(0)
  date.setUTCFullYear(year, month, day)
  return date.getTime()
}

function monthNumber(word: string) {
  const lower = word.toLowerCase().replace(/\.$/, '')
  const i = FULL_MONTHS.findIndex((m) => m === lower || m.slice(0, 3) === lower || (m === 'september' && lower === 'sept'))
  return i < 0 ? null : i
}

const day = (year: number, month: number, date: number): When | null => {
  const at = utc(year, month, date)
  const check = new Date(at)
  // "31 Feb" would otherwise become a day in March.
  return check.getUTCMonth() === month && check.getUTCDate() === date ? { at, precision: 'day', clock: false } : null
}

/**
 * A year (2026), quarter (Q2 2026), month (2026-03, Mar 2026), day (2026-03-05, 5 Mar 2026,
 * Mar 5, 2026), day and time (2026-03-05 14:30) or time of day (14:30). Null for the rest.
 */
export function parseWhen(text: string): When | null {
  const s = text.trim()
  let m: RegExpExecArray | null
  if ((m = /^\d{3,4}$/.exec(s))) return { at: utc(Number(s)), precision: 'year', clock: false }
  if ((m = /^(?:q([1-4])\s+(\d{4})|(\d{4})[\s-]*q([1-4]))$/i.exec(s))) {
    return { at: utc(Number(m[2] ?? m[3]), (Number(m[1] ?? m[4]) - 1) * 3), precision: 'quarter', clock: false }
  }
  if ((m = /^(\d{4})[-/](\d{1,2})$/.exec(s))) {
    const month = Number(m[2]) - 1
    return month >= 0 && month < 12 ? { at: utc(Number(m[1]), month), precision: 'month', clock: false } : null
  }
  if ((m = /^(\d{1,2}):(\d{2})$/.exec(s))) {
    const [h, min] = [Number(m[1]), Number(m[2])]
    return h <= 24 && min < 60 && (h < 24 || min === 0) ? { at: h * HOUR + min * MINUTE, precision: 'minute', clock: true } : null
  }
  if ((m = /^([a-z]+\.?)\s+(\d{4})$/i.exec(s))) {
    const month = monthNumber(m[1]!)
    return month === null ? null : { at: utc(Number(m[2]), month), precision: 'month', clock: false }
  }
  if ((m = /^(\d{1,2})\s+([a-z]+\.?)\s+(\d{4})$/i.exec(s))) {
    const month = monthNumber(m[2]!)
    return month === null ? null : day(Number(m[3]), month, Number(m[1]))
  }
  if ((m = /^([a-z]+\.?)\s+(\d{1,2}),?\s+(\d{4})$/i.exec(s))) {
    const month = monthNumber(m[1]!)
    return month === null ? null : day(Number(m[3]), month, Number(m[2]))
  }
  const date = parseDate(s)
  return date ? { at: date.getTime(), precision: /\d[T ]\d/.test(s) ? 'minute' : 'day', clock: false } : null
}

/** Where a period stops: a span to "2026-03" runs through March. A time is just that moment. */
function endOf({ at, precision }: When) {
  const date = new Date(at)
  const [year, month] = [date.getUTCFullYear(), date.getUTCMonth()]
  if (precision === 'year') return utc(year + 1)
  if (precision === 'quarter') return utc(year, month + 3)
  if (precision === 'month') return utc(year, month + 1)
  return precision === 'day' ? at + DAY : at
}

function dateOrThrow(text: string, where: string): When {
  const when = parseWhen(text)
  if (when) return when
  const why = /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(text.trim())
    ? 'reads two ways (which is the month?). Write 2026-03-05 or 5 Mar 2026.'
    : "isn't a date. Use 2026, Q2 2026, 2026-03, 2026-03-05, 5 Mar 2026, 2026-03-05 14:30 or 14:30."
  throw new DataError(`${where}: "${text.trim()}" ${why}`)
}

function item(name: string, start: When, end: When | null, note: string, where: string): TimelineItem {
  if (end && end.clock !== start.clock) throw new DataError(`${where}: start and end must both be times, or both dates.`)
  const to = end ? endOf(end) : start.at
  if (to < start.at || (end && end.at < start.at && to === start.at)) throw new DataError(`${where}: "${name}" ends before it starts.`)
  // A span of no length is drawn as a moment.
  return { name, start, end: to > start.at ? end : null, note, from: start.at, to }
}

function timeline(items: TimelineItem[]): Timeline {
  if (!items.length) throw new DataError('There is nothing on the timeline: write "name | start | end | note" lines.')
  if (items.length > MAX_TIMELINE_ITEMS) throw new DataError(`A timeline holds at most ${MAX_TIMELINE_ITEMS} items, not ${items.length}. Narrow it down ("where:" or "limit:" for data).`)
  const clock = items[0]!.start.clock
  if (items.some((i) => i.start.clock !== clock)) throw new DataError("Times of day and dates can't share a timeline: give every time its date.")
  // By time, and where two start together, as written.
  return { items: [...items].sort((a, b) => a.from - b.from), clock }
}

export function isDataTimeline(source: string) {
  return source.split('\n').some((line) => /^\s*(from|rows)\s*:/i.test(line) && !line.includes('|'))
}

/** The typed format. */
export function parseTimeline(source: string): Timeline {
  const items = source.split('\n').flatMap((raw, n) => {
    const line = raw.trim()
    if (!line) return []
    const where = `Line ${n + 1}`
    const [name = '', start = '', end = '', ...note] = line.split('|').map((s) => s.trim())
    if (!name || !start) throw new DataError(`${where}: "${line}" isn't "name | start | end (optional) | note (optional)".`)
    const open = end === '' || end === '-'
    if (!open && !note.length && !parseWhen(end) && !/\d/.test(end)) throw new DataError(`${where}: "${end}" isn't a date. For a note with no end, leave the end empty: name | start | | note`)
    return [item(name, dateOrThrow(start, where), open ? null : dateOrThrow(end, where), note.join(' | '), where)]
  })
  return timeline(items)
}

function fromValue(value: Value, where: string): When | null {
  if (value === null) return null
  if (value instanceof Date) return { at: value.getTime(), precision: value.getTime() % DAY ? 'minute' : 'day', clock: false }
  return dateOrThrow(String(value), where)
}

/** A table's rows as items: columns called name, start, end and note, or the ones picked. */
export function timelineFromData(data: Pick<BlockData, 'columns' | 'rows' | 'options'>): Timeline & { notes: string[] } {
  const { columns, rows } = data
  const pick = (role: string, otherwise: () => number) => {
    const asked = data.options[role]
    if (asked) {
      const at = columnIndex(columns, asked)
      if (at < 0) throw noColumn(asked, columns)
      return at
    }
    const own = columns.findIndex((c) => c.name.toLowerCase() === role)
    return own >= 0 ? own : otherwise()
  }
  const dates = columns.flatMap((c, i) => (c.type === 'date' ? [i] : []))
  const start = pick('start', () => dates[0] ?? -1)
  if (start < 0) throw new DataError(`Say which column has the dates: "start: column". The columns are: ${columns.map((c) => c.name).join(', ')}.`)
  const end = pick('end', () => dates.find((i) => i > start) ?? -1)
  const name = pick('name', () => columns.findIndex((c, i) => c.type === 'text' && i !== start && i !== end))
  if (name < 0) throw new DataError(`Say which column has the names: "name: column". The columns are: ${columns.map((c) => c.name).join(', ')}.`)
  const note = pick('note', () => -1)

  let left = 0
  const items = rows.flatMap((row, r) => {
    const where = `Row ${r + 1}`
    const first = fromValue(row[start]!, where)
    const called = row[name]
    if (!first || called === null || called === undefined) {
      left++
      return []
    }
    const said = note < 0 ? null : row[note]!
    return [item(String(called), first, end < 0 ? null : fromValue(row[end]!, where), said === null ? '' : said instanceof Date ? formatDate(said) : String(said), where)]
  })
  const notes = left ? [`${left} ${left === 1 ? 'row' : 'rows'} without a name or start left out`] : []
  return { ...timeline(items), notes }
}

// How dates are said.

const two = (n: number) => String(n).padStart(2, '0')
const timeText = (date: Date) => `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`
const dayText = (date: Date) => `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`

export function formatWhen({ at, precision, clock }: When) {
  // "24:00" stays as written rather than turning into the next day's 00:00.
  if (clock) return at === DAY ? '24:00' : timeText(new Date(at))
  const date = new Date(at)
  const year = date.getUTCFullYear()
  if (precision === 'year') return String(year)
  if (precision === 'quarter') return `Q${date.getUTCMonth() / 3 + 1} ${year}`
  if (precision === 'month') return `${MONTHS[date.getUTCMonth()]} ${year}`
  return precision === 'day' ? dayText(date) : `${dayText(date)}, ${timeText(date)}`
}

/** "2 – 6 Mar 2026": what both ends share is said once. */
export function formatRange({ start, end }: Pick<TimelineItem, 'start' | 'end'>) {
  const from = formatWhen(start)
  if (!end) return from
  const to = formatWhen(end)
  if (from === to) return from
  const [a, b] = [new Date(start.at), new Date(end.at)]
  const sameYear = a.getUTCFullYear() === b.getUTCFullYear()
  if (!start.clock && start.precision === end.precision && sameYear) {
    if (start.precision === 'day') return a.getUTCMonth() === b.getUTCMonth() ? `${a.getUTCDate()} – ${to}` : `${a.getUTCDate()} ${MONTHS[a.getUTCMonth()]} – ${to}`
    if (start.precision === 'month') return `${MONTHS[a.getUTCMonth()]} – ${to}`
    if (start.precision === 'quarter') return `${from.slice(0, 2)} – ${to}`
    if (start.precision === 'minute' && dayText(a) === dayText(b)) return `${from} – ${timeText(b)}`
  }
  return `${from} – ${to}`
}

const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

/** How long a span is, in the units it was written in. */
export function lasting({ start, end, from, to }: TimelineItem) {
  if (!end) return ''
  const [a, b] = [new Date(from), new Date(to)]
  const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth()
  if (start.precision === 'year' && end.precision === 'year') return count(months / 12, 'year')
  const coarse = (p: Precision) => p === 'month' || p === 'quarter' || p === 'year'
  if (coarse(start.precision) && coarse(end.precision)) return count(months, 'month')
  const minutes = Math.round((to - from) / MINUTE)
  if ((start.precision === 'minute' || end.precision === 'minute') && minutes < 48 * 60) {
    const [h, m] = [Math.floor(minutes / 60), minutes % 60]
    return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ')
  }
  return count(Math.round((to - from) / DAY), 'day')
}

// The time axis.

type Unit = 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year'
const SIZE: Record<Unit, number> = { minute: MINUTE, hour: HOUR, day: DAY, week: 7 * DAY, month: 30.44 * DAY, year: 365.25 * DAY }
const TICK_STEPS: [Unit, number][] = [
  ...[1, 5, 10, 15, 30].map((n): [Unit, number] => ['minute', n]),
  ...[1, 2, 3, 6, 12].map((n): [Unit, number] => ['hour', n]),
  ['day', 1], ['day', 2], ['week', 1], ['week', 2],
  ...[1, 2, 3, 6].map((n): [Unit, number] => ['month', n]),
  ...[1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].map((n): [Unit, number] => ['year', n]),
]
/** The finest tick that means anything for a date written this way. */
const FINEST: Record<Precision, number> = { minute: MINUTE, day: DAY, month: 28 * DAY, quarter: 28 * DAY, year: 365 * DAY }

export interface TimeTick {
  at: number
  label: string
  /** The bigger unit it falls in (the year of a month), or '' when the label says it all. */
  context: string
}

/** Marks between `low` and `high`, at least `gap` pixels apart on `width` pixels. */
export function timeTicks(low: number, high: number, width: number, { gap = 58, finest = MINUTE, clock = false } = {}): TimeTick[] {
  const [unit, step] = TICK_STEPS.find(([u, n]) => SIZE[u] * n >= finest && ((SIZE[u] * n) / (high - low)) * width >= gap) ?? TICK_STEPS.at(-1)!
  const out: TimeTick[] = []
  const add = (at: number) => {
    if (at < low || at > high) return
    const date = new Date(at)
    const year = String(date.getUTCFullYear())
    const month = MONTHS[date.getUTCMonth()]!
    if (unit === 'year') out.push({ at, label: year, context: '' })
    else if (unit === 'month') out.push({ at, label: month, context: year })
    else if (unit === 'day' || unit === 'week') out.push({ at, label: `${date.getUTCDate()} ${month}`, context: year })
    else out.push({ at, label: timeText(date), context: clock ? '' : dayText(date) })
  }
  if (unit === 'year' || unit === 'month') {
    const months = unit === 'year' ? step * 12 : step
    const date = new Date(low)
    for (let i = Math.floor((date.getUTCFullYear() * 12 + date.getUTCMonth()) / months) * months; utc(0, i) <= high; i += months) add(utc(0, i))
  } else {
    const size = SIZE[unit] * step
    // 1970 began on a Thursday; weeks are marked on Mondays.
    const offset = unit === 'week' ? 4 * DAY : 0
    for (let at = Math.floor((low - offset) / size) * size + offset; at <= high; at += size) add(at)
  }
  return out
}

/** The context an instant is in, in the same words as the ticks'. */
function contextOf(ticks: TimeTick[], at: number) {
  const sample = ticks.find((t) => t.context)?.context
  if (!sample) return ''
  const date = new Date(at)
  return /^\d+$/.test(sample) ? String(date.getUTCFullYear()) : dayText(date)
}

// Placing it all.

/** The room kept for markers at both ends of the axis. */
const PAD = 8
const MARK = 6
const LABEL_GAP = 6
const BETWEEN = 12

export interface Placed {
  item: TimelineItem
  lane: number
  /** The bar's ends, or both the marker's middle. */
  x0: number
  x1: number
  /** Where the name goes, and whether that is inside the bar or beside it. */
  label: { x: number; side: 'inside' | 'right' | 'left'; width: number }
  /** The stretch of its lane that it takes up, name included. */
  left: number
  right: number
}

export interface AxisText {
  x: number
  text: string
}

export interface TimelineLayout {
  placed: Placed[]
  lanes: number
  grid: number[]
  /** Tick names (centered) and, under them, the years or days they fall in (from the left). */
  ticks: AxisText[]
  context: AxisText[]
}

export type Measure = (text: string, item?: TimelineItem) => number

/** A rough width for text at 12px, for where there is no page to measure it on. */
export const roughWidth: Measure = (text) => text.length * 6.8

/**
 * Items into lanes and ticks along the axis for a card `width` pixels wide. Null when some
 * name fits nowhere, so the card shows a list instead of cutting or overlapping it.
 */
export function layoutTimeline({ items, clock }: Timeline, width: number, measure: Measure = roughWidth): TimelineLayout | null {
  let low = Math.min(...items.map((i) => i.from))
  let high = Math.max(...items.map((i) => i.to))
  const finest = Math.min(...items.flatMap((i) => [FINEST[i.start.precision], ...(i.end ? [FINEST[i.end.precision]] : [])]))
  // One moment on its own still needs an axis around it.
  const spare = high > low ? (high - low) * 0.02 : finest === MINUTE ? 30 * MINUTE : finest * 2
  low -= spare
  high += spare
  const x = (at: number) => PAD + ((at - low) / (high - low)) * (width - PAD * 2)

  const taken: [number, number][][] = []
  const placed: Placed[] = []
  for (const one of items) {
    const name = measure(one.name, one)
    const x0 = x(one.from)
    const x1 = one.end ? Math.max(x(one.to), x0 + 4) : x0
    const [first, last] = one.end ? [x0, x1] : [x0 - MARK, x0 + MARK]
    const choices: Pick<Placed, 'label' | 'left' | 'right'>[] = []
    if (one.end && x1 - x0 >= name + 14) choices.push({ label: { x: x0 + 7, side: 'inside', width: name }, left: first, right: last })
    if (last + LABEL_GAP + name <= width) choices.push({ label: { x: last + LABEL_GAP, side: 'right', width: name }, left: first, right: last + LABEL_GAP + name })
    if (first - LABEL_GAP - name >= 0) choices.push({ label: { x: first - LABEL_GAP, side: 'left', width: name }, left: first - LABEL_GAP - name, right: last })
    if (!choices.length) return null
    for (let lane = 0; ; lane++) {
      const used = (taken[lane] ??= [])
      const fit = choices.find((c) => used.every(([a, b]) => c.right + BETWEEN <= a || c.left >= b + BETWEEN))
      if (!fit) continue
      used.push([fit.left, fit.right])
      placed.push({ item: one, lane, x0, x1, ...fit })
      break
    }
  }

  const marks = timeTicks(low, high, width - PAD * 2, { finest, clock })
  const ticks: AxisText[] = []
  let end = -Infinity
  for (const mark of marks) {
    const half = measure(mark.label) / 2
    const at = Math.min(width - half, Math.max(half, x(mark.at)))
    if (at - half < end + 8) continue
    end = at + half
    ticks.push({ x: at, text: mark.label })
  }
  // The year (or day) is said at the left and wherever it changes.
  const context: AxisText[] = []
  let said = contextOf(marks, low)
  if (said) context.push({ x: 0, text: said })
  for (const mark of marks) {
    if (mark.context === said) continue
    said = mark.context
    const size = measure(said)
    const at = Math.min(width - size, Math.max(0, x(mark.at) - measure(mark.label) / 2))
    const before = context.at(-1)
    if (before && at < before.x + measure(before.text) + 10) context.pop()
    context.push({ x: at, text: said })
  }
  return { placed, lanes: taken.length, grid: marks.map((m) => x(m.at)), ticks, context }
}

// Drawing.

/** Under this the card is a list: an axis would have no room for names. */
const NARROW = 420
const LANE = 26
const BAR = 20
const SIZE_PX = 12

/** The hover card's rows for one item. A long note is split, since a row doesn't wrap. */
export function timelineTip(one: TimelineItem): HoverContent {
  const rows: HoverContent['rows'] = one.end
    ? [
        { label: 'From', value: formatWhen(one.start) },
        { label: 'To', value: formatWhen(one.end) },
        { label: 'Lasts', value: lasting(one) },
      ]
    : [{ label: 'When', value: formatWhen(one.start) }]
  if (one.note.length > 36) {
    const lines = one.note.match(/\S.{0,43}(?=\s|$)|\S{44}/g) ?? [one.note]
    rows.push({ label: 'Note' }, ...lines.map((label) => ({ label })))
  } else if (one.note) rows.push({ label: 'Note', value: one.note })
  return { title: one.name, rows }
}

/** Widths as the card's font really draws them, at the size style lines ask for. */
function measurer(host: HTMLElement, looks: BuiltInContext['looks']): Measure {
  const pen = document.createElement('canvas').getContext('2d')
  const family = getComputedStyle(host).fontFamily || 'sans-serif'
  return (text, one) => {
    const asked = Number(((one && looksFor(looks, 'box', one.name).size) || looksFor(looks, 'card').size || '').replace(/px$/, ''))
    const size = asked >= 11 && asked <= 32 ? asked : SIZE_PX
    if (!pen) return roughWidth(text) * (size / SIZE_PX)
    pen.font = `${size}px ${family}`
    // A little over, for letter spacing a theme may add.
    return Math.ceil(pen.measureText(text).width * 1.03) + 2
  }
}

function chartOf(layout: TimelineLayout, width: number, block: BuiltInContext) {
  const { placed, lanes, grid, ticks, context } = layout
  const bottom = lanes * LANE + 4
  const height = bottom + (context.length ? 34 : 20)
  const first = placed[0]!.item
  const last = placed.reduce((a, b) => (b.item.to > a.item.to ? b : a)).item
  const root = svg('svg', {
    width,
    height,
    role: 'img',
    tabindex: 0,
    'aria-label': `Timeline of ${count(placed.length, 'item')}, ${formatWhen(first.start)} to ${formatWhen(last.end ?? last.start)}. Use the arrow keys to read them.`,
  })
  for (const at of grid) root.append(svg('line', { class: 'tkb-timeline-grid', x1: at, x2: at, y1: 0, y2: bottom }))
  root.append(svg('line', { class: 'tkb-timeline-axis', x1: 0, x2: width, y1: bottom, y2: bottom }))
  for (const tick of ticks) root.append(svg('text', { class: 'tkb-timeline-tick', x: tick.x, y: bottom + 15, 'text-anchor': 'middle' }, tick.text))
  for (const part of context) root.append(svg('text', { class: 'tkb-timeline-context', x: part.x, y: bottom + 29 }, part.text))

  const groups = placed.map(({ item: one, lane, x0, x1, label, left, right }) => {
    const middle = lane * LANE + LANE / 2
    const g = svg('g', { class: `tkb-timeline-item tkb-timeline-${one.end ? 'span' : 'point'} tkb-timeline-${label.side}`, 'data-node': one.name })
    g.dataset.tkPart = 'chat.block.timeline.item'
    // What the pointer can hit: a path, so `style box` doesn't paint it.
    g.append(svg('path', { class: 'tkb-timeline-hit', d: `M${left - 3} ${middle - LANE / 2}H${right + 3}V${middle + LANE / 2}H${left - 3}Z` }))
    if (one.end) g.append(svg('rect', { x: x0, y: middle - BAR / 2, width: x1 - x0, height: BAR, rx: Math.min(5, (x1 - x0) / 2) }))
    else g.append(svg('polygon', { points: `${x0},${middle - MARK} ${x0 + MARK},${middle} ${x0},${middle + MARK} ${x0 - MARK},${middle}` }))
    g.append(svg('text', { x: label.x, y: middle + 4, 'text-anchor': label.side === 'left' ? 'end' : 'start' }, one.name))
    root.append(g)
    return g
  })

  let at = -1
  const mark = (i: number) => {
    at = i
    groups.forEach((g, n) => {
      g.classList.toggle('tkb-timeline-on', n === i)
      g.classList.toggle('tkb-dim', i >= 0 && n !== i)
    })
  }
  const clear = () => {
    mark(-1)
    block.hoverCard.hide()
  }
  groups.forEach((g, i) => {
    g.addEventListener('pointermove', (e) => {
      mark(i)
      block.hoverCard.show({ x: e.clientX, y: e.clientY }, timelineTip(placed[i]!.item))
    })
    g.addEventListener('pointerleave', clear)
  })
  root.addEventListener('blur', clear)
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return clear()
    const end = placed.length - 1
    const to =
      e.key === 'ArrowRight' || e.key === 'ArrowDown' ? Math.min(end, at + 1)
      : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? (at < 0 ? end : Math.max(0, at - 1))
      : e.key === 'Home' ? 0
      : e.key === 'End' ? end
      : null
    if (to === null) return
    // A card in a gallery must not page while it is being read.
    e.preventDefault()
    e.stopPropagation()
    mark(to)
    const box = root.getBoundingClientRect()
    const { x0, x1, lane, item: one } = placed[to]!
    block.hoverCard.show({ x: box.left + (x0 + x1) / 2, y: box.top + (lane + 0.5) * LANE }, timelineTip(one))
  })
  return root
}

/** Down the page, with everything written out, so there is nothing to hover for. */
function listOf({ items }: Timeline) {
  const rows = items.map((one) => {
    const body = el(
      'div',
      {},
      el('small', {}, one.end ? `${formatRange(one)} · ${lasting(one)}` : formatRange(one)),
      el('strong', {}, one.name),
      ...(one.note ? [el('p', {}, one.note)] : []),
    )
    const row = el('li', { class: `tkb-timeline-row tkb-timeline-${one.end ? 'span' : 'point'}`, 'data-node': one.name }, el('i', { 'aria-hidden': 'true' }), body)
    row.dataset.tkPart = 'chat.block.timeline.item'
    return row
  })
  return el('ol', { class: 'tkb-timeline-list' }, ...rows)
}

export function drawTimeline(host: HTMLElement, block: BuiltInContext) {
  const draw = (found: Timeline) => {
    const area = el('div', { class: 'tkb-timeline' })
    area.dataset.tkPart = 'chat.block.timeline'
    host.append(area)
    block.offerData({
      columns: ['name', 'start', 'end', 'note'],
      rows: found.items.map((i) => [i.name, formatWhen(i.start), i.end ? formatWhen(i.end) : '', i.note]),
    })
    return atWidth(area, (width) => {
      block.hoverCard.hide()
      const layout = width < NARROW ? null : layoutTimeline(found, width, measurer(area, block.looks))
      return [layout ? chartOf(layout, width, block) : listOf(found)]
    })
  }

  if (!isDataTimeline(block.source)) return draw(parseTimeline(block.source))
  return whenLoaded(host, block, TIMELINE_OPTIONS, (data) => {
    const found = timelineFromData(data)
    const stop = draw(found)
    host.append(sourceNote(data, found.notes))
    return stop
  })
}
