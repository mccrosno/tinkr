// A `board` card: columns of items the user can drag, or move with Alt+arrows. A move is
// told to the agent as how the board now differs from the one it wrote, so what is sent is
// what is shown. The parsing and moving are pure, so they are tested without a page.

import { columnIndex, DataError, formatValue, noColumn } from '../../../shared/data/table'
import { splitList } from '../../../shared/data/query'
import { unquote } from '../../../shared/data/sources'
import type { BlockData } from '../../plugins/api'
import { MAX_CARD_NOTE } from '../refs'
import { sourceNote, whenLoaded } from './dataBlocks'
import { el } from './dom'
import type { BuiltInContext } from './nextCard'

export const BOARD_OPTIONS = ['lanes', 'item', 'note', 'order']
export const MAX_LANES = 12
export const MAX_BOARD_ITEMS = 200

export interface BoardItem {
  text: string
  note: string
}

export interface Board {
  lanes: string[]
  /** Every item, column by column as written. Its place here is its id. */
  items: BoardItem[]
  /** The ids in each column, as written. */
  start: Arrangement
}

/** The item ids in each column, top to bottom. */
export type Arrangement = number[][]

/** Is this the data format? A typed board starts with a `## Column` line. */
export const isDataBoard = (source: string) => !/^\s*##(\s|$)/.test(source) && source.split('\n').some((line) => /^\s*from\s*:[^|]*$/i.test(line) || /^\s*rows\s*:\s*$/i.test(line))

function build(columns: { name: string; items: BoardItem[] }[]): Board {
  if (columns.length > MAX_LANES) throw new Error(`A board takes up to ${MAX_LANES} columns, not ${columns.length}.`)
  const items = columns.flatMap((c) => c.items)
  if (items.length > MAX_BOARD_ITEMS) throw new Error(`A board takes up to ${MAX_BOARD_ITEMS} items, not ${items.length}.`)
  let id = 0
  return { lanes: columns.map((c) => c.name), items, start: columns.map((c) => c.items.map(() => id++)) }
}

/** The typed format: `## Column`, then one item a line, optionally `item | note`. */
export function parseBoard(source: string): Board {
  const columns: { name: string; items: BoardItem[] }[] = []
  for (const raw of source.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const heading = /^##(?:\s+(.*))?$/.exec(line)
    if (heading) {
      const name = heading[1]?.trim()
      if (!name) throw new Error('A column needs a name: "## To do".')
      if (columns.some((c) => c.name.toLowerCase() === name.toLowerCase())) throw new Error(`There are two "${name}" columns.`)
      columns.push({ name, items: [] })
      continue
    }
    const column = columns.at(-1)
    if (!column) throw new Error(`Start with a column, such as "## To do", before "${line}".`)
    const bare = line.replace(/^[-*]\s+/, '')
    const bar = bare.indexOf('|')
    const text = (bar < 0 ? bare : bare.slice(0, bar)).trim()
    if (!text) throw new Error(`"${line}" has no item before the "|".`)
    column.items.push({ text, note: bar < 0 ? '' : bare.slice(bar + 1).trim() })
  }
  if (!columns.length) throw new Error('A board needs columns: "## To do", then one item a line.')
  return build(columns)
}

/** A board from data lines: `lanes:` names the column that picks each row's column. */
export function boardFromData(data: BlockData): Board {
  const { columns, rows, options } = data
  const find = (name: string) => {
    const at = columnIndex(columns, unquote(name))
    if (at < 0) throw noColumn(unquote(name), columns)
    return at
  }
  if (!options.lanes) throw new DataError('Say which column picks the lane, such as "lanes: status".')
  const lane = find(options.lanes)
  const note = options.note ? find(options.note) : -1
  const item = options.item ? find(options.item) : columns.findIndex((_, i) => i !== lane && i !== note)
  if (item < 0) throw new DataError('The data needs a column for the items as well as one for the lanes.')
  const show = (row: BlockData['rows'][number], i: number) => (i < 0 || row[i] === null ? '' : formatValue(row[i]!, columns[i]!.format))

  const made: { name: string; items: BoardItem[] }[] = []
  const column = (name: string) => {
    let found = made.find((c) => c.name.toLowerCase() === name.toLowerCase())
    if (!found) made.push((found = { name, items: [] }))
    return found
  }
  // `order:` sets which columns come first, and shows them even when empty.
  for (const name of splitList(options.order ?? '')) column(unquote(name))
  for (const row of rows) column(show(row, lane) || '(none)').items.push({ text: show(row, item) || '(blank)', note: show(row, note) })
  if (!made.length) throw new DataError('There are no rows to put on the board.')
  return build(made)
}

/** Move an item so that it is `index`th (from 0) in column `lane`. Returns a new arrangement. */
export function moveItem(arrangement: Arrangement, id: number, lane: number, index: number): Arrangement {
  if (!arrangement.some((ids) => ids.includes(id))) throw new Error(`There is no item ${id} on the board.`)
  if (!arrangement[lane]) throw new Error(`There is no column ${lane} on the board.`)
  const next = arrangement.map((ids) => ids.filter((other) => other !== id))
  next[lane]!.splice(Math.max(0, Math.min(index, next[lane]!.length)), 0, id)
  return next
}

/** Where an item is: its column and place in it. */
export function placeOf(arrangement: Arrangement, id: number) {
  const lane = arrangement.findIndex((ids) => ids.includes(id))
  return { lane, index: lane < 0 ? -1 : arrangement[lane]!.indexOf(id) }
}

/** A short mark of what the board holds, so a kept arrangement isn't put on different items. */
export function boardMark(board: Board) {
  const text = JSON.stringify([board.lanes, board.start.map((ids) => ids.map((id) => board.items[id]))])
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0
  return `${hash.toString(36)}.${text.length}`
}

/** What was kept, if it still fits this board; otherwise the board as written. */
export function restoreBoard(board: Board, kept: unknown): Arrangement {
  const saved = kept as { mark?: unknown; order?: unknown } | null
  const order = saved?.mark === boardMark(board) ? saved.order : null
  if (Array.isArray(order) && order.length === board.lanes.length && order.every(Array.isArray)) {
    const ids = (order as unknown[][]).flat()
    if (ids.length === board.items.length && new Set(ids).size === ids.length && ids.every((id) => Number.isInteger(id) && board.items[id as number])) return (order as number[][]).map((lane) => [...lane])
  }
  return board.start.map((ids) => [...ids])
}

/** The longest run (not necessarily side by side) that is still in its first order. */
function inOrder(ids: number[]): Set<number> {
  const best: number[][] = []
  for (const id of ids) {
    let from: number[] = []
    for (const run of best) if (run.at(-1)! < id && run.length > from.length) from = run
    best.push([...from, id])
  }
  return new Set(best.reduce((a, b) => (b.length > a.length ? b : a), []))
}

const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`

/** Each difference from the board as written, in words. Empty when there is none. */
export function boardChanges(board: Board, arrangement: Arrangement): string[] {
  const home: number[] = []
  board.start.forEach((ids, lane) => ids.forEach((id) => (home[id] = lane)))
  const clip = (text: string) => (text.length > 60 ? `${text.slice(0, 59)}…` : text)
  const name = (id: number) => `"${clip(board.items[id]!.text)}"`
  const moved: string[] = []
  const reordered: string[] = []
  arrangement.forEach((ids, lane) => {
    const stayed = inOrder(ids.filter((id) => home[id] === lane))
    ids.forEach((id, i) => {
      const to = clip(board.lanes[lane]!)
      if (home[id] !== lane) moved.push(`moved ${name(id)} from ${clip(board.lanes[home[id]!]!)} to ${to}${ids.length > 1 ? ` (${ordinal(i + 1)} of ${ids.length})` : ''}`)
      else if (!stayed.has(id)) reordered.push(`moved ${name(id)} to ${ordinal(i + 1)} of ${ids.length} in ${to}`)
    })
  })
  return [...moved, ...reordered]
}

/** What the chip says, kept within what a card may tell. Empty clears the chip. */
export function boardNote(board: Board, arrangement: Arrangement): string {
  const changes = boardChanges(board, arrangement)
  if (!changes.length) return ''
  const say = (count: number) => `On the board I ${changes.slice(0, count).join('; ')}${count < changes.length ? `; and made ${changes.length - count} more moves not listed here` : ''}.`
  let count = changes.length
  while (count > 1 && say(count).length > MAX_CARD_NOTE) count--
  return say(count)
}

export function drawBoard(host: HTMLElement, block: BuiltInContext) {
  if (!isDataBoard(block.source)) return show(host, block, parseBoard(block.source))
  let stop: (() => void) | undefined
  const unload = whenLoaded(host, block, BOARD_OPTIONS, (data) => {
    stop = show(host, block, boardFromData(data))
    host.append(sourceNote(data))
    return stop
  })
  return unload
}

function show(host: HTMLElement, block: BuiltInContext, board: Board) {
  let arrangement = restoreBoard(board, block.state.get())
  /** The one item Tab stops on; the arrows move from there. */
  let current = arrangement.flat()[0]
  let endDrag = (_keep: boolean) => {}

  const items = board.items.map((item, id) => {
    const node = el('li', { class: 'tkb-board-item', tabindex: -1, 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight' }, el('span', {}, item.text))
    if (item.note) node.append(el('small', {}, item.note))
    node.addEventListener('focus', () => {
      current = id
      stops()
    })
    node.addEventListener('keydown', (e) => key(e, id))
    node.addEventListener('pointerdown', (e) => press(e, id))
    return node
  })

  const counts = board.lanes.map(() => el('small'))
  const lists = board.lanes.map((name) => el('ul', { class: 'tkb-board-items', 'aria-label': name }))
  const lanes = board.lanes.map((name, i) => el('section', { class: 'tkb-board-lane', 'data-column': name }, el('h4', {}, el('span', {}, name), counts[i]!), lists[i]!))
  const reset = el('button', { type: 'button', class: 'tk-button tkb-board-reset', title: 'Put every item back where it was' }, 'Reset')
  const said = el('div', { class: 'tkb-board-said', role: 'status' })
  const hint = el('span', { class: 'tkb-board-hint' }, 'Drag items, or use Alt+arrows')
  const root = el('div', { class: 'tkb-board' }, el('div', { class: 'tkb-board-lanes' }, ...lanes), el('div', { class: 'tkb-board-foot' }, ...(board.items.length ? [hint] : []), reset), said)
  host.append(root)

  function stops() {
    items.forEach((node, id) => (node.tabIndex = id === current ? 0 : -1))
  }
  function paint() {
    arrangement.forEach((ids, lane) => {
      lists[lane]!.replaceChildren(...ids.map((id) => items[id]!))
      counts[lane]!.textContent = String(ids.length)
    })
    stops()
    reset.hidden = !boardChanges(board, arrangement).length
    block.offerData({ columns: ['column', 'item', 'note'], rows: arrangement.flatMap((ids, lane) => ids.map((id) => [board.lanes[lane]!, board.items[id]!.text, board.items[id]!.note])) })
  }
  /** Keep a change the user made, and tell the agent how the board differs now. */
  function changed(next: Arrangement) {
    arrangement = next
    paint()
    const differs = boardChanges(board, arrangement).length > 0
    block.state.set(differs ? { mark: boardMark(board), order: arrangement } : null)
    block.tell(boardNote(board, arrangement))
  }

  function key(e: KeyboardEvent, id: number) {
    const across = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    const along = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
    if (!across && !along) return
    // A card in a gallery must not page, and Alt+Left must not go back a page.
    e.preventDefault()
    e.stopPropagation()
    const { lane, index } = placeOf(arrangement, id)
    if (e.altKey) {
      const to = lane + across
      const at = index + along
      if (to < 0 || to >= board.lanes.length || at < 0 || at >= arrangement[to]!.length + (across ? 1 : 0)) return
      changed(moveItem(arrangement, id, to, at))
      items[id]!.focus()
      const now = placeOf(arrangement, id)
      said.textContent = `${board.items[id]!.text}: ${board.lanes[now.lane]}, ${now.index + 1} of ${arrangement[now.lane]!.length}`
    } else if (along) {
      const next = arrangement[lane]![index + along]
      if (next !== undefined) items[next]!.focus()
    } else {
      // The nearest column that way with something in it.
      for (let to = lane + across; to >= 0 && to < board.lanes.length; to += across) {
        const ids = arrangement[to]!
        if (ids.length) return items[ids[Math.min(index, ids.length - 1)]!]!.focus()
      }
    }
  }

  // Pointer events, not HTML5 drag and drop: the item moves to where it would land.
  function press(e: PointerEvent, id: number) {
    if (e.button !== 0) return
    e.preventDefault()
    endDrag(false)
    const node = items[id]!
    node.focus({ preventScroll: true })
    let dragging = false
    let target = placeOf(arrangement, id)
    const move = (to: PointerEvent) => {
      if (to.pointerId !== e.pointerId) return
      if (!dragging && Math.hypot(to.clientX - e.clientX, to.clientY - e.clientY) < 4) return
      dragging = true
      node.classList.add('tkb-board-dragging')
      root.classList.add('tkb-board-moving')
      const lane = lanes.findIndex((l) => {
        const box = l.getBoundingClientRect()
        return to.clientX >= box.left && to.clientX <= box.right && to.clientY >= box.top && to.clientY <= box.bottom
      })
      // Between columns it stays where it last was.
      if (lane < 0) return
      const others = [...lists[lane]!.children].filter((child) => child !== node)
      const index = others.filter((child) => {
        const box = child.getBoundingClientRect()
        return box.top + box.height / 2 < to.clientY
      }).length
      if (lane === target.lane && index === target.index) return
      target = { lane, index }
      lists[lane]!.insertBefore(node, others[index] ?? null)
    }
    const up = (to: PointerEvent) => {
      if (to.pointerId === e.pointerId) endDrag(to.type === 'pointerup')
    }
    const escape = (pressed: KeyboardEvent) => {
      if (pressed.key !== 'Escape') return
      pressed.preventDefault()
      pressed.stopPropagation()
      endDrag(false)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('keydown', escape, true)
    endDrag = (keep) => {
      endDrag = () => {}
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('keydown', escape, true)
      node.classList.remove('tkb-board-dragging')
      root.classList.remove('tkb-board-moving')
      if (!dragging) return
      const from = placeOf(arrangement, id)
      if (keep && (target.lane !== from.lane || target.index !== from.index)) changed(moveItem(arrangement, id, target.lane, target.index))
      else paint()
      node.focus({ preventScroll: true })
    }
  }

  reset.addEventListener('click', () => {
    changed(board.start.map((ids) => [...ids]))
    said.textContent = 'The board is back as it was.'
    if (current !== undefined) items[current]!.focus()
  })

  paint()
  return () => endDrag(false)
}
