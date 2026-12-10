// Drawing the cards that read data: `table` and `stats` (a `chart` is in chartBlock.ts).
// Loading takes a moment, so these draw a line first and fill in when the data arrives.

import { parseFence } from '../../../shared/data/query'
import { formatValue } from '../../../shared/data/table'
import { compile } from '../../../shared/data/expression'
import { cardIcon } from './cardIcons'
import type { BuiltInContext } from './nextCard'
import { countUp } from './dom'
import { looksFor, rowMark } from './styling'
import { UI_ICONS } from '../../builtins/icons'
import { fetchSource, onFetched, sourceKey } from '../../data/gated'
import type { BlockData, ReplyBlockContext } from '../../plugins/api'
import { inUnit } from './chartModel'
import { sourceLine } from './dataChart'
import { el, svg } from './dom'
import { openMenu } from './menu'
import { STATS_OPTIONS, statsFromData, type StatTile } from './statsData'
import { groupChoices, groupColumn, pickedText, tableView, totalColumns, type Heading, type TableState } from './tableView'

export function whenLoaded(host: HTMLElement, block: ReplyBlockContext, options: string[], draw: (data: BlockData) => void | (() => void)) {
  let gone = false
  let stop: void | (() => void)
  let unheard: (() => void) | undefined
  const load = () => {
    block.data(options).then(
      (data) => {
        if (gone) return
        stop?.()
        stop = undefined
        host.replaceChildren()
        unheard?.()
        unheard = undefined
        try {
          stop = draw(data)
          if (data.ran) {
            const { query } = parseFence(block.source, options).query
            // A query run again (here or in another card) redraws every card that shows it.
            unheard = onFetched(sourceKey(data.file!, query), load)
            host.querySelector(':scope > [data-tk-part="chat.block.source"]')?.append(runAgain(block, data.file!, query))
          }
        } catch (e) {
          block.fail(e)
        }
      },
      (e) => gone || block.fail(e),
    )
  }
  host.append(el('div', { class: 'tkb-loading', role: 'status' }, 'Reading the data…'))
  load()
  return () => {
    gone = true
    unheard?.()
    stop?.()
  }
}

function runAgain(block: ReplyBlockContext, from: string, query: string | undefined) {
  const button = el('button', { type: 'button', class: 'tk-icon-button', title: 'Run the query again', 'aria-label': 'Run the query again' }, icon(UI_ICONS.refresh))
  button.addEventListener('click', () => {
    button.disabled = true
    fetchSource(from, query).catch((e) => block.fail(e))
  })
  return button
}

/** Under a card: where its numbers came from, and anything changed or left out. */
export function sourceNote(data: BlockData, notes: string[] = []) {
  const line = el('div', { class: 'tkb-source' }, [sourceLine(data), ...notes].join(' · '))
  line.dataset.tkPart = 'chat.block.source'
  return line
}

const icon = (path: string) => {
  const mark = svg('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, svg('path', { d: path }))
  mark.classList.add('tkb-icon')
  return mark
}

export function drawTable(host: HTMLElement, block: ReplyBlockContext) {
  return whenLoaded(host, block, ['totals', 'page', 'rowgroups'], (data) => {
    const totals = totalColumns(data)
    const asked = groupColumn(data)
    const choices = groupChoices(data)
    const kept = (block.state.get() as { rowgroups?: unknown } | null)?.rowgroups
    const keptAt = typeof kept === 'string' ? data.columns.findIndex((c) => c.name === kept) : -1
    const state: TableState = { filter: '', sort: null, page: 0, group: typeof kept === 'string' ? keptAt : asked, open: new Map() }
    const picked = new Set<BlockData['rows'][number]>()
    const align = (i: number) => (data.columns[i]!.type === 'number' ? 'tkb-right' : undefined)
    const rules = (block as BuiltInContext).looks
    /** The conditions of `style rows where …`, ready to try on each row. */
    const marks = (rules ?? []).flatMap((rule) => (rule.target === 'rows' ? [{ mark: rowMark(rule.where!), test: compile(rule.where!, data.columns) }] : []))
    const met = (row: BlockData['rows'][number]) => marks.filter(({ test }) => {
      const v = test.row(row)
      return v !== null && v !== false && v !== 0 && v !== ''
    })
    /** For `bar`: the largest size in each column that has bars. */
    const largest = data.columns.map((c, i) =>
      c.type === 'number' && 'bar' in looksFor(rules, 'column', c.name) ? data.rows.reduce((most, row) => Math.max(most, Math.abs(Number(row[i] ?? 0))), 0) : 0,
    )
    const head = el('thead')
    const body = el('tbody')
    const foot = el('tfoot')
    const count = el('span', { class: 'tkb-count' })
    let closeMenu = () => {}

    const step = (by: number, label: string, path: string) => {
      const button = el('button', { type: 'button', class: 'tk-icon-button', title: label, 'aria-label': label }, icon(path))
      button.addEventListener('click', () => {
        state.page += by
        update()
      })
      return button
    }
    const back = step(-1, 'Previous rows', UI_ICONS.chevronLeft)
    const next = step(1, 'Next rows', UI_ICONS.chevronRight)

    const tell = el('button', { type: 'button', class: 'tk-button tkb-tell', title: 'Add the picked rows to your next message', hidden: true })
    tell.addEventListener('click', () => block.tell(pickedText(data, data.rows.filter((row) => picked.has(row)))))
    const showPicked = () => {
      tell.hidden = !picked.size
      tell.textContent = `Tell the agent (${picked.size} ${picked.size === 1 ? 'row' : 'rows'})`
    }

    /** The columns drawn: grouped, the grouping column is said in the headings instead. */
    const visible = () => data.columns.map((_, i) => i).filter((i) => i !== state.group)
    /** A column of its own for the headings, where the first one has totals to show. */
    const spare = () => (state.group ?? -1) >= 0 && (!visible().length || totals.includes(visible()[0]!))

    const sortButton = (i: number) => {
      const button = el('button', { type: 'button', title: `Sort by ${data.columns[i]!.name}` }, data.columns[i]!.name)
      button.addEventListener('click', () => {
        // Up, down, then back to the order of the data.
        state.sort = state.sort?.column !== i ? { column: i, descending: false } : state.sort.descending ? null : { column: i, descending: true }
        state.page = 0
        drawHead()
        update()
        head.querySelector<HTMLButtonElement>(`button[title="${CSS.escape(`Sort by ${data.columns[i]!.name}`)}"]`)?.focus()
      })
      return button
    }
    const drawHead = () => {
      const group = state.group ?? -1
      const cells = [...(spare() ? [-1] : []), ...visible()].map((i, n) => {
        const own = [...(n === 0 && group >= 0 ? [group] : []), ...(i >= 0 ? [i] : [])]
        const sorted = state.sort && own.includes(state.sort.column) ? (state.sort.descending ? 'descending' : 'ascending') : 'none'
        const name = own.length ? data.columns[own.at(-1)!]!.name : undefined
        const icon = name === undefined ? undefined : looksFor(rules, 'column', name).icon
        return el('th', { class: i >= 0 ? align(i) : undefined, 'aria-sort': sorted, 'data-column': name }, ...(icon ? [cardIcon(icon, 12)] : []), ...own.flatMap((c, k) => [...(k ? [' / '] : []), sortButton(c)]))
      })
      head.replaceChildren(el('tr', {}, ...cells))
    }

    const heading = (group: Heading) => {
      const toggle = el(
        'button',
        { type: 'button', class: 'tkb-group-toggle', 'aria-expanded': String(group.open) },
        `${group.open ? '▾' : '▸'} ${group.key} · ${group.count.toLocaleString('en-US')}${group.continued ? ' (continued)' : ''}`,
      )
      toggle.dataset.key = group.key
      toggle.addEventListener('click', () => {
        state.open!.set(group.key, !group.open)
        update()
        body.querySelector<HTMLButtonElement>(`.tkb-group-toggle[data-key="${CSS.escape(group.key)}"]`)?.focus()
      })
      const first = spare() ? null : visible()[0]
      const row = el(
        'tr',
        { class: 'tkb-group' },
        el('td', {}, toggle),
        ...visible()
          .filter((i) => i !== first)
          .map((i) => el('td', { class: align(i), 'data-column': data.columns[i]!.name }, group.totals[i] === null ? '' : formatValue(group.totals[i]!, data.columns[i]!.format))),
      )
      row.dataset.tkPart = 'chat.block.table.group'
      if (group.open) row.dataset.tkState = 'open'
      return row
    }

    const dataRow = (row: BlockData['rows'][number]) => {
      const cells = visible().map((i) => {
        const v = row[i]!
        const cell = el('td', { class: align(i), 'data-column': data.columns[i]!.name, title: typeof v === 'string' && v.length > 60 ? v : undefined }, formatValue(v, data.columns[i]!.format))
        if (largest[i] && typeof v === 'number') {
          cell.dataset.tkShare = ''
          cell.style.setProperty('--tk-share', `${Math.round((Math.abs(v) / largest[i]!) * 100)}%`)
        }
        return cell
      })
      const tr = el('tr', { class: 'tkb-row', tabindex: -1, 'aria-selected': String(picked.has(row)) }, ...(spare() ? [el('td')] : []), ...cells)
      const meets = met(row)
      if (meets.length) tr.dataset.tkMatch = meets.map((m) => m.mark).join(' ')
      const toggle = () => {
        if (!picked.delete(row)) picked.add(row)
        tr.setAttribute('aria-selected', String(picked.has(row)))
        showPicked()
      }
      tr.addEventListener('click', () => {
        // Dragging over text to copy it isn't picking the row.
        if (!window.getSelection()?.toString()) toggle()
      })
      tr.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') toggle()
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const all = [...body.querySelectorAll<HTMLElement>('.tkb-row')]
          all[all.indexOf(tr) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
        } else return
        e.preventDefault()
        e.stopPropagation()
      })
      // One stop for Tab: the arrows move from row to row.
      tr.addEventListener('focus', () => {
        for (const other of body.querySelectorAll<HTMLElement>('.tkb-row')) other.tabIndex = other === tr ? 0 : -1
      })
      return tr
    }

    const update = () => {
      const view = tableView(data, state, totals)
      state.page = view.page
      body.replaceChildren(...view.lines.map((line) => (line.heading ? heading(line.heading) : dataRow(line.row))))
      const firstRow = body.querySelector<HTMLElement>('.tkb-row')
      if (firstRow) firstRow.tabIndex = 0
      if (view.totals) {
        const cells = visible().map((i, n) => el('td', { class: align(i), 'data-column': data.columns[i]!.name }, view.totals![i] === null ? (n === 0 && !spare() ? 'Total' : '') : formatValue(view.totals![i]!, data.columns[i]!.format)))
        foot.replaceChildren(el('tr', {}, ...(spare() ? [el('td', {}, 'Total')] : []), ...cells))
      }
      const rows = `${view.matching.toLocaleString('en-US')} ${view.matching === 1 ? 'row' : 'rows'}`
      count.textContent = !view.matching
        ? 'No matching rows'
        : view.groups
          ? `${rows} in ${view.groups} ${view.groups === 1 ? 'group' : 'groups'}${view.pages > 1 ? ` · page ${view.page + 1} of ${view.pages}` : ''}`
          : view.pages > 1
            ? `${view.first}–${view.first + view.rows.length - 1} of ${view.matching.toLocaleString('en-US')}`
            : rows
      back.disabled = view.page === 0
      next.disabled = view.page >= view.pages - 1
      back.hidden = next.hidden = view.pages === 1
      block.offerData({ columns: data.columns.map((c) => c.name), rows: view.all })
    }

    const toolbar = el('div', { class: 'tkb-toolbar' })
    // A filter is only worth the room when there is something to look through.
    if (data.rows.length > 8) {
      const filter = el('input', { type: 'search', class: 'tk-input tkb-filter', placeholder: 'Filter', 'aria-label': 'Filter the rows' })
      filter.addEventListener('input', () => {
        state.filter = filter.value
        state.page = 0
        update()
      })
      toolbar.append(filter)
    }
    if (asked >= 0 || (data.rows.length > 8 && choices.length)) {
      const chip = el('button', { type: 'button', class: 'tk-chip', title: 'Fold the rows under a column’s values', 'aria-haspopup': 'menu', 'aria-expanded': 'false' })
      const name = () => {
        const group = state.group ?? -1
        chip.textContent = group < 0 ? 'group by ▾' : `group by ${data.columns[group]!.name} ▾`
        chip.setAttribute('aria-pressed', String(group >= 0))
      }
      const choose = (column: number) => {
        state.group = column
        state.page = 0
        state.open!.clear()
        block.state.set({ rowgroups: column < 0 ? '' : data.columns[column]!.name })
        name()
        drawHead()
        update()
        chip.focus()
      }
      chip.addEventListener('click', () => {
        if (chip.getAttribute('aria-expanded') === 'true') return closeMenu()
        const columns = [...new Set([...choices, ...(asked >= 0 ? [asked] : [])])].sort((a, b) => a - b)
        closeMenu = openMenu(
          chip,
          [-1, ...columns].map((i) => ({ label: i < 0 ? 'No grouping' : data.columns[i]!.name, checked: i === (state.group ?? -1), run: () => choose(i) })),
        )
      })
      name()
      toolbar.append(chip)
    }
    toolbar.append(tell)
    host.append(toolbar)

    const table = el('table', { 'aria-multiselectable': 'true' }, head, body, ...(totals.length ? [foot] : []))
    const scroller = el('div', { class: 'tkb-table' }, table)
    scroller.dataset.tkPart = 'chat.block.table'
    host.append(scroller)
    drawHead()
    update()
    host.append(el('div', { class: 'tkb-table-foot' }, count, back, next), sourceNote(data))
    return () => closeMenu()
  })
}

/** The values of every row as a small line, with a gap where one is missing. */
function sparkline(tile: StatTile, labels: string[], block: ReplyBlockContext) {
  const known = tile.values.filter((v): v is number => v !== null)
  if (known.length < 2) return null
  const [wide, tall, edge] = [96, 24, 3]
  const low = known.reduce((a, b) => Math.min(a, b))
  const high = known.reduce((a, b) => Math.max(a, b))
  const x = (i: number) => edge + (i / (tile.values.length - 1)) * (wide - edge * 2)
  const y = (v: number) => (high === low ? tall / 2 : edge + (1 - (v - low) / (high - low)) * (tall - edge * 2))
  const path = tile.values.map((v, i) => (v === null ? '' : `${i && tile.values[i - 1] !== null ? 'L' : 'M'}${x(i)} ${y(v)}`)).join('')
  const dot = svg('circle', { r: 3, visibility: 'hidden' })
  const root = svg('svg', { class: 'tkb-spark', width: wide, height: tall, viewBox: `0 0 ${wide} ${tall}`, role: 'img', tabindex: 0, 'aria-label': `${tile.label} over ${tile.values.length} values. Use the arrow keys to read them.` }, svg('path', { d: path }), dot)
  const last = tile.values.length - 1
  const lastValue = tile.values[last]
  if (lastValue !== null && lastValue !== undefined) root.append(svg('circle', { r: 2, cx: x(last), cy: y(lastValue) }))

  let at = -1
  const read = (i: number, point: { x: number; y: number }) => {
    at = i
    const v = tile.values[i] ?? null
    if (v === null) dot.setAttribute('visibility', 'hidden')
    else {
      dot.setAttribute('cx', String(x(i)))
      dot.setAttribute('cy', String(y(v)))
      dot.setAttribute('visibility', 'visible')
    }
    block.hoverCard.show(point, { title: labels[i], rows: [{ label: tile.label, value: v === null ? 'no value' : inUnit(formatValue(v), tile.unit) }] })
  }
  const clear = () => {
    at = -1
    dot.setAttribute('visibility', 'hidden')
    block.hoverCard.hide()
  }
  root.addEventListener('pointermove', (e) => {
    const share = (e.clientX - root.getBoundingClientRect().left - edge) / (wide - edge * 2)
    read(Math.max(0, Math.min(last, Math.round(share * last))), { x: e.clientX, y: e.clientY })
  })
  root.addEventListener('pointerleave', clear)
  root.addEventListener('blur', clear)
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return clear()
    const to = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? (at < 0 ? last : at - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : null
    if (to === null) return
    // A card in a gallery must not page while it is being read.
    e.preventDefault()
    e.stopPropagation()
    const i = Math.max(0, Math.min(last, to))
    const box = root.getBoundingClientRect()
    read(i, { x: box.left + x(i), y: box.bottom })
  })
  return root
}

export function drawDataStats(host: HTMLElement, block: ReplyBlockContext) {
  return whenLoaded(host, block, STATS_OPTIONS, (data) => {
    const { tiles, labels, current } = statsFromData(block.source, data)
    const drawn = tiles.map((tile) => {
      const box = el('div', { class: 'tkb-stat' }, el('small', {}, tile.label), el('strong', {}, tile.value))
      box.dataset.tkPart = 'chat.block.stat'
      if (tile.state) box.dataset.tkState = tile.state
      if (tile.change) box.append(el('div', { class: `tkb-change${tile.change.tone ? ` tkb-${tile.change.tone}` : ''}` }, tile.change.text))
      if (tile.limit) box.append(el('div', { class: `tkb-change tkb-${tile.limit.state}` }, tile.limit.text))
      if ('count' in looksFor((block as BuiltInContext).looks, 'card')) countUp(box.querySelector('strong')!)
      const spark = sparkline(tile, labels, block)
      if (spark) box.append(spark)
      return box
    })
    host.append(el('div', { class: 'tkb-stats tkb-data-stats' }, ...drawn))
    block.offerData({ columns: data.columns.map((c) => c.name), rows: data.rows })
    host.append(sourceNote(data, current === null ? [] : [`values are for ${current}`]))
  })
}
