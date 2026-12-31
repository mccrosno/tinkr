// The `tree` card: a hierarchy that folds open and shut, drawn with the same lines as the
// nested chats in the chat list (components/TreeLines.vue). Typed as indented lines, or made
// from data. Reading the text and working out what is on screen are pure, so they are tested
// without a page.

import { columnIndex, DataError, formatValue, noColumn } from '../../../shared/data/table'
import type { BlockData } from '../../plugins/api'
import { sourceNote, whenLoaded } from './dataBlocks'
import { el } from './dom'
import type { BuiltInContext } from './nextCard'

export const MAX_TREE_ROWS = 5000
export const MAX_TREE_DEPTH = 100
/** Up to this many rows, a tree starts wholly open; a bigger one shows its first two levels. */
const OPEN_ALL = 40
export const TREE_OPTIONS = ['path', 'parent', 'name', 'id', 'status', 'note', 'open']

export type TreeState = 'done' | 'active' | 'warn' | 'danger' | 'planned'

export interface TreeNode {
  /** Tells it from every other row, to keep it folded. */
  key: string
  name: string
  note: string
  state: TreeState | null
  children: TreeNode[]
}

export interface Tree {
  roots: TreeNode[]
  /** How many levels start open. */
  open: number
}

/** The words that colour a row's dot. The word itself is shown, so colour is never alone. */
const STATES: Record<TreeState, string[]> = {
  done: ['done', 'ok', 'pass', 'passed', 'complete', 'completed'],
  active: ['active', 'running', 'doing', 'in progress', 'wip', 'new'],
  warn: ['warn', 'warning', 'waiting', 'blocked', 'review', 'changed'],
  danger: ['danger', 'failed', 'fail', 'error', 'broken', 'removed'],
  planned: ['planned', 'todo', 'to do', 'later', 'skipped'],
}

/** The state a note starts with: "failed", or "failed: timed out" (not "new york"). */
export function stateOf(text: string): TreeState | null {
  const first = /^[^:,;.(·—–]*/.exec(text)![0].split(/\s+-\s+/)[0]!.trim().toLowerCase()
  return (Object.keys(STATES) as TreeState[]).find((state) => STATES[state].includes(first)) ?? null
}

function openLevels(asked: string | undefined, rows: number) {
  const word = asked?.trim().toLowerCase()
  if (word === undefined) return rows > OPEN_ALL ? 1 : MAX_TREE_DEPTH
  if (word === 'all') return MAX_TREE_DEPTH
  if (word === 'none') return 0
  const n = Number(word)
  if (!word || !Number.isInteger(n) || n < 0) throw new Error(`"open:" takes all, none or a number of levels, not "${asked}".`)
  return n
}

/** A key from the names down to a row; the same name twice side by side is counted. */
function setKeys(nodes: TreeNode[], above = '') {
  const seen = new Map<string, number>()
  for (const node of nodes) {
    const n = seen.get(node.name) ?? 0
    seen.set(node.name, n + 1)
    node.key = `${above}/${node.name.replaceAll('/', '//')}${n ? `#${n}` : ''}`
    setKeys(node.children, node.key)
  }
}

const tooDeep = (name: string) => new DataError(`"${name}" is more than ${MAX_TREE_DEPTH} levels deep.`)
const tooMany = () => new DataError(`A tree shows at most ${MAX_TREE_ROWS} rows. Narrow it down.`)

/** Is this the data format? `from:` or `rows:` at the left margin. */
export const isDataTree = (source: string) => source.split('\n').some((line) => /^from\s*:[^|]*$/.test(line.trimEnd()) || /^rows\s*:$/.test(line.trimEnd()))

/** The typed format: a row a line, indented under its parent, `name | status or note`. */
export function parseTree(source: string): Tree {
  const roots: TreeNode[] = []
  const above: { indent: number; node: TreeNode }[] = []
  let asked: string | undefined
  let rows = 0
  for (const raw of source.split('\n')) {
    const line = raw.trimEnd().replaceAll('\t', '    ')
    if (!line) continue
    const option = rows ? null : /^open\s*:\s*(all|none|\d+)$/i.exec(line)
    if (option) {
      asked = option[1]
      continue
    }
    const indent = line.length - line.trimStart().length
    const text = line.trim().replace(/^[-*]\s+/, '')
    if (/^[│├└┌|]\s*[─-]|^│/.test(text)) throw new Error('Show nesting with spaces only, without drawn lines such as ├──.')
    const [name = '', ...rest] = text.split('|').map((part) => part.trim())
    if (!name) throw new Error(`"${text}" has no name before the "|".`)

    let popped: number | undefined
    while (above.length && above.at(-1)!.indent >= indent) popped = above.pop()!.indent
    // Stepping back has to land on an earlier row's indent.
    if (popped !== undefined && popped !== indent) throw new Error(`"${name}" is indented to a depth no line above it has.`)
    const parent = above.at(-1)

    const note = rest.filter(Boolean).join(' · ')
    const node: TreeNode = { key: '', name, note, state: stateOf(note), children: [] }
    ;(parent?.node.children ?? roots).push(node)
    above.push({ indent, node })
    if (above.length > MAX_TREE_DEPTH) throw tooDeep(name)
    if (++rows > MAX_TREE_ROWS) throw tooMany()
  }
  if (!rows) throw new Error('The tree has no rows. Write one a line, indented under its parent.')
  setKeys(roots)
  return { roots, open: openLevels(asked, rows) }
}

/**
 * A tree from a table, nested by a path column ("src/chat/tree.ts") or by a column naming
 * each row's parent.
 */
export function treeFromData(data: Pick<BlockData, 'columns' | 'rows' | 'options'>): Tree {
  const { columns, rows, options } = data
  /** The column an option names, or the one called after the option. */
  const column = (option: string) => {
    const named = options[option]
    if (named === undefined) return columnIndex(columns, option)
    const at = columnIndex(columns, named)
    if (at < 0) throw noColumn(named, columns)
    return at
  }
  if (options.path !== undefined && options.parent !== undefined) throw new DataError('Nest by "path:" or by "parent:", not both.')
  const parentAt = options.path === undefined ? column('parent') : -1
  const pathAt = options.parent === undefined && (options.path !== undefined || parentAt < 0) ? column('path') : -1
  if (pathAt < 0 && parentAt < 0) throw new DataError('Say how the rows nest: "path: column" (values like a/b/c) or "parent: column" (what each row is under).')
  if (!rows.length) throw new DataError('The data has no rows to make a tree of.')
  if (rows.length > MAX_TREE_ROWS) throw tooMany()

  const statusAt = column('status')
  const noteAt = column('note')
  const text = (row: BlockData['rows'][number], at: number) => (at < 0 ? '' : formatValue(row[at] ?? null, columns[at]!.format).trim())
  const make = (name: string): TreeNode => ({ key: '', name, note: '', state: null, children: [] })
  const describe = (node: TreeNode, row: BlockData['rows'][number]) => {
    const status = text(row, statusAt)
    node.note = [status, text(row, noteAt)].filter(Boolean).join(' · ')
    node.state = stateOf(status || node.note)
  }
  const roots: TreeNode[] = []
  let made = 0
  const count = () => {
    if (++made > MAX_TREE_ROWS) throw tooMany()
  }

  if (pathAt >= 0) {
    const found = new Map<string, TreeNode>()
    const given = new Set<TreeNode>()
    rows.forEach((row, n) => {
      const parts = text(row, pathAt).split(/[\\/]/).map((p) => p.trim()).filter(Boolean)
      if (!parts.length) throw new DataError(`Row ${n + 1} has an empty path.`)
      if (parts.length > MAX_TREE_DEPTH) throw tooDeep(parts.at(-1)!)
      let level = roots
      let key = ''
      let node!: TreeNode
      for (const part of parts) {
        key += `/${part}`
        let next = found.get(key)
        if (!next) {
          count()
          next = make(part)
          found.set(key, next)
          level.push(next)
        }
        node = next
        level = next.children
      }
      if (given.has(node)) throw new DataError(`"${parts.join('/')}" is in the data twice.`)
      given.add(node)
      describe(node, row)
    })
  } else {
    let nameAt = column('name')
    if (nameAt < 0) nameAt = columns.findIndex((_, i) => i !== parentAt && i !== statusAt && i !== noteAt)
    if (nameAt < 0) throw new DataError('The data needs a column of names: "name: column".')
    let idAt = column('id')
    if (idAt < 0) idAt = nameAt
    const byId = new Map<string, TreeNode[]>()
    const entries = rows.map((row, n) => {
      const id = text(row, idAt)
      const name = text(row, nameAt) || id
      if (!name) throw new DataError(`Row ${n + 1} has no name.`)
      const node = make(name)
      describe(node, row)
      count()
      byId.set(id, [...(byId.get(id) ?? []), node])
      return { node, under: text(row, parentAt) }
    })
    const parentOf = new Map<TreeNode, TreeNode>()
    for (const { node, under } of entries) {
      if (!under) {
        roots.push(node)
        continue
      }
      let found = byId.get(under)
      if (found && found.length > 1) throw new DataError(`More than one row is "${under}", so what is under it is unclear. Give an "id:" column.`)
      // A parent that has no row of its own is a heading at the top.
      if (!found) {
        count()
        found = [make(under)]
        byId.set(under, found)
        roots.push(found[0]!)
      }
      const parent = found[0]!
      for (let at: TreeNode | undefined = parent; at; at = parentOf.get(at)) {
        if (at === node) throw new DataError(`"${node.name}" ends up under itself.`)
      }
      parentOf.set(node, parent)
      parent.children.push(node)
    }
    const check = (nodes: TreeNode[], depth: number) => {
      for (const node of nodes) {
        if (depth >= MAX_TREE_DEPTH) throw tooDeep(node.name)
        check(node.children, depth + 1)
      }
    }
    check(roots, 0)
  }
  setKeys(roots)
  return { roots, open: openLevels(options.open, made) }
}

export interface TreeRow {
  node: TreeNode
  depth: number
  /** No row follows it under the same parent. */
  last: boolean
  /** For each level above, whether its line carries on past this row. */
  rails: boolean[]
  nested: boolean
  open: boolean
  /** Its row's index among those shown, or -1 at the top. */
  parent: number
  position: number
  size: number
}

/** The rows on screen, top to bottom. `chosen` is what the user has opened or shut. */
export function treeRows({ roots, open }: Tree, chosen: ReadonlyMap<string, boolean>): TreeRow[] {
  const out: TreeRow[] = []
  const walk = (nodes: TreeNode[], depth: number, rails: boolean[], parent: number) => {
    nodes.forEach((node, i) => {
      const last = i === nodes.length - 1
      const nested = node.children.length > 0
      const isOpen = nested && (chosen.get(node.key) ?? depth < open)
      const at = out.push({ node, depth, last, rails, nested, open: isOpen, parent, position: i + 1, size: nodes.length }) - 1
      if (isOpen) walk(node.children, depth + 1, depth ? [...rails, !last] : [], at)
    })
  }
  walk(roots, 0, [], -1)
  return out
}

/** What a key does on a row: move to another, or open or shut this one. Null: not ours. */
export function treeKey(rows: TreeRow[], at: number, key: string): { focus: number; open?: boolean } | null {
  const row = rows[at]!
  const to = (focus: number) => ({ focus: Math.max(0, Math.min(rows.length - 1, focus)) })
  switch (key) {
    case 'ArrowDown':
      return to(at + 1)
    case 'ArrowUp':
      return to(at - 1)
    case 'Home':
      return to(0)
    case 'End':
      return to(rows.length - 1)
    case 'ArrowRight':
      return row.nested && !row.open ? { focus: at, open: true } : to(row.open ? at + 1 : at)
    case 'ArrowLeft':
      return row.open ? { focus: at, open: false } : to(row.parent < 0 ? at : row.parent)
    case 'Enter':
    case ' ':
      return row.nested ? { focus: at, open: !row.open } : to(at)
    default:
      return null
  }
}

/** What is under a row: how many, which states in words, and the one most worth seeing. */
export function treeInside(node: TreeNode): { count: number; words: string; state: TreeState | null } {
  const tally = new Map<TreeState, number>()
  let count = 0
  const walk = (nodes: TreeNode[]) => {
    for (const child of nodes) {
      count++
      if (child.state) tally.set(child.state, (tally.get(child.state) ?? 0) + 1)
      walk(child.children)
    }
  }
  walk(node.children)
  const worst = (['danger', 'warn', 'active'] as const).find((s) => tally.has(s)) ?? null
  const states = (Object.keys(STATES) as TreeState[]).flatMap((s) => (tally.has(s) ? [`${tally.get(s)} ${STATE_WORDS[s]}`] : []))
  return { count, words: `${count} inside${states.length ? `: ${states.join(', ')}` : ''}`, state: worst }
}

const STATE_WORDS: Record<TreeState, string> = { done: 'done', active: 'active', warn: 'warning', danger: 'failed', planned: 'planned' }

function draw(host: HTMLElement, block: BuiltInContext, tree: Tree) {
  const kept = block.state.get()
  const chosen = new Map<string, boolean>(kept && typeof kept === 'object' ? Object.entries(kept).filter((e): e is [string, boolean] => typeof e[1] === 'boolean') : [])
  const list = el('div', { class: 'tkb-tree', role: 'tree', 'aria-label': block.title || 'Tree' })
  list.dataset.tkPart = 'chat.block.tree'
  // A tree with nothing to fold needs no room for the carets.
  const folds = tree.roots.some((node) => node.children.length)
  let rows: TreeRow[] = []
  let current = ''

  const line = (kind: string, at: number) => el('span', { class: `tkb-tree-${kind}`, style: `--at:${at}`, 'aria-hidden': 'true' })

  const choose = (at: number, open: boolean | undefined, focus: boolean) => {
    const { node } = rows[at]!
    current = node.key
    if (open !== undefined) {
      chosen.set(node.key, open)
      block.state.set(Object.fromEntries(chosen))
      update()
    }
    const items = [...list.children] as HTMLElement[]
    items.forEach((item, i) => (item.tabIndex = i === at ? 0 : -1))
    if (focus) items[at]?.focus()
  }

  const item = (row: TreeRow, at: number) => {
    const { node, depth, nested, open } = row
    const inside = nested && !open ? treeInside(node) : null
    const state = node.state ? STATE_WORDS[node.state] : ''
    const words = [node.name, node.note].filter(Boolean).join(' — ')
    const out = el('div', {
      class: 'tkb-tree-row',
      role: 'treeitem',
      tabindex: node.key === current ? 0 : -1,
      style: `--depth:${depth}`,
      title: words,
      'aria-label': [node.name, node.note, inside?.words].filter(Boolean).join(', '),
      'aria-level': depth + 1,
      'aria-posinset': row.position,
      'aria-setsize': row.size,
      'aria-expanded': nested ? String(open) : undefined,
      'data-node': node.name,
    })
    out.dataset.tkPart = 'chat.block.tree.row'
    if (open) out.dataset.tkState = 'open'
    out.append(...row.rails.flatMap((carries, i) => (carries ? [line('rail', i)] : [])))
    if (depth) out.append(line('elbow', depth - 1))
    if (depth && !row.last) out.append(line('rail', depth - 1))
    if (open) out.append(line('stem', depth))
    const text = el('span', { class: 'tkb-tree-words' }, el('span', { class: 'tkb-tree-name' }, node.name))
    if (node.note) text.append(el('span', { class: 'tkb-tree-note', 'data-state': node.state ?? undefined }, node.note))
    out.append(el('span', { class: 'tkb-tree-dot', 'data-state': node.state ?? undefined, title: state || undefined }), text)
    if (inside) out.append(el('span', { class: 'tkb-tree-inside', 'data-state': inside.state ?? undefined, title: inside.words }, String(inside.count)))
    if (folds) out.append(el('span', { class: nested ? 'tkb-tree-caret' : 'tkb-tree-gap', 'aria-hidden': 'true' }))
    out.addEventListener('click', () => {
      // Dragging over text to copy it isn't folding the row.
      if (!window.getSelection()?.toString()) choose(at, nested ? !open : undefined, true)
    })
    out.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const did = treeKey(rows, at, e.key)
      if (!did) return
      // A card in a gallery must not page while it is being read.
      e.preventDefault()
      e.stopPropagation()
      choose(did.focus, did.open, true)
    })
    return out
  }

  function update() {
    rows = treeRows(tree, chosen)
    // One stop for Tab: the arrows move from row to row.
    if (!rows.some((r) => r.node.key === current)) current = rows[0]!.node.key
    list.replaceChildren(...rows.map(item))
  }

  update()
  host.append(el('div', { class: 'tkb-tree-box' }, list))
}

export function drawTree(host: HTMLElement, block: BuiltInContext) {
  if (!isDataTree(block.source)) return draw(host, block, parseTree(block.source))
  return whenLoaded(host, block, TREE_OPTIONS, (data) => {
    draw(host, block, treeFromData(data))
    block.offerData({ columns: data.columns.map((c) => c.name), rows: data.rows })
    host.append(sourceNote(data))
  })
}
