// A `dashboard` block: several cards in one fence, since only top-level fences are drawn.
// Lines before the first `=== name Title` apply to every section; `filter:` adds controls
// that narrow all of them. The parsing is pure; `drawDashboard` draws it.

import { DataError, formatValue, type Table, type Value } from '../../../shared/data/table'
import type { ReplyBlockContext } from '../../plugins/api'
import { el } from './dom'

export const MAX_SECTIONS = 12
export const MAX_FILTERS = 4
/** A column with more different values than this can't be picked from a list. */
export const MAX_CHOICES = 200

export interface Section {
  name: string
  title: string
  lines: string[]
  wide: boolean
}

export interface Dashboard {
  columns: number
  filters: string[]
  /** Data lines every section gets (`from:`, `where:`, `derive:`). */
  shared: string[]
  /** Typed rows or a query above the sections, from the `rows:` or `query:` line on. */
  tail: string[] | null
  sections: Section[]
}

/** The lines that take everything after them. */
const TAIL = /^\s*(rows|query)\s*:/i

export function parseDashboard(source: string): Dashboard {
  const dash: Dashboard = { columns: 2, filters: [], shared: [], tail: null, sections: [] }
  let section: Section | null = null
  for (const raw of source.split('\n')) {
    const line = raw.trim()
    const head = /^===\s*([a-z][a-z0-9-]*)\s*(.*)$/i.exec(line)
    if (head) {
      const name = head[1]!.toLowerCase()
      if (name === 'dashboard' || name === 'next') throw new DataError(`A ${name} can't be a section of a dashboard.`)
      section = { name, title: head[2]!.trim(), lines: [], wide: name === 'table' }
      dash.sections.push(section)
      continue
    }
    if (section) {
      const wide = /^wide\s*:\s*(yes|no)$/i.exec(line)
      // Not `wide:` inside typed rows or a query, where the line is theirs.
      if (wide && !section.lines.some((l) => TAIL.test(l))) section.wide = wide[1]!.toLowerCase() === 'yes'
      else section.lines.push(raw)
      continue
    }
    if (dash.tail) {
      if (line) dash.tail.push(raw.trimEnd())
      continue
    }
    if (!line) continue
    // A query takes the lines after it, as rows do, up to the first section.
    if (/^query\s*:/i.test(line)) {
      dash.tail = [line]
      continue
    }
    const own = /^(columns|filter|rows)\s*:\s*(.*)$/i.exec(line)
    if (own?.[1]!.toLowerCase() === 'columns') {
      const n = Number(own[2])
      if (n !== 1 && n !== 2 && n !== 3) throw new DataError('"columns:" is 1, 2 or 3.')
      dash.columns = n
    } else if (own?.[1]!.toLowerCase() === 'filter') {
      dash.filters = own[2]!.split(',').map((s) => s.trim()).filter(Boolean)
      if (dash.filters.length > MAX_FILTERS) throw new DataError(`At most ${MAX_FILTERS} filters.`)
    } else if (own && !own[2]) dash.tail = ['rows:']
    else dash.shared.push(line)
  }
  if (!dash.sections.length) throw new DataError('Start each section with "=== name Title", for example "=== chart By month".')
  if (dash.sections.length > MAX_SECTIONS) throw new DataError(`At most ${MAX_SECTIONS} sections.`)
  return dash
}

/** The shared lines as a data source of their own, for the filters' choices. */
export const sharedSource = (dash: Dashboard, wheres: string[] = []) =>
  [...dash.shared.filter((l) => /^(from|where|derive)\s*:/i.test(l)), ...wheres, ...(dash.tail ?? [])].join('\n')

/** What one section's card is given: its own lines, the filters, then what is shared. */
export function sectionSource(dash: Dashboard, section: Section, wheres: string[] = []): string {
  const at = section.lines.findIndex((l) => TAIL.test(l))
  const head = (at < 0 ? section.lines : section.lines.slice(0, at)).filter((l) => l.trim())
  const tail = at < 0 ? [] : section.lines.slice(at)
  // A section with a file or rows of its own keeps them, and the shared steps and filters
  // (made for the shared columns) stay out of it. A query of its own still uses the
  // shared connection.
  const ownData = head.some((l) => /^\s*from\s*:/i.test(l)) || /^\s*rows/i.test(tail[0] ?? '')
  const hasShared = !!dash.tail || dash.shared.some((l) => /^from\s*:/i.test(l))
  if (ownData || !hasShared) return section.lines.join('\n').trim()
  return [...head, ...wheres, ...dash.shared, ...(tail.length ? tail : (dash.tail ?? []))].join('\n').trim()
}

/** A filter's choice as a `where:` line, or null when the value can't be written in one. */
export function whereLine(column: string, value: Value): string | null {
  if (value === null || column.includes(']')) return null
  const name = `[${column}]`
  if (typeof value === 'number') return `where: ${name} = ${value < 0 ? `(0 - ${-value})` : value}`
  if (typeof value === 'boolean') return `where: ${name} = ${value}`
  const text = value instanceof Date ? formatValue(value) : value
  if (text.includes('\n')) return null
  const quote = !text.includes('"') ? '"' : !text.includes("'") ? "'" : null
  return quote && `where: ${name} = ${quote}${text}${quote}`
}

/** The values a filter offers, in order, or a reason there is no list. */
export function choicesFor(table: Table, column: string): { column: string; values: Value[] } {
  const i = table.columns.findIndex((c) => c.name.toLowerCase() === column.toLowerCase())
  if (i < 0) throw new DataError(`There is no column \`${column}\` to filter by.`)
  const name = table.columns[i]!.name
  const byText = new Map<string, Value>()
  for (const row of table.rows) {
    const value = row[i]!
    if (value !== null && whereLine(name, value)) byText.set(formatValue(value), value)
  }
  if (byText.size > MAX_CHOICES) throw new DataError(`"${name}" has ${byText.size} different values: too many to filter by.`)
  return { column: name, values: [...byText].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([, v]) => v) }
}

export function drawDashboard(root: HTMLElement, block: ReplyBlockContext) {
  const dash = parseDashboard(block.source)
  root.dataset.tkPart = 'chat.block.dashboard'
  const bar = el('div', { class: 'tkb-dash-filters' })
  const grid = el('div', { class: `tkb-dash-grid cols-${dash.columns}` })
  root.append(el('div', { class: 'tkb-dash' }, ...(dash.filters.length ? [bar] : []), grid))

  /** Chosen value of each filter, as text; '' is all. */
  const saved = block.state.get() as Record<string, string> | null
  const chosen: Record<string, string> = saved && typeof saved === 'object' ? { ...saved } : {}
  let wheres: string[] = []
  let stops: (() => void)[] = []

  function sections() {
    for (const stop of stops.splice(0)) stop()
    grid.replaceChildren(
      ...dash.sections.map((section) => {
        const body = el('div', {})
        const box = el('div', { class: `tkb-dash-section${section.wide ? ' wide' : ''}` }, ...(section.title ? [el('h4', {}, section.title)] : []), body)
        stops.push(block.card(body, section.name, sectionSource(dash, section, wheres), section.title))
        return box
      }),
    )
  }

  /** The rows the sections are drawn from, for the card's CSV items. */
  function offer() {
    const source = sharedSource(dash, wheres)
    if (!/^(from|rows)\s*:/im.test(source)) return
    void block.data([], source).then((d) => block.offerData({ columns: d.columns.map((c) => c.name), rows: d.rows })).catch(() => {})
  }

  if (!dash.filters.length) {
    offer()
    return sections()
  }

  void block
    .data([], sharedSource(dash))
    .then((data) => {
      const lists = dash.filters.map((f) => choicesFor(data, f))
      const selects = lists.map(({ column, values }) => {
        const select = el('select', { class: 'tk-input' })
        select.append(el('option', { value: '' }, 'All'), ...values.map((v) => el('option', { value: formatValue(v) }, formatValue(v))))
        select.value = values.some((v) => formatValue(v) === chosen[column]) ? chosen[column]! : ''
        select.addEventListener('change', () => apply(true))
        return { column, values, select }
      })
      const clear = el('button', { type: 'button', class: 'tk-button' }, 'Clear')
      clear.addEventListener('click', () => {
        for (const s of selects) s.select.value = ''
        apply(true)
      })
      bar.append(...selects.map((s) => el('label', {}, el('span', {}, s.column), s.select)), clear)

      function apply(byUser: boolean) {
        const picked = selects.filter((s) => s.select.value !== '')
        wheres = picked.map((s) => whereLine(s.column, s.values.find((v) => formatValue(v) === s.select.value)!)!)
        clear.hidden = !picked.length
        sections()
        offer()
        if (!byUser) return
        block.state.set(Object.fromEntries(picked.map((s) => [s.column, s.select.value])))
        // Shown as a chip in the message box; an empty note takes it away again.
        block.tell(picked.map((s) => `${s.column}: ${s.select.value}`).join(', '))
      }
      apply(false)
    })
    .catch((e) => block.fail(e))
}
