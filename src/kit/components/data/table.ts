// tk-table: the data table for panels. Sorting, paging, folding rows under a column's values
// and totals are the reply table's own model (chat/blocks/tableView.ts), so a panel's table
// and a reply's agree; this file is the DOM around it.
//
// How it stays cheap with thousands of rows:
//  - a row's element is built once (in one pass, into a DocumentFragment) and kept by its
//    place in `rows`, so a new sort or page only moves elements that exist;
//  - one listener per event type on the root, never per cell;
//  - cells that hold another component (a bar, a delta) are made only for the columns that
//    ask. When the rows are rebuilt (new data), those components are given the new cells'
//    values instead of being made again, and the ones left over are disposed in one loop.
//    Live data refreshed every second then costs updates, not new components: `ctx.use`
//    keeps a cleanup for every component it ever made until the table goes.
//  - the switch to cards under a width is a class, changed only when the width crosses it;
//    each cell carries its heading in `data-label`, which CSS shows (no second copy of the text).

import type { ComponentContext, ComponentDefinition, ComponentHandle } from '../../../plugins/api'
import type { Value } from '../../../../shared/data/table'
import { tableView, type Heading, type TableState } from '../../../chat/blocks/tableView'
import { cardsMode, columnsKey, formatCell, heatShare, nextSort, normalizeColumns, rangeText, readSort, sameSort, toTableData, type SortSpec, type TableColumn, type TableData } from './tableModel'

/** Rows drawn at most when the table isn't paged; the rest are counted in a note. */
export const MAX_TABLE_ROWS = 2000

const BAR_TONES = new Set(['accent', 'ok', 'warn', 'danger', 'muted'])

const part = (piece: string) => `component.tk-table.${piece}`

export const table: ComponentDefinition = {
  name: 'table',
  version: '1.0.0',
  display: 'block',
  docs: 'A data table: columns that sort, pages, rows folded under a column\'s values with totals, number formats, in-cell bars, heat tints and change badges. Rows become stacked cards when the table is narrow.',
  props: {
    columns: { type: 'array', required: true, description: 'Keys, or { key, label?, type?: text|number|date|bool, align?, width?, format?: int|float:N|percent:N|compact|"$0,0.00", bar?: { max?, tone? }, heat?: { low?, high? }, delta?: true, help?, sortable? }.' },
    rows: { type: 'array', default: [], description: 'Objects by column key, or arrays in the columns\' order. Pass a new array to change them.' },
    sort: { type: 'object', description: '{ key, dir: "asc"|"desc" }: the sorted column. Pressing a heading fires `sort` and sorts, unless manualSort.' },
    manualSort: { type: 'boolean', default: false, description: 'Only fire `sort`; you sort the rows (and pass `sort` back for the arrow).' },
    pageSize: { type: 'number', default: 0, min: 0, max: MAX_TABLE_ROWS, description: `Rows per page; 0 shows them all (up to ${MAX_TABLE_ROWS}, with a note past that).` },
    filter: { type: 'string', default: '', description: 'Show only rows with a cell containing this text.' },
    groupBy: { type: 'string', description: 'A column key: rows are folded under its values, which open and close.' },
    totals: { type: 'array', description: 'Keys of number columns to total, under the table and on each group.' },
    selectable: { type: 'boolean', default: false, description: 'Rows can be picked (click, or arrows and Enter): fires `pick` with { row, index }.' },
    dense: { type: 'boolean', default: false, description: 'Tighter rows.' },
    maxHeight: { type: 'number', default: 0, min: 0, description: 'Scroll inside this many pixels, with the headings kept in view; 0: the panel scrolls.' },
    cardsBelow: { type: 'number', default: 420, min: 0, description: 'Narrower than this (px), each row is a card of "heading: value" lines; 0 never.' },
    empty: { type: 'string', default: 'Nothing to show.', description: 'Shown when there are no rows.' },
    label: { type: 'string', description: 'What the table is, read by screen readers.' },
  },
  events: ['sort', 'pick'],
  parts: {
    root: 'The table and its pager',
    header: 'A column heading (aria-sort on the sorted one)',
    row: 'A row (data-tk-state="selected" on the picked one); its cells are td',
    group: 'A group\'s heading row',
    total: 'The totals row',
    pager: 'Previous / next and the rows shown',
    note: 'Says when rows were left out',
    empty: 'The row shown when there are none',
  },
  tokens: {
    '--tk-table-header-bg': 'Background of the headings (they stay in view)',
    '--tk-table-border': 'Lines between rows',
    '--tk-table-row-hover': 'A pickable row under the pointer',
    '--tk-table-selected-bg': 'The picked row',
    '--tk-table-heat': 'Colour of heat cells (a chart colour)',
    '--tk-table-cell-pad': 'Padding of a cell',
  },
  example: {
    label: 'Services',
    columns: [
      { key: 'name', label: 'Service' },
      { key: 'region', label: 'Region' },
      { key: 'requests', label: 'Requests', type: 'number', format: 'compact', help: 'Last 24 hours' },
      { key: 'load', label: 'Load', type: 'number', bar: { max: 1, tone: 'accent' }, format: 'percent:0' },
      { key: 'errors', label: 'Errors', type: 'number', heat: true, format: 'float:2' },
      { key: 'change', label: 'Change', type: 'number', delta: { format: 'percent', good: 'up' } },
    ],
    rows: [
      { name: 'api', region: 'eu', requests: 182000, load: 0.72, errors: 0.4, change: 3.1 },
      { name: 'auth', region: 'eu', requests: 54000, load: 0.31, errors: 1.9, change: -2.4 },
      { name: 'search', region: 'us', requests: 920000, load: 0.88, errors: 0.1, change: 12 },
      { name: 'billing', region: 'us', requests: 12500, load: 0.12, errors: 3.2, change: 0 },
    ],
    sort: { key: 'requests', dir: 'desc' },
    selectable: true,
  },
  css: `
.tk-table { --tkc-pad: var(--tk-table-cell-pad, 5px 10px); --tkc-line: var(--tk-table-border, var(--tk-border)); display: flex; flex-direction: column; gap: 6px; min-width: 0; font-size: calc(12.5px * var(--tk-text-scale)); color: var(--tk-text); }
.tk-table[data-dense] { --tkc-pad: var(--tk-table-cell-pad, 2px 8px); }
.tk-table [hidden] { display: none; }
.tk-table-scroll { min-width: 0; }
.tk-table-scroll[data-scroll] { overflow: auto; overscroll-behavior: contain; }
.tk-table-grid { width: 100%; border-collapse: separate; border-spacing: 0; }
.tk-table-th, .tk-table-td { padding: var(--tkc-pad); border-bottom: 1px solid var(--tkc-line); text-align: left; vertical-align: middle; overflow-wrap: anywhere; }
.tk-table-th { position: sticky; top: 0; z-index: 1; width: var(--tkc-width, auto); background: var(--tk-table-header-bg, var(--tk-surface)); color: var(--tk-text-muted); font-weight: 600; font-size: calc(11.5px * var(--tk-text-scale)); white-space: nowrap; }
.tk-table [data-align='right'] { text-align: right; }
.tk-table [data-align='center'] { text-align: center; }
.tk-table-td[data-type='number'] { font-variant-numeric: tabular-nums; white-space: nowrap; overflow-wrap: normal; }
.tk-table-sort { display: inline-flex; align-items: center; gap: 3px; max-width: 100%; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: inherit; cursor: pointer; }
.tk-table-sort:hover { color: var(--tk-text); }
.tk-table-sort:focus-visible, .tk-table-page:focus-visible, .tk-table-toggle:focus-visible, .tk-table-row:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: -2px; }
.tk-table-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.tk-table-arrow { flex: none; width: 1ch; color: var(--tk-accent); }
.tk-table-th[aria-sort='ascending'] .tk-table-arrow::before { content: '\\2191'; }
.tk-table-th[aria-sort='descending'] .tk-table-arrow::before { content: '\\2193'; }
.tk-table-th[aria-sort] { color: var(--tk-text); }
.tk-table[data-selectable] .tk-table-row { cursor: pointer; }
.tk-table[data-selectable] .tk-table-row:hover { background: var(--tk-table-row-hover, color-mix(in srgb, var(--tk-text) 5%, transparent)); }
.tk-table-row[aria-selected='true'] { background: var(--tk-table-selected-bg, color-mix(in srgb, var(--tk-accent) 16%, transparent)); }
.tk-table-row[aria-selected='true']:hover { background: var(--tk-table-selected-bg, color-mix(in srgb, var(--tk-accent) 20%, transparent)); }
.tk-table-td[data-heat] { background: color-mix(in srgb, var(--tk-table-heat, var(--tk-chart-1)) var(--tkc-heat, 0%), transparent); }
.tk-table-td > [data-tk-component] { display: block; min-width: 0; }
.tk-table-group > .tk-table-td { background: var(--tk-surface-2); font-weight: 600; }
.tk-table-toggle { display: inline-flex; align-items: baseline; gap: 6px; max-width: 100%; padding: 0; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; text-align: left; }
.tk-table-toggle::before { content: '\\25B8'; color: var(--tk-text-muted); transition: transform calc(0.1s * var(--tk-motion)); }
.tk-table-toggle[aria-expanded='true']::before { transform: rotate(90deg); }
.tk-table-count { color: var(--tk-text-muted); font-weight: 400; }
.tk-table-total > .tk-table-td { border-top: 1px solid var(--tkc-line); border-bottom: 0; font-weight: 600; }
.tk-table-emptyrow > .tk-table-td { padding: 14px 10px; color: var(--tk-text-muted); text-align: center; }
.tk-table-pager { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
.tk-table-page { min-height: calc(var(--tk-control-height) - 6px); padding: 0 10px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: var(--tk-surface); color: var(--tk-text); font: inherit; cursor: pointer; }
.tk-table-page:hover:not(:disabled) { background: var(--tk-surface-2); }
.tk-table-note { color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
/* Cards: every row a box of "heading: value" lines; the headings stay as a row of sort buttons. */
.tk-table-cards .tk-table-grid, .tk-table-cards .tk-table-grid > *, .tk-table-cards .tk-table-grid tr, .tk-table-cards .tk-table-td, .tk-table-cards .tk-table-th { display: block; }
.tk-table-cards .tk-table-head > tr { display: flex; flex-wrap: wrap; gap: 4px 12px; padding: 0 2px 4px; border-bottom: 1px solid var(--tkc-line); }
.tk-table-cards .tk-table-th { position: static; width: auto; padding: 0; border: 0; background: none; }
.tk-table-cards .tk-table-row, .tk-table-cards .tk-table-group, .tk-table-cards .tk-table-total { margin-top: 6px; padding: 6px 10px; border: 1px solid var(--tkc-line); border-radius: var(--tk-radius); }
.tk-table-cards .tk-table-td { display: flex; gap: 10px; align-items: baseline; padding: 2px 0; border: 0; background-clip: padding-box; text-align: right; }
.tk-table-cards .tk-table-td::before { content: attr(data-label); flex: 0 1 auto; max-width: 50%; margin-right: auto; overflow: hidden; color: var(--tk-text-muted); text-align: left; text-overflow: ellipsis; white-space: nowrap; }
.tk-table-cards .tk-table-td > * { flex: 0 1 auto; min-width: 0; }
.tk-table-cards .tk-table-td:empty { display: none; }
.tk-table-cards .tk-table-group > .tk-table-td, .tk-table-cards .tk-table-emptyrow > .tk-table-td { background: none; text-align: left; }
.tk-table-cards .tk-table-group > .tk-table-td:first-child::before, .tk-table-cards .tk-table-emptyrow > .tk-table-td::before { content: none; }
.tk-table-cards .tk-table-group { background: var(--tk-surface-2); }
.tk-table-cards .tk-table-emptyrow > .tk-table-td { justify-content: center; }
`,
  create(props, ctx) {
    return new TableView(props, ctx).instance()
  },
}

/** One tk-table. A class only to keep its state and its few steps together. */
class TableView {
  private props: Record<string, unknown>
  private columns: TableColumn[] = []
  private columnsSig = ''
  private model!: TableData
  private sort: SortSpec | null
  private page = 0
  private open = new Map<string, boolean>()
  /** Rows' elements by their place in `rows`; built when first shown. */
  private rowEls = new Map<number, HTMLTableRowElement>()
  /** The components inside cells, by component id. */
  private handles: ComponentHandle[] = []
  /** Components from rows that were dropped, waiting to be given a new cell (or disposed). */
  private spare = new Map<string, ComponentHandle[]>()
  /** The row with the Tab stop, and the picked one, by their place in `rows`. */
  private active = -1
  private picked = -1
  private width = 0
  private cards = false

  readonly root: HTMLElement
  private readonly scroll: HTMLElement
  private readonly grid: HTMLTableElement
  private readonly headRow: HTMLTableRowElement
  private readonly body: HTMLTableSectionElement
  private readonly foot: HTMLTableSectionElement
  private readonly pager: HTMLElement
  private readonly range: HTMLElement
  private readonly prev: HTMLButtonElement
  private readonly next: HTMLButtonElement
  private readonly note: HTMLElement

  constructor(
    props: Record<string, unknown>,
    private ctx: ComponentContext,
  ) {
    const h = ctx.h
    this.props = props
    this.headRow = h('tr', { role: 'row' }) as HTMLTableRowElement
    this.body = h('tbody.tk-table-body', { role: 'rowgroup' }) as HTMLTableSectionElement
    this.foot = h('tfoot.tk-table-foot', { role: 'rowgroup' }) as HTMLTableSectionElement
    this.grid = h('table.tk-table-grid', {}, h('thead.tk-table-head', { role: 'rowgroup' }, this.headRow), this.body, this.foot) as HTMLTableElement
    this.scroll = h('div.tk-table-scroll', {}, this.grid)
    this.prev = h('button.tk-table-page', { type: 'button', 'data-step': '-1', text: 'Previous' }) as HTMLButtonElement
    this.next = h('button.tk-table-page', { type: 'button', 'data-step': '1', text: 'Next' }) as HTMLButtonElement
    this.range = h('span.tk-table-range', { 'aria-live': 'polite' })
    this.pager = h('div.tk-table-pager', { 'data-tk-part': part('pager'), hidden: true }, this.range, this.prev, this.next)
    this.note = h('div.tk-table-note', { 'data-tk-part': part('note'), hidden: true })
    this.root = h('div.tk-table', { 'data-tk-part': part('root') }, this.scroll, this.pager, this.note)
    this.sort = null

    this.load()
    this.sort = readSort(props.sort, this.columns)
    this.head()
    this.attrs()
    this.paint()

    const signal = ctx.signal
    this.root.addEventListener('click', (e) => this.onClick(e), { signal })
    this.root.addEventListener('keydown', (e) => this.onKey(e as KeyboardEvent), { signal })
    ctx.observeSize(this.root, (width) => {
      this.width = width
      this.applyCards()
    })
    ctx.onDispose(() => {
      this.dropRows()
      this.disposeSpare()
    })
  }

  instance() {
    return {
      el: this.root,
      update: (next: Record<string, unknown>, prev: Record<string, unknown>) => this.update(next, prev),
    }
  }

  // ---- data -------------------------------------------------------------------------

  /** Read the columns and rows again; the row elements built so far are dropped. */
  private load() {
    this.dropRows()
    this.columns = normalizeColumns(this.props.columns)
    this.columnsSig = columnsKey(this.columns)
    this.model = toTableData(this.columns, Array.isArray(this.props.rows) ? this.props.rows : [])
    this.picked = -1
    this.active = -1
  }

  /** Forget the rows' elements; their components wait in `spare` for the next paint. */
  private dropRows() {
    for (const handle of this.handles) {
      let list = this.spare.get(handle.id)
      if (!list) this.spare.set(handle.id, (list = []))
      list.push(handle)
    }
    this.handles = []
    this.rowEls.clear()
  }

  /** Dispose the components no new cell took: one loop, each removes its own element and listeners. */
  private disposeSpare() {
    for (const list of this.spare.values()) for (const handle of list) handle.dispose()
    this.spare.clear()
  }

  /** A component for a cell: a spare one given these props, else a new one. */
  private cellComponent(id: string, props: Record<string, unknown>): ComponentHandle {
    const reused = this.spare.get(id)?.pop()
    let handle: ComponentHandle
    if (reused) {
      // `props` names every prop the table sets (undefined for a default), so nothing from the cell it was in stays.
      reused.update(props)
      handle = reused
    } else handle = this.ctx.use(id, props)
    this.handles.push(handle)
    return handle
  }

  private indexOf(key: unknown): number {
    if (typeof key !== 'string') return -1
    return this.columns.findIndex((c) => c.key === key)
  }

  private state(): TableState {
    const sort = this.sort && this.props.manualSort !== true ? { column: this.indexOf(this.sort.key), descending: this.sort.dir === 'desc' } : null
    return { filter: String(this.props.filter ?? ''), sort: sort && sort.column >= 0 ? sort : null, page: this.page, group: this.indexOf(this.props.groupBy), open: this.open }
  }

  private totals(): number[] {
    if (!Array.isArray(this.props.totals)) return []
    return this.props.totals.map((key) => this.indexOf(key)).filter((i) => i >= 0 && this.columns[i]!.type === 'number')
  }

  // ---- drawing ----------------------------------------------------------------------

  private head() {
    const h = this.ctx.h
    const cells = this.columns.map((c) => {
      const th = h('th.tk-table-th', { role: 'columnheader', scope: 'col', title: c.help, 'data-key': c.key, 'data-tk-part': part('header'), 'data-align': c.align === 'left' ? null : c.align })
      if (c.width) th.style.setProperty('--tkc-width', c.width)
      const label = h('span.tk-table-label', { text: c.label })
      if (c.sortable) th.append(h('button.tk-table-sort', { type: 'button', 'data-key': c.key }, label, h('span.tk-table-arrow', { 'aria-hidden': 'true' })))
      else th.append(label)
      return th
    })
    this.headRow.replaceChildren(...cells)
    this.paintSort()
  }

  private paintSort() {
    for (const th of this.headRow.children) {
      const key = (th as HTMLElement).dataset.key
      if (this.sort && key === this.sort.key) th.setAttribute('aria-sort', this.sort.dir === 'asc' ? 'ascending' : 'descending')
      else th.removeAttribute('aria-sort')
    }
  }

  private attrs() {
    const p = this.props
    const selectable = p.selectable === true
    this.grid.setAttribute('role', selectable ? 'grid' : 'table')
    if (p.label) this.grid.setAttribute('aria-label', String(p.label))
    else this.grid.removeAttribute('aria-label')
    this.root.toggleAttribute('data-dense', p.dense === true)
    this.root.toggleAttribute('data-selectable', selectable)
    const max = Number(p.maxHeight) || 0
    this.scroll.toggleAttribute('data-scroll', max > 0)
    this.scroll.style.maxHeight = max > 0 ? `${max}px` : ''
    this.applyCards()
  }

  private applyCards() {
    const on = cardsMode(this.width, Number(this.props.cardsBelow) || 0)
    if (on === this.cards) return
    this.cards = on
    this.root.classList.toggle('tk-table-cards', on)
  }

  /** Build a row's element: text cells, and components only where a column asks. */
  private buildRow(row: Value[], index: number): HTMLTableRowElement {
    const selectable = this.props.selectable === true
    const tr = document.createElement('tr')
    tr.className = 'tk-table-row'
    tr.setAttribute('role', 'row')
    tr.setAttribute('data-tk-part', part('row'))
    tr.dataset.index = String(index)
    if (selectable) tr.tabIndex = -1
    for (let i = 0; i < this.columns.length; i++) {
      const c = this.columns[i]!
      const value = row[i] ?? null
      const td = document.createElement('td')
      td.className = 'tk-table-td'
      td.setAttribute('role', selectable ? 'gridcell' : 'cell')
      td.setAttribute('data-label', c.label)
      if (c.align !== 'left') td.dataset.align = c.align
      if (c.type === 'number') td.dataset.type = 'number'
      const text = formatCell(value, c.format)
      const number = typeof value === 'number' && Number.isFinite(value)
      if (c.bar && number) {
        const range = this.model.ranges[i]!
        const tone = c.bar.tone && BAR_TONES.has(c.bar.tone) ? c.bar.tone : undefined
        td.append(this.cellComponent('tk-inline-bar', { value, min: 0, max: c.bar.max ?? (range.abs || 1), label: text, tone }).el)
      } else if (c.delta && number) {
        td.append(this.cellComponent('tk-delta', { value, format: c.delta.format, good: c.delta.good, precision: c.delta.precision }).el)
      } else td.textContent = text
      if (c.heat && number) {
        const range = this.model.ranges[i]!
        const share = heatShare(value, c.heat.low ?? range.min, c.heat.high ?? range.max)
        td.setAttribute('data-heat', '')
        // A faint wash at the low end, at most about half the chart colour at the high end.
        td.style.setProperty('--tkc-heat', `${Math.round(6 + share * 44)}%`)
      }
      tr.append(td)
    }
    return tr
  }

  private rowEl(row: Value[]): HTMLTableRowElement {
    const index = this.model.index.get(row) ?? -1
    let tr = this.rowEls.get(index)
    if (!tr) {
      tr = this.buildRow(row, index)
      this.rowEls.set(index, tr)
    }
    return tr
  }

  private groupRow(heading: Heading, totals: number[]): HTMLTableRowElement {
    const h = this.ctx.h
    const role = this.props.selectable === true ? 'gridcell' : 'cell'
    const cells = this.columns.map((c, i) => {
      const td = h('td.tk-table-td', { role, 'data-label': c.label, 'data-align': c.align === 'left' ? null : c.align })
      if (i === 0) {
        const label = heading.continued ? `${heading.key} (continued)` : heading.key
        td.append(h('button.tk-table-toggle', { type: 'button', 'data-group': heading.key, 'aria-expanded': String(heading.open) }, label, h('span.tk-table-count', { text: String(heading.count) })))
      } else if (totals.includes(i)) td.textContent = formatCell(heading.totals[i] ?? null, c.format)
      return td
    })
    return h('tr.tk-table-group', { role: 'row', 'data-tk-part': part('group') }, cells) as HTMLTableRowElement
  }

  /** Show the rows of the page in order: moving rows that exist, building only new ones. */
  private paint() {
    const totals = this.totals()
    const pageSize = Number(this.props.pageSize) || 0
    // Not paged: one "page" as big as the cap, so the model says when rows were left out.
    const size = pageSize > 0 ? pageSize : MAX_TABLE_ROWS
    const view = tableView(this.model.data, this.state(), totals, size)
    this.page = view.page
    const fragment = document.createDocumentFragment()
    const shown: HTMLTableRowElement[] = []
    for (const line of view.lines) {
      if (line.heading) fragment.append(this.groupRow(line.heading, totals))
      else {
        const tr = this.rowEl(line.row)
        shown.push(tr)
        fragment.append(tr)
      }
    }
    if (!view.matching) fragment.append(this.emptyRow())
    this.body.replaceChildren(fragment)
    this.disposeSpare()
    this.paintFoot(view.totals, totals)
    // Grouped, a page holds headings as well as rows, so it is counted in pages.
    const where = view.groups ? `Page ${view.page + 1} of ${view.pages}` : rangeText(view.first, view.rows.length, view.matching)
    this.paintPager(pageSize > 0 && view.pages > 1, where, view.page, view.pages)
    const capped = pageSize === 0 && view.pages > 1
    this.note.hidden = !capped
    if (capped) this.note.textContent = `Showing the first ${MAX_TABLE_ROWS.toLocaleString('en-US')} of ${view.matching.toLocaleString('en-US')} rows.`
    if (this.props.selectable === true) this.paintStops(shown)
  }

  private emptyRow() {
    const h = this.ctx.h
    const td = h('td.tk-table-td', { role: this.props.selectable === true ? 'gridcell' : 'cell', colspan: String(Math.max(1, this.columns.length)), text: String(this.props.empty ?? '') })
    return h('tr.tk-table-emptyrow', { role: 'row', 'data-tk-part': part('empty') }, td)
  }

  private paintFoot(sums: (number | null)[] | null, totals: number[]) {
    if (!sums || !totals.length) {
      this.foot.replaceChildren()
      return
    }
    const h = this.ctx.h
    const role = this.props.selectable === true ? 'gridcell' : 'cell'
    const cells = this.columns.map((c, i) => {
      let text = ''
      if (totals.includes(i)) text = formatCell(sums[i] ?? null, c.format)
      else if (i === 0) text = 'Total'
      return h('td.tk-table-td', { role, text, 'data-label': c.label, 'data-align': c.align === 'left' ? null : c.align, 'data-type': c.type === 'number' ? 'number' : null })
    })
    this.foot.replaceChildren(h('tr.tk-table-total', { role: 'row', 'data-tk-part': part('total') }, cells))
  }

  private paintPager(on: boolean, where: string, page: number, pages: number) {
    this.pager.hidden = !on
    if (!on) return
    this.range.textContent = where
    this.prev.disabled = page <= 0
    this.next.disabled = page >= pages - 1
  }

  /** One Tab stop among the rows shown: the active row, else the first. Also the picked mark. */
  private paintStops(shown: HTMLTableRowElement[]) {
    const has = shown.some((tr) => Number(tr.dataset.index) === this.active)
    for (const [n, tr] of shown.entries()) {
      const index = Number(tr.dataset.index)
      tr.tabIndex = (has ? index === this.active : n === 0) ? 0 : -1
      const on = index === this.picked
      if (on) {
        tr.setAttribute('aria-selected', 'true')
        tr.setAttribute('data-tk-state', 'selected')
      } else if (tr.hasAttribute('aria-selected')) {
        tr.removeAttribute('aria-selected')
        tr.removeAttribute('data-tk-state')
      }
    }
  }

  // ---- input ------------------------------------------------------------------------

  private onClick(e: Event) {
    const target = e.target as Element
    const sortButton = target.closest<HTMLElement>('.tk-table-sort')
    if (sortButton && this.root.contains(sortButton)) return this.sortBy(sortButton.dataset.key!)
    const step = target.closest<HTMLButtonElement>('.tk-table-page')
    if (step && this.root.contains(step)) {
      if (step.disabled) return
      this.page += Number(step.dataset.step)
      return this.paint()
    }
    const toggle = target.closest<HTMLElement>('.tk-table-toggle')
    if (toggle && this.root.contains(toggle)) {
      this.open.set(toggle.dataset.group!, toggle.getAttribute('aria-expanded') !== 'true')
      this.paint()
      // The heading row was built again: keep the focus on its button.
      for (const button of this.body.querySelectorAll<HTMLElement>('.tk-table-toggle')) if (button.dataset.group === toggle.dataset.group) button.focus()
      return
    }
    if (this.props.selectable !== true) return
    const tr = target.closest<HTMLTableRowElement>('tr.tk-table-row')
    if (tr && this.body.contains(tr)) this.pick(tr)
  }

  private onKey(e: KeyboardEvent) {
    if (this.props.selectable !== true) return
    const tr = (e.target as Element).closest?.<HTMLTableRowElement>('tr.tk-table-row')
    if (!tr || !this.body.contains(tr) || e.target !== tr) return
    const rows = [...this.body.querySelectorAll<HTMLTableRowElement>(':scope > tr.tk-table-row')]
    const at = rows.indexOf(tr)
    let to: HTMLTableRowElement | undefined
    if (e.key === 'ArrowDown') to = rows[at + 1]
    else if (e.key === 'ArrowUp') to = rows[at - 1]
    else if (e.key === 'Home') to = rows[0]
    else if (e.key === 'End') to = rows[rows.length - 1]
    else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      this.pick(tr)
      return
    } else return
    e.preventDefault()
    if (to) this.focusRow(to)
  }

  private focusRow(tr: HTMLTableRowElement) {
    for (const other of this.body.querySelectorAll<HTMLElement>(':scope > tr.tk-table-row[tabindex="0"]')) other.tabIndex = -1
    tr.tabIndex = 0
    this.active = Number(tr.dataset.index)
    tr.focus()
  }

  private pick(tr: HTMLTableRowElement) {
    const index = Number(tr.dataset.index)
    if (index < 0) return
    this.picked = index
    this.active = index
    const shown = [...this.body.querySelectorAll<HTMLTableRowElement>(':scope > tr.tk-table-row')]
    this.paintStops(shown)
    const rows = Array.isArray(this.props.rows) ? this.props.rows : []
    this.ctx.emit('pick', { row: rows[index], index })
  }

  private sortBy(key: string) {
    const sort = nextSort(this.sort, key)
    this.ctx.emit('sort', sort)
    if (this.props.manualSort === true) return
    this.sort = sort
    this.page = 0
    this.paintSort()
    this.paint()
  }

  // ---- props ------------------------------------------------------------------------

  private update(next: Record<string, unknown>, prev: Record<string, unknown>) {
    this.props = next
    const changed = (key: string) => !Object.is(next[key], prev[key])
    let draw = false
    const columnsChanged = changed('columns') && columnsKey(normalizeColumns(next.columns)) !== this.columnsSig
    if (columnsChanged || changed('rows') || changed('selectable')) {
      this.load()
      this.head()
      draw = true
    }
    // The prop applies when its value changes: an equal new object (a consumer drawing again)
    // keeps the sort the user picked with a heading since.
    const sortChanged = !sameSort(readSort(next.sort, this.columns), readSort(prev.sort, this.columns))
    if (sortChanged || columnsChanged) {
      const sort = readSort(next.sort, this.columns)
      if (!sameSort(sort, this.sort)) {
        this.sort = sort
        this.page = 0
        draw = true
      }
      this.paintSort()
    }
    if (changed('groupBy')) this.open.clear()
    for (const key of ['pageSize', 'filter', 'groupBy', 'totals', 'empty', 'manualSort']) if (changed(key)) draw = true
    if (changed('filter') || changed('pageSize')) this.page = 0
    this.attrs()
    if (draw) this.paint()
  }
}
