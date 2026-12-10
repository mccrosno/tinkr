// The `compare` card: options side by side, each with a button to pick it. Typed as
//
//   === Name
//   Cost: 8
//   + a point for it
//   - a point against it
//
// or read from data, one option per row. A pick makes a chip in the message box that names
// it, and nothing else is sent.

import { formatValue } from '../../../shared/data/table'
import type { BlockData } from '../../plugins/api'
import { cardIcon } from './cardIcons'
import { sourceNote, whenLoaded } from './dataBlocks'
import { el } from './dom'
import type { BuiltInContext } from './nextCard'
import { looksFor } from './styling'

export interface CompareOption {
  name: string
  values: { label: string; value: string }[]
  points: { pro: boolean; text: string }[]
}

export interface Compare {
  /** Every label any option has, in the order first seen, so rows line up across options. */
  labels: string[]
  options: CompareOption[]
}

const MAX_OPTIONS = 8
const MAX_LABELS = 12
const MAX_POINTS = 12

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text)

/** Typed cards open with "===", so a "from:" under an option is only a label. */
export const isDataCompare = (source: string) => !source.trimStart().startsWith('===') && /^\s*(from\s*:|rows\s*:\s*$)/m.test(source)

/** The limits both ways of writing the card share. */
function checked(options: CompareOption[]): Compare {
  if (!options.length) throw new Error('There are no options: start each with a line "=== Name".')
  if (options.length > MAX_OPTIONS) throw new Error(`A comparison takes at most ${MAX_OPTIONS} options, not ${options.length}.`)
  const names = options.map((o) => o.name)
  const twice = names.find((n, i) => names.indexOf(n) !== i)
  if (twice !== undefined) throw new Error(`Two options are named "${twice}". Give each its own name.`)
  const labels = [...new Set(options.flatMap((o) => o.values.map((v) => v.label)))]
  if (labels.length > MAX_LABELS) throw new Error(`A comparison takes at most ${MAX_LABELS} labels, not ${labels.length}.`)
  return { labels, options }
}

export function parseCompare(source: string): Compare {
  const options: CompareOption[] = []
  for (const raw of source.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('===')) {
      const name = line.slice(3).trim()
      if (!name) throw new Error('An option has no name: write "=== Name".')
      options.push({ name: cut(name, 100), values: [], points: [] })
      continue
    }
    const option = options.at(-1)
    if (!option) throw new Error(`"${cut(line, 60)}" comes before any option. Start each with a line "=== Name".`)
    const point = /^([+-])\s+(.+)$/.exec(line)
    if (point) {
      if (option.points.length === MAX_POINTS) throw new Error(`"${option.name}" has more than ${MAX_POINTS} points.`)
      option.points.push({ pro: point[1] === '+', text: cut(point[2]!, 300) })
      continue
    }
    const pair = /^([^:]+):\s*(.*)$/.exec(line)
    if (!pair) throw new Error(`"${cut(line, 60)}" isn't "+ pro", "- con" or "Label: value".`)
    const label = cut(pair[1]!.trim(), 60)
    if (!pair[2]) throw new Error(`"${label}:" has nothing after it.`)
    if (option.values.some((v) => v.label === label)) throw new Error(`"${option.name}" has "${label}" twice.`)
    option.values.push({ label, value: cut(pair[2], 300) })
  }
  return checked(options)
}

/** One option per row. It is named by the `name:` column, else the first column of words. */
export function compareFromData(data: BlockData): Compare {
  const asked = data.options.name
  let at = Math.max(0, data.columns.findIndex((c) => c.type === 'text'))
  if (asked) {
    at = data.columns.findIndex((c) => c.name.toLowerCase() === asked.toLowerCase())
    if (at < 0) throw new Error(`There is no "${asked}" column: there is ${data.columns.map((c) => c.name).join(', ')}.`)
  }
  if (!data.rows.length) throw new Error('There are no rows to compare.')
  if (data.rows.length > MAX_OPTIONS) throw new Error(`A comparison takes at most ${MAX_OPTIONS} options, not ${data.rows.length} rows. Add "where:" or "limit: ${MAX_OPTIONS}".`)
  const shown = (row: BlockData['rows'][number], i: number) => cut(formatValue(row[i] ?? null, data.columns[i]!.format), 300)
  return checked(
    data.rows.map((row) => ({
      name: cut(shown(row, at), 100) || '(no name)',
      values: data.columns.flatMap((c, i) => (i === at ? [] : [{ label: c.name, value: shown(row, i) || '–' }])),
      points: [],
    })),
  )
}

function draw(host: HTMLElement, block: BuiltInContext, { labels, options }: Compare) {
  const kept = block.state.get()
  let picked = options.some((o) => o.name === kept) ? (kept as string) : null
  const points = options.some((o) => o.points.length)
  /** The rows of the grid an option takes: its name, each label, the points and the button. */
  const span = labels.length + (points ? 3 : 2)

  const shown = options.map((option) => {
    const button = el('button', { type: 'button', class: 'tk-button tkb-compare-pick', 'aria-label': `Pick ${option.name}` })
    const values = labels.map((label) => {
      const icon = looksFor(block.looks, 'column', label).icon
      const value = option.values.find((v) => v.label === label)?.value ?? '–'
      return el('div', { class: 'tkb-compare-row', 'data-column': label }, el('small', {}, ...(icon ? [cardIcon(icon, 12)] : []), label), el('span', {}, value))
    })
    const list = option.points.map((p) =>
      el('li', { class: p.pro ? 'tkb-compare-pro' : 'tkb-compare-con' }, el('b', {}, p.pro ? '+' : '−'), el('span', {}, p.text)),
    )
    const node = el(
      'div',
      { class: 'tkb-compare-option', role: 'group', 'aria-label': option.name, 'data-node': option.name, style: `grid-row: span ${span}` },
      el('strong', { class: 'tkb-compare-name' }, option.name),
      ...values,
      ...(points ? [el('ul', { class: 'tkb-compare-points' }, ...list)] : []),
      button,
    )
    node.dataset.tkPart = 'chat.block.option'
    button.addEventListener('click', () => {
      picked = picked === option.name ? null : option.name
      block.state.set(picked)
      // An empty note takes the chip away again.
      block.tell(picked === null ? '' : `Picked "${picked}".`)
      update()
    })
    return { option, node, button }
  })

  function update() {
    for (const { option, node, button } of shown) {
      const on = option.name === picked
      button.textContent = on ? '✓ Picked' : 'Pick'
      button.setAttribute('aria-pressed', String(on))
      button.classList.toggle('primary', on)
      if (on) node.dataset.tkState = 'picked'
      else delete node.dataset.tkState
    }
  }

  update()
  host.append(el('div', { class: 'tkb-compare' }, ...shown.map((s) => s.node)))
}

export function drawCompare(host: HTMLElement, block: BuiltInContext) {
  if (!isDataCompare(block.source)) return draw(host, block, parseCompare(block.source))
  return whenLoaded(host, block, ['name'], (data) => {
    draw(host, block, compareFromData(data))
    block.offerData({ columns: data.columns.map((c) => c.name), rows: data.rows })
    host.append(sourceNote(data))
  })
}
