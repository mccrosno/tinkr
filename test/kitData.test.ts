import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { ComponentDefinition } from '../src/plugins/api'
import { DATA_COMPONENTS } from '../src/kit/components/data'
import { codeBlock, codeLines, CODE_MAX_LINES } from '../src/kit/components/data/codeBlock'
import { diff, diffFiles, SIDE_BY_SIDE_MIN } from '../src/kit/components/data/diff'
import { capFiles, DIFF_MAX_LINES, foldUnchanged, lineChanges, pairRows, unifiedDiff } from '../src/kit/components/data/diffModel'
import { capText, codeLanguages, disarmLinks, markdown } from '../src/kit/components/data/markdown'
import { MAX_TABLE_ROWS, table } from '../src/kit/components/data/table'
import { cardsMode, formatCell, heatShare, nextSort, normalizeColumns, rangeText, readSort, toTableData } from '../src/kit/components/data/tableModel'
import { tableView } from '../src/chat/blocks/tableView'
import { parseDiff } from '../src/chat/blocks/diff'
import { highlighterReady } from '../src/chat/highlight'
import { FakeResizeObserver, installDom, settle } from './dom'
import { TRAP, checkContract, newKit } from './kitHarness'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())
afterEach(() => {
  document.body.replaceChildren()
  expect((globalThis as { __trap?: number }).__trap).toBeUndefined()
})

// Stand-ins for tk-inline-bar and tk-delta (display.ts), with the props tk-table gives them,
// counting the instances alive so the tests can see they are recycled and disposed.
const live = new Set<object>()
const standIn = (name: string): ComponentDefinition => ({
  name,
  version: '1.0.0',
  props: { value: { type: 'number' }, min: { type: 'number' }, max: { type: 'number' }, label: { type: 'string' }, tone: { type: 'string' }, format: { type: 'string' }, good: { type: 'string' }, precision: { type: 'number' } },
  create(props, ctx) {
    const me = {}
    live.add(me)
    ctx.onDispose(() => live.delete(me))
    const el = ctx.h(`span.stand-${name}`, { text: String(props.value) })
    return { el, update: (next) => void (el.textContent = String(next.value)) }
  },
})

function kitWith(...defs: ComponentDefinition[]) {
  const made = newKit()
  for (const def of defs) made.kit.register('tk', true, def)
  return made
}

const rootOf = (el: HTMLElement) => el.firstElementChild as HTMLElement
const rowTexts = (el: HTMLElement, column = 0) => [...el.querySelectorAll('tbody tr.tk-table-row')].map((tr) => (tr as HTMLTableRowElement).cells[column]!.textContent)
const key = (el: Element, k: string) => el.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true }))

describe('the data group', () => {
  test('lists its four components', () => {
    expect(DATA_COMPONENTS.map((d) => d.name)).toEqual(['table', 'markdown', 'code-block', 'diff'])
  })
  for (const def of DATA_COMPONENTS) {
    test(`tk-${def.name} meets the component contract`, () => {
      checkContract(def)
    })
  }
})

describe('tk-table model', () => {
  test('formatCell: number formats, reply formats and plain values', () => {
    expect(formatCell(1234.56, 'int')).toBe('1,235')
    expect(formatCell(3.14159, 'float:2')).toBe('3.14')
    expect(formatCell(2, 'float:0')).toBe('2')
    expect(formatCell(0.256, 'percent:1')).toBe('25.6%')
    expect(formatCell(0.5, 'percent')).toBe('50%')
    expect(formatCell(1_234_000, 'compact')).toBe('1.2M')
    expect(formatCell(1234.5, '$0,0.00')).toBe('$1,234.50')
    expect(formatCell(12345.678)).toBe('12,345.68')
    expect(formatCell(2026)).toBe('2026')
    expect(formatCell(null, 'int')).toBe('')
    expect(formatCell(undefined)).toBe('')
    expect(formatCell('text', 'int')).toBe('text')
    expect(formatCell(true)).toBe('yes')
    expect(formatCell(new Date(Date.UTC(2026, 2, 5)))).toBe('2026-03-05')
    expect(formatCell(Number.NaN, 'int')).toBe('–')
  })
  test('columns: strings or objects; bad entries and repeated keys are dropped', () => {
    const cols = normalizeColumns(['a', { key: 'b', label: 'B', type: 'number', width: 80, bar: true, heat: { low: 0, high: 10 }, delta: { good: 'down', format: 'nope' }, help: 'h' }, { key: 'a' }, { nope: 1 }, null, { key: 'c', width: 'calc(1px)', align: 'center', sortable: false }])
    expect(cols.map((c) => c.key)).toEqual(['a', 'b', 'c'])
    expect(cols[1]).toMatchObject({ label: 'B', type: 'number', typed: true, width: '80px', bar: {}, heat: { low: 0, high: 10 }, delta: { good: 'down' }, help: 'h' })
    expect(cols[2]).toMatchObject({ width: undefined, align: 'center', sortable: false })
    expect(normalizeColumns('nope')).toEqual([])
  })
  test('rows as objects or arrays; untyped columns get a type from their values', () => {
    const cols = normalizeColumns(['name', 'n', { key: 'when', type: 'date' }])
    const t = toTableData(cols, [{ name: 'a', n: 3, when: '2026-01-02' }, ['b', 10, null], { name: 'c', n: null, when: 'nonsense' }])
    expect(cols[1]).toMatchObject({ type: 'number', align: 'right' })
    expect(t.data.rows[0]![2]).toBeInstanceOf(Date)
    // A value that isn't a date is still shown, as given.
    expect(t.data.rows[2]![2]).toBe('nonsense')
    expect(t.data.rows[1]![2]).toBeNull()
    expect(t.ranges[1]).toEqual({ min: 3, max: 10, abs: 10 })
    expect(t.index.get(t.data.rows[1]!)).toBe(1)
  })
  test('sorting and paging come from the reply table model', () => {
    const cols = normalizeColumns([{ key: 'n', type: 'number' }])
    const t = toTableData(cols, [{ n: 2 }, { n: null }, { n: 9 }, { n: 1 }, { n: 5 }])
    const down = tableView(t.data, { filter: '', sort: { column: 0, descending: true }, page: 0 }, [], 2)
    expect(down.rows.map((r) => r[0])).toEqual([9, 5])
    expect([down.pages, down.matching]).toEqual([3, 5])
    // Missing values stay last in both directions.
    const last = tableView(t.data, { filter: '', sort: { column: 0, descending: false }, page: 9 }, [], 2)
    expect([last.page, last.rows.map((r) => r[0])]).toEqual([2, [null]])
  })
  test('sort steps, sort props, heat and the cards width', () => {
    const cols = normalizeColumns(['a', 'b'])
    expect(nextSort(null, 'a')).toEqual({ key: 'a', dir: 'asc' })
    expect(nextSort({ key: 'a', dir: 'asc' }, 'a')).toEqual({ key: 'a', dir: 'desc' })
    expect(nextSort({ key: 'a', dir: 'desc' }, 'b')).toEqual({ key: 'b', dir: 'asc' })
    expect(readSort({ key: 'b', dir: 'desc' }, cols)).toEqual({ key: 'b', dir: 'desc' })
    expect(readSort({ key: 'zzz' }, cols)).toBeNull()
    expect(heatShare(5, 0, 10)).toBe(0.5)
    expect(heatShare(50, 0, 10)).toBe(1)
    expect(heatShare(5, 3, 3)).toBe(0)
    expect([cardsMode(300, 420), cardsMode(500, 420), cardsMode(0, 420), cardsMode(300, 0)]).toEqual([true, false, false, false])
    expect(rangeText(26, 25, 60)).toBe('26–50 of 60')
    expect(rangeText(0, 0, 0)).toBe('0 rows')
  })
})

describe('tk-table', () => {
  const columns = [{ key: 'name', label: 'Name' }, { key: 'n', label: 'N', type: 'number' }]
  const rows = [{ name: 'b', n: 2 }, { name: 'a', n: 3 }, { name: 'c', n: 1 }]

  test('draws headings and rows, with roles and the heading as each cell\'s label', () => {
    const { kit } = kitWith(table)
    const h = kit.create('tk-table', { columns, rows, label: 'Things' }, 'me')
    const grid = h.el.querySelector('table')!
    expect(grid.getAttribute('role')).toBe('table')
    expect(grid.getAttribute('aria-label')).toBe('Things')
    expect([...h.el.querySelectorAll('th')].map((th) => th.textContent)).toEqual(['Name', 'N'])
    expect(rowTexts(h.el)).toEqual(['b', 'a', 'c'])
    const cell = h.el.querySelector('tbody td')!
    expect([cell.getAttribute('role'), cell.getAttribute('data-label')]).toEqual(['cell', 'Name'])
    expect(h.el.querySelector('tbody td[data-type="number"]')!.getAttribute('data-align')).toBe('right')
    h.dispose()
  })

  test('a heading sorts, fires sort, and turns round when pressed again', () => {
    const { kit } = kitWith(table)
    const seen: unknown[] = []
    const h = kit.create('tk-table', { columns, rows, onSort: (s: unknown) => seen.push(s) }, 'me')
    const button = h.el.querySelector<HTMLButtonElement>('th[data-key="n"] button')!
    button.click()
    expect(rowTexts(h.el)).toEqual(['c', 'b', 'a'])
    expect(h.el.querySelector('th[data-key="n"]')!.getAttribute('aria-sort')).toBe('ascending')
    button.click()
    expect(rowTexts(h.el)).toEqual(['a', 'b', 'c'])
    expect(seen).toEqual([{ key: 'n', dir: 'asc' }, { key: 'n', dir: 'desc' }])
    h.dispose()
  })

  test('manualSort only fires sort; the sort prop moves the arrow', () => {
    const { kit } = kitWith(table)
    const seen: unknown[] = []
    const h = kit.create('tk-table', { columns, rows, manualSort: true, onSort: (s: unknown) => seen.push(s) }, 'me')
    h.el.querySelector<HTMLButtonElement>('th[data-key="n"] button')!.click()
    expect(rowTexts(h.el)).toEqual(['b', 'a', 'c'])
    expect(seen).toEqual([{ key: 'n', dir: 'asc' }])
    h.update({ sort: { key: 'n', dir: 'asc' } })
    expect(h.el.querySelector('th[data-key="n"]')!.getAttribute('aria-sort')).toBe('ascending')
    expect(rowTexts(h.el)).toEqual(['b', 'a', 'c'])
    h.dispose()
  })

  test('the sort prop applies when its value changes, not when an equal object is passed again', () => {
    const { kit } = kitWith(table)
    const h = kit.create('tk-table', { columns, rows, sort: { key: 'n', dir: 'asc' } }, 'me')
    expect(rowTexts(h.el)).toEqual(['c', 'b', 'a'])
    h.el.querySelector<HTMLButtonElement>('th[data-key="name"] button')!.click()
    expect(rowTexts(h.el)).toEqual(['a', 'b', 'c'])
    h.update({ sort: { key: 'n', dir: 'asc' } })
    expect(rowTexts(h.el)).toEqual(['a', 'b', 'c'])
    h.update({ sort: { key: 'n', dir: 'desc' } })
    expect(h.el.querySelector('th[data-key="n"]')!.getAttribute('aria-sort')).toBe('descending')
    expect(h.el.querySelector('th[data-key="name"]')!.hasAttribute('aria-sort')).toBe(false)
    h.dispose()
  })

  test('a new sort with the same rows moves the row elements instead of building them again', () => {
    const { kit } = kitWith(table)
    const h = kit.create('tk-table', { columns, rows }, 'me')
    const before = new Set(h.el.querySelectorAll('tbody tr'))
    h.update({ sort: { key: 'name', dir: 'desc' } })
    const after = [...h.el.querySelectorAll('tbody tr')]
    expect(after.every((tr) => before.has(tr))).toBe(true)
    expect(rowTexts(h.el)).toEqual(['c', 'b', 'a'])
    // New rows (a new array) are built again.
    h.update({ rows: [...rows] })
    expect([...h.el.querySelectorAll('tbody tr')].some((tr) => before.has(tr))).toBe(false)
    // New but equal columns change nothing.
    const kept = h.el.querySelector('tbody tr')
    h.update({ columns: columns.map((c) => ({ ...c })) })
    expect(h.el.querySelector('tbody tr')).toBe(kept)
    h.dispose()
  })

  test('pages: a pager with the rows shown; previous and next', () => {
    const { kit } = kitWith(table)
    const many = Array.from({ length: 7 }, (_, i) => ({ name: `r${i}`, n: i }))
    const h = kit.create('tk-table', { columns, rows: many, pageSize: 3 }, 'me')
    const pager = h.el.querySelector<HTMLElement>('.tk-table-pager')!
    const [prev, next] = [...pager.querySelectorAll('button')] as HTMLButtonElement[]
    expect([pager.hidden, pager.querySelector('.tk-table-range')!.textContent, prev!.disabled]).toEqual([false, '1–3 of 7', true])
    next!.click()
    next!.click()
    expect(rowTexts(h.el)).toEqual(['r6'])
    expect([pager.querySelector('.tk-table-range')!.textContent, next!.disabled]).toEqual(['7–7 of 7', true])
    prev!.click()
    expect(rowTexts(h.el)).toEqual(['r3', 'r4', 'r5'])
    h.update({ pageSize: 0 })
    expect(pager.hidden).toBe(true)
    expect(rowTexts(h.el).length).toBe(7)
    h.dispose()
  })

  test(`unpaged, at most ${MAX_TABLE_ROWS} rows are drawn, with a note`, () => {
    const { kit } = kitWith(table)
    const many = Array.from({ length: 2500 }, (_, i) => [`r${i}`, i])
    const h = kit.create('tk-table', { columns, rows: many }, 'me')
    expect(h.el.querySelectorAll('tbody tr.tk-table-row').length).toBe(MAX_TABLE_ROWS)
    const note = h.el.querySelector<HTMLElement>('.tk-table-note')!
    expect([note.hidden, note.textContent]).toEqual([false, 'Showing the first 2,000 of 2,500 rows.'])
    h.update({ pageSize: 100 })
    expect(h.el.querySelectorAll('tbody tr.tk-table-row').length).toBe(100)
    expect(note.hidden).toBe(true)
    h.dispose()
  })

  test('filter, groups that open and close, and totals', () => {
    const { kit } = kitWith(table)
    const data = [{ name: 'a', region: 'eu', n: 1 }, { name: 'b', region: 'us', n: 2 }, { name: 'c', region: 'eu', n: 4 }]
    const cols = [{ key: 'name' }, { key: 'region' }, { key: 'n', type: 'number' }]
    const h = kit.create('tk-table', { columns: cols, rows: data, groupBy: 'region', totals: ['n', 'name'] }, 'me')
    const groups = [...h.el.querySelectorAll('tr.tk-table-group')]
    expect(groups.map((g) => g.querySelector('button')!.textContent)).toEqual(['eu2', 'us1'])
    expect(groups[0]!.querySelectorAll('td')[2]!.textContent).toBe('5')
    expect(h.el.querySelector('tfoot')!.textContent).toBe('Total7')
    groups[0]!.querySelector('button')!.click()
    expect(rowTexts(h.el)).toEqual(['b'])
    expect(h.el.querySelector('tr.tk-table-group button')!.getAttribute('aria-expanded')).toBe('false')
    h.update({ groupBy: undefined, filter: 'c' })
    expect(rowTexts(h.el)).toEqual(['c'])
    expect(h.el.querySelector('tfoot')!.textContent).toBe('Total4')
    h.update({ filter: 'zzz', empty: 'None here' })
    expect(h.el.querySelector('.tk-table-emptyrow')!.textContent).toBe('None here')
    h.dispose()
  })

  test('selectable: a grid with one Tab stop; arrows move, Enter and clicks pick', () => {
    const { kit } = kitWith(table)
    const picks: unknown[] = []
    const h = kit.create('tk-table', { columns, rows, selectable: true, onPick: (p: unknown) => picks.push(p) }, 'me')
    document.body.append(h.el)
    expect(h.el.querySelector('table')!.getAttribute('role')).toBe('grid')
    const trs = [...h.el.querySelectorAll<HTMLTableRowElement>('tbody tr')]
    expect(trs.map((tr) => tr.tabIndex)).toEqual([0, -1, -1])
    trs[0]!.focus()
    key(trs[0]!, 'ArrowDown')
    expect(document.activeElement).toBe(trs[1]!)
    expect(trs.map((tr) => tr.tabIndex)).toEqual([-1, 0, -1])
    key(trs[1]!, 'End')
    key(trs[2]!, 'Enter')
    expect(picks).toEqual([{ row: rows[2], index: 2 }])
    expect(trs[2]!.getAttribute('aria-selected')).toBe('true')
    trs[0]!.querySelector('td')!.click()
    expect(picks.at(-1)).toEqual({ row: rows[0], index: 0 })
    expect(trs[2]!.hasAttribute('aria-selected')).toBe(false)
    h.dispose()
  })

  test('rows become cards only when the width crosses cardsBelow', () => {
    const { kit } = kitWith(table)
    const h = kit.create('tk-table', { columns, rows }, 'me')
    const root = rootOf(h.el)
    const changes: boolean[] = []
    const watch = new window.MutationObserver(() => changes.push(root.classList.contains('tk-table-cards')))
    watch.observe(root as unknown as Parameters<typeof watch.observe>[0], { attributes: true, attributeFilter: ['class'] })
    FakeResizeObserver.resize(root, 300, 200)
    expect(root.classList.contains('tk-table-cards')).toBe(true)
    FakeResizeObserver.resize(root, 350, 200)
    FakeResizeObserver.resize(root, 600, 200)
    expect(root.classList.contains('tk-table-cards')).toBe(false)
    h.update({ cardsBelow: 700 })
    expect(root.classList.contains('tk-table-cards')).toBe(true)
    h.update({ cardsBelow: 0 })
    expect(root.classList.contains('tk-table-cards')).toBe(false)
    watch.disconnect()
    // Cells already carry their heading; cards add no copies of the text.
    expect(h.el.querySelectorAll('[data-label="Name"]').length).toBe(3)
    h.dispose()
  })

  test('bars and deltas only in the columns that ask; recycled for new rows and disposed', () => {
    const { kit } = kitWith(table, standIn('inline-bar'), standIn('delta'))
    live.clear()
    const cols = [{ key: 'name' }, { key: 'load', type: 'number', bar: { tone: 'ok' }, format: 'percent:0' }, { key: 'change', type: 'number', delta: true }, { key: 'heat', type: 'number', heat: true }]
    const data = [{ name: 'a', load: 0.5, change: 2, heat: 1 }, { name: 'b', load: 1, change: -1, heat: 3 }, { name: 'c', load: null, change: 'x', heat: 2 }]
    const h = kit.create('tk-table', { columns: cols, rows: data }, 'me')
    // Two bars and two deltas: the third row's values aren't numbers.
    expect([h.el.querySelectorAll('.stand-inline-bar').length, h.el.querySelectorAll('.stand-delta').length, live.size]).toEqual([2, 2, 4])
    expect(h.el.querySelector<HTMLTableRowElement>('tbody tr')!.cells[0]!.querySelector('[data-tk-component]')).toBeNull()
    const heat = [...h.el.querySelectorAll<HTMLElement>('td[data-heat]')].map((td) => td.style.getPropertyValue('--tkc-heat'))
    expect(heat).toEqual(['6%', '50%', '28%'])
    const bars = new Set(h.el.querySelectorAll('.stand-inline-bar'))
    // New rows: the components are given the new values, not made again.
    h.update({ rows: [{ name: 'z', load: 0.2, change: 5, heat: 0 }] })
    expect(live.size).toBe(2)
    expect(bars.has(h.el.querySelector('.stand-inline-bar')!)).toBe(true)
    expect(h.el.querySelector('.stand-delta')!.textContent).toBe('5')
    h.update({ rows: [] })
    expect(live.size).toBe(0)
    h.update({ rows: data })
    expect(live.size).toBe(4)
    h.dispose()
    expect(live.size).toBe(0)
    expect(kit.bindings.size).toBe(0)
  })

  test('headings, help, cells and the empty text are text, never markup', () => {
    const { kit } = kitWith(table)
    const h = kit.create('tk-table', { columns: [{ key: TRAP, label: TRAP, help: TRAP }, { key: 'x', label: 'x' }], rows: [{ [TRAP]: TRAP, x: TRAP }], empty: TRAP, label: TRAP }, 'me')
    expect(h.el.querySelector('img, script')).toBeNull()
    expect(h.el.querySelector('th')!.getAttribute('title')).toBe(TRAP)
    expect(h.el.querySelector('tbody td')!.textContent).toBe(TRAP)
    h.update({ rows: [] })
    expect(h.el.querySelector('.tk-table-emptyrow')!.textContent).toBe(TRAP)
    expect(h.el.querySelector('img, script')).toBeNull()
    h.dispose()
  })
})

describe('tk-markdown', () => {
  test('helpers: the cut, links that cannot navigate, code languages', () => {
    expect(capText('abcdef', 4)).toEqual({ shown: 'abcd', cut: true })
    expect(capText('abc', 4)).toEqual({ shown: 'abc', cut: false })
    expect(capText('abcdef', 100, 3)).toEqual({ shown: 'abc', cut: true })
    const box = document.createElement('div')
    box.append(Object.assign(document.createElement('a'), { href: 'https://x.test/' }), Object.assign(document.createElement('pre'), {}))
    box.querySelector('pre')!.append(Object.assign(document.createElement('code'), { className: 'language-TS' }))
    disarmLinks(box)
    const a = box.querySelector('a')!
    expect([a.hasAttribute('href'), a.getAttribute('data-href'), a.getAttribute('role'), a.getAttribute('title')]).toEqual([false, 'https://x.test/', 'link', 'https://x.test/'])
    expect(codeLanguages(box)).toEqual(['ts'])
  })

  test('draws Markdown; links fire link instead of navigating', () => {
    const { kit } = kitWith(markdown)
    const links: unknown[] = []
    const h = kit.create('tk-markdown', { text: '# Hi\n\nSee [docs](https://example.com/d) and <https://example.com/e>.', onLink: (l: unknown) => links.push(l) }, 'me')
    expect(h.el.querySelector('h1')!.textContent).toBe('Hi')
    expect(h.el.querySelector('a[href]')).toBeNull()
    const [a, b] = [...h.el.querySelectorAll<HTMLElement>('a[data-href]')]
    const click = new window.MouseEvent('click', { bubbles: true, cancelable: true })
    a!.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(true)
    key(b!, 'Enter')
    expect(links).toEqual([{ href: 'https://example.com/d', text: 'docs' }, { href: 'https://example.com/e', text: 'https://example.com/e' }])
    h.dispose()
  })

  test('HTML stays text; only data: pictures are drawn; a script link is not a link', () => {
    const { kit } = kitWith(markdown)
    const h = kit.create('tk-markdown', { text: `${TRAP}\n\n<b>bold</b>\n\n![remote](https://x.test/p.png) ![inline](data:image/png;base64,AAAA)\n\n[run](javascript:alert(1))` }, 'me')
    expect(h.el.querySelector('script, b')).toBeNull()
    expect(h.el.textContent).toContain('<img src=x onerror=')
    const imgs = [...h.el.querySelectorAll('img')]
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual(['data:image/png;base64,AAAA'])
    expect([...h.el.querySelectorAll('a')].map((a) => a.getAttribute('data-href'))).toEqual(['https://x.test/p.png'])
    h.dispose()
  })

  test('long text is cut with a note; inline draws no blocks; redrawn only when the text changes', () => {
    const { kit } = kitWith(markdown)
    const h = kit.create('tk-markdown', { text: 'x'.repeat(50), maxChars: 10 }, 'me')
    const note = h.el.querySelector<HTMLElement>('.tk-md-note')!
    expect([note.hidden, note.textContent]).toEqual([false, 'Showing the first 10 of 50 characters.'])
    expect(h.el.querySelector('p')!.textContent).toBe('x'.repeat(10))
    h.update({ text: '**a**', inline: true })
    expect(h.el.querySelector('p')).toBeNull()
    expect(h.el.querySelector('strong')!.textContent).toBe('a')
    expect(note.hidden).toBe(true)
    const drawn = h.el.querySelector('strong')
    h.update({ onLink: () => {} })
    expect(h.el.querySelector('strong')).toBe(drawn)
    h.dispose()
  })

  test('a table sorts by a pressed heading; a code block can be copied', async () => {
    const { kit } = kitWith(markdown)
    const h = kit.create('tk-markdown', { text: '| n |\n| - |\n| 10 |\n| 9 |\n\n```\ncode here\n```' }, 'me')
    // happy-dom has no tbody.rows, which the reply sort (chat/tables.ts) reads.
    const section = window.HTMLTableSectionElement.prototype as unknown as Record<string, unknown>
    if (!('rows' in section)) Object.defineProperty(section, 'rows', { get(this: Element) { return this.querySelectorAll(':scope > tr') }, configurable: true })
    h.el.querySelector('th')!.click()
    expect(h.el.querySelector('th')!.getAttribute('aria-sort')).toBe('ascending')
    expect([...h.el.querySelectorAll('tbody td')].map((td) => td.textContent)).toEqual(['9', '10'])
    const wrote: string[] = []
    const nav = globalThis.navigator as unknown as Record<string, unknown>
    const had = Object.getOwnPropertyDescriptor(nav, 'clipboard')
    Object.defineProperty(nav, 'clipboard', { value: { writeText: async (t: string) => void wrote.push(t) }, configurable: true })
    h.el.querySelector<HTMLButtonElement>('.code-copy')!.click()
    await settle()
    expect(wrote).toEqual(['code here'])
    expect(h.el.querySelector('.code-copy')!.hasAttribute('data-copied')).toBe(true)
    if (had) Object.defineProperty(nav, 'clipboard', had)
    else delete nav.clipboard
    h.dispose()
  })
})

describe('tk-code-block', () => {
  test('plain code: one line element each; numbers, wrap and the bar follow the props', () => {
    const { kit } = kitWith(codeBlock)
    const h = kit.create('tk-code-block', { code: 'a\n\nb', language: 'nope', lineNumbers: true }, 'me')
    const root = rootOf(h.el)
    expect([...h.el.querySelectorAll('.tk-code-line')].map((l) => l.textContent)).toEqual(['a', '', 'b'])
    expect([root.hasAttribute('data-numbers'), root.hasAttribute('data-wrap')]).toEqual([true, false])
    expect(h.el.querySelector('.tk-code-lang')!.textContent).toBe('nope')
    h.update({ wrap: true, lineNumbers: false, copy: false, language: '' })
    expect([root.hasAttribute('data-numbers'), root.hasAttribute('data-wrap')]).toEqual([false, true])
    expect(h.el.querySelector<HTMLElement>('.tk-code-bar')!.hidden).toBe(true)
    // Nothing about the code changed: the lines aren't drawn again.
    const line = h.el.querySelector('.tk-code-line')
    h.update({ wrap: false, lineNumbers: true })
    expect(h.el.querySelector('.tk-code-line')).toBe(line)
    h.dispose()
  })

  test('long code folds behind "Show all", and is cut past maxChars', () => {
    const { kit } = kitWith(codeBlock)
    const code = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n')
    const h = kit.create('tk-code-block', { code, maxLines: 10 }, 'me')
    const root = rootOf(h.el)
    const more = h.el.querySelector<HTMLButtonElement>('.tk-code-more')!
    expect([root.hasAttribute('data-folded'), more.hidden, more.textContent, more.getAttribute('aria-expanded')]).toEqual([true, false, 'Show all 30 lines', 'false'])
    expect(more.getAttribute('aria-controls')).toBe(h.el.querySelector('pre')!.id)
    more.click()
    expect([root.hasAttribute('data-folded'), more.textContent, more.getAttribute('aria-expanded')]).toEqual([false, 'Show less', 'true'])
    h.update({ maxChars: 20 })
    expect(h.el.querySelector('.tk-code-note')!.textContent).toBe(`Showing the first 20 characters of ${code.length} characters.`)
    expect(h.el.querySelectorAll('.tk-code-line').length).toBe(3)
    h.dispose()
  })

  test('at most CODE_MAX_LINES lines are drawn', () => {
    const { lines } = codeLines('\n'.repeat(5), '')
    expect(lines.length).toBe(6)
    const { kit } = kitWith(codeBlock)
    const h = kit.create('tk-code-block', { code: '\n'.repeat(CODE_MAX_LINES + 5), maxChars: 200_000 }, 'me')
    expect(h.el.querySelectorAll('.tk-code-line').length).toBe(CODE_MAX_LINES)
    h.dispose()
  })

  test('copy says Copied in a live region, or that it could not', async () => {
    const { kit } = kitWith(codeBlock)
    const h = kit.create('tk-code-block', { code: 'x = 1' }, 'me')
    const nav = globalThis.navigator as unknown as Record<string, unknown>
    const had = Object.getOwnPropertyDescriptor(nav, 'clipboard')
    const wrote: string[] = []
    Object.defineProperty(nav, 'clipboard', { value: { writeText: async (t: string) => void wrote.push(t) }, configurable: true })
    const button = h.el.querySelector<HTMLButtonElement>('.tk-code-copy')!
    button.click()
    await settle()
    expect([wrote, button.textContent, h.el.querySelector('[aria-live]')!.textContent]).toEqual([['x = 1'], 'Copied', 'Copied'])
    Object.defineProperty(nav, 'clipboard', { value: { writeText: async () => Promise.reject(new Error('no')) }, configurable: true })
    button.click()
    await settle()
    expect(button.textContent).toBe('Couldn’t copy')
    if (had) Object.defineProperty(nav, 'clipboard', had)
    else delete nav.clipboard
    h.dispose()
  })

  test('coloured once the language\'s parser has loaded, as text', async () => {
    const { kit } = kitWith(codeBlock)
    const code = '{ "a": [1, true, "<b>x</b>"] }'
    const h = kit.create('tk-code-block', { code, language: 'json' }, 'me')
    expect(await highlighterReady('json')).toBe(true)
    await settle()
    expect(h.el.querySelectorAll('.tk-code-line span[class]').length).toBeGreaterThan(0)
    expect(h.el.querySelector('b')).toBeNull()
    expect(h.el.querySelector('.tk-code-code')!.textContent).toBe(code)
    h.dispose()
  })

  test('code is text, never markup', () => {
    const { kit } = kitWith(codeBlock)
    const h = kit.create('tk-code-block', { code: TRAP, language: TRAP, label: TRAP }, 'me')
    expect(h.el.querySelector('img, script')).toBeNull()
    expect(h.el.querySelector('.tk-code-code')!.textContent).toBe(TRAP)
    h.dispose()
  })
})

describe('tk-diff', () => {
  test('two texts → a unified diff the diff card reads', () => {
    const text = unifiedDiff('a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n', 'a\nB\nc\nd\ne\nf\ng\nh\ni\nj\nk\n', 'f.txt', 1)
    expect(text).toBe(['--- a/f.txt', '+++ b/f.txt', '@@ -1,3 +1,3 @@', ' a', '-b', '+B', ' c', '@@ -10,1 +10,2 @@', ' j', '+k'].join('\n'))
    const [file] = parseDiff(text)
    expect([file!.name, file!.added, file!.removed]).toEqual(['f.txt', 2, 1])
    expect(unifiedDiff('same', 'same')).toBe('')
    expect(unifiedDiff('', 'x')).toBe('@@ -0,0 +1,1 @@\n+x')
    expect(lineChanges(['a', 'b'], ['b'])).toEqual([{ fromA: 0, toA: 1, fromB: 0, toB: 0 }])
  })

  test('unchanged runs fold; rows pair for side by side; the line cap', () => {
    const [file] = parseDiff(['@@ -1,8 +1,8 @@', ' 1', ' 2', ' 3', ' 4', '-5', '+five', ' 6', ' 7', ' 8'].join('\n'))
    const folded = foldUnchanged(file!.rows, 1)
    expect(folded.map((r) => r.type)).toEqual(['hunk', 'gap', 'same', 'del', 'add', 'same', 'gap'])
    expect(folded[1]!.text).toBe('3 unchanged lines')
    const pairs = pairRows(folded)
    expect(pairs.map((p) => (p.kind === 'full' ? p.row.type : `${p.left?.type ?? '-'}|${p.right?.type ?? '-'}`))).toEqual(['hunk', 'gap', 'same|same', 'del|add', 'same|same', 'gap'])
    expect(pairRows(foldUnchanged(parseDiff('-a\n-b\n+c')[0]!.rows, 3)).map((p) => (p.kind === 'pair' ? `${p.left?.text ?? '-'}|${p.right?.text ?? '-'}` : ''))).toEqual(['a|c', 'b|-'])
    const big = { name: 'x', added: 0, removed: 0, rows: Array.from({ length: 10 }, (_, i) => ({ type: 'add' as const, text: String(i) })) }
    const capped = capFiles([big, { ...big, name: '' }], 6)
    expect([capped.files.map((f) => f.rows.length), capped.left]).toEqual([[5], 15])
  })

  test('draws lines with numbers and marked words; the empty text when nothing changed', () => {
    const { kit } = kitWith(diff)
    const h = kit.create('tk-diff', { before: 'let a = 1\nkeep', after: 'let a = 2\nkeep', name: 'a.js' }, 'me')
    expect(h.el.querySelector('.tk-diff-name')!.textContent).toBe('a.js')
    expect([...h.el.querySelectorAll('.tk-diff-line')].map((l) => l.getAttribute('data-kind'))).toEqual(['del', 'add', 'same'])
    expect(h.el.querySelector('[data-kind="add"] mark')!.textContent).toBe('2')
    expect(h.el.querySelector('[data-kind="same"] .tk-diff-no')!.textContent).toBe('2')
    h.update({ after: 'let a = 1\nkeep' })
    expect(h.el.querySelector('.tk-diff-empty')!.textContent).toBe('No changes.')
    h.dispose()
  })

  test(`side by side only when asked and wider than ${SIDE_BY_SIDE_MIN}px`, () => {
    const { kit } = kitWith(diff)
    const h = kit.create('tk-diff', { diff: '@@ -1 +1 @@\n-a\n+b' }, 'me')
    const root = rootOf(h.el)
    FakeResizeObserver.resize(root, 900, 100)
    expect(h.el.querySelector('.tk-diff-pair')).toBeNull()
    h.update({ sideBySide: true })
    expect(h.el.querySelector('.tk-diff-pair')).toBeNull()
    FakeResizeObserver.resize(root, 900, 100)
    expect(h.el.querySelectorAll('.tk-diff-pair .tk-diff-half').length).toBe(2)
    FakeResizeObserver.resize(root, 500, 100)
    expect(h.el.querySelector('.tk-diff-pair')).toBeNull()
    h.dispose()
    expect(FakeResizeObserver.all.size).toBe(0)
  })

  test('openable file names fire open; at most DIFF_MAX_LINES lines, with a note', () => {
    const { kit } = kitWith(diff)
    const opened: unknown[] = []
    const lines = Array.from({ length: DIFF_MAX_LINES + 10 }, (_, i) => `+${i}`)
    const h = kit.create('tk-diff', { diff: `--- a/x.ts\n+++ b/x.ts\n@@ -0,0 +1,${lines.length} @@\n${lines.join('\n')}`, openable: true, onOpen: (o: unknown) => opened.push(o) }, 'me')
    h.el.querySelector<HTMLButtonElement>('button.tk-diff-name')!.click()
    expect(opened).toEqual([{ file: 'x.ts', line: 1 }])
    expect(h.el.querySelectorAll('.tk-diff-line').length).toBe(DIFF_MAX_LINES - 2)
    expect(h.el.querySelector('.tk-diff-note')!.textContent).toBe('12 more lines aren’t shown (at most 3,000).')
    h.dispose()
  })

  test('diff text and names are text, never markup', () => {
    expect(diffFiles({ diff: '', before: TRAP, after: `${TRAP}!`, name: TRAP, context: 3 })[0]!.name).toBe(TRAP)
    const { kit } = kitWith(diff)
    const h = kit.create('tk-diff', { before: TRAP, after: `${TRAP}x`, name: TRAP, openable: true }, 'me')
    expect(h.el.querySelector('img, script')).toBeNull()
    expect(h.el.querySelector('.tk-diff-name')!.textContent).toBe(TRAP)
    h.dispose()
  })
})
