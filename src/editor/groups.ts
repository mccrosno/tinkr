// Split view: the editor's "sides". It reuses the dock's own model (layout/tree.ts and
// layout/geometry.ts): a tree of rows and columns with a card at each leaf, where the
// cards are editor groups (a tab bar and the file in front) and the tabs are open files.
// Dragging tabs, splitting, sashes and drop previews all come from the dock code.
//
// A tab here is an id. It's the file's path, unless the same file is open in more than one
// group: the extra ones add a marker and a number (`path\u0001 2`), so every id in the tree
// is unique and the dock's move code can tell them apart. All of them show one document
// (stores/editor.ts holds its text).
//
// Everything in this file works on plain trees and never touches the page.

import { applyLengths, arrange, dragLengths, minLength, visibleChildren, type Box } from '../layout/geometry'
import { cards, findCard, findNode, isRow, move, normalize, setSize, sizeOf, card as makeCard, type Card, type DragSource, type DropTarget, type Node, type Side } from '../layout/tree'

const COPY = '\u0001'
/** The room between two sides, in px: a hairline with a wider grip (styles/dock.css). */
export const GROUP_GAP = 1

/** The file a tab id stands for. */
export function tabPath(id: string): string {
  const at = id.indexOf(COPY)
  return at < 0 ? id : id.slice(0, at)
}

const allIds = (root: Node | null) => cards(root).flatMap((c) => c.tabs)

/** Every tab id of this file, in every group. */
export const idsOfPath = (root: Node | null, path: string) => allIds(root).filter((id) => tabPath(id) === path)

/** An id for another tab of `path` that no tab of the tree has. */
export function freshId(root: Node | null, path: string): string {
  const taken = new Set(allIds(root))
  if (!taken.has(path)) return path
  let n = 2
  while (taken.has(`${path}${COPY}${n}`)) n++
  return `${path}${COPY}${n}`
}

/** A tree whose groups hold these tabs, side by side: for a first split. */
export const single = (tabs: string[]): Node => makeCard(tabs)

const clone = (root: Node | null) => (root ? structuredClone(root) : null)

/** Add a tab to a group (the first one if that is gone), or start the tree. */
function addTab(root: Node | null, id: string, group?: string): { root: Node; group: string } {
  const next = clone(root)
  if (!next) {
    const first = makeCard([id])
    return { root: first, group: first.id }
  }
  const target = (group && cards(next).find((c) => c.id === group)) || cards(next)[0]!
  target.tabs.push(id)
  target.front = id
  return { root: next, group: target.id }
}

/**
 * Make a file visible. In `group` if it has a tab there; otherwise in the first group that
 * has one; otherwise a new tab in `group` (or the first group). Returns where it ended up.
 */
export function reveal(root: Node | null, path: string, group?: string): { root: Node; group: string; id: string } {
  const here = group ? cards(root).find((c) => c.id === group) : undefined
  const owner = here?.tabs.some((t) => tabPath(t) === path) ? here : cards(root).find((c) => c.tabs.some((t) => tabPath(t) === path))
  if (owner) {
    const next = clone(root)!
    const card = cards(next).find((c) => c.id === owner.id)!
    const id = card.tabs.find((t) => tabPath(t) === path)!
    card.front = id
    return { root: next, group: card.id, id }
  }
  const added = addTab(root, path, group)
  return { ...added, id: path }
}

/**
 * Make the tree match the open files: tabs of files that are no longer open go, and a file
 * with no tab gets one in `group`. Returns the same tree if nothing changed.
 */
export function reconcile(root: Node | null, paths: string[], group?: string): Node | null {
  const open = new Set(paths)
  const present = allIds(root)
  const stale = present.some((id) => !open.has(tabPath(id)))
  const missing = paths.filter((p) => !present.some((id) => tabPath(id) === p))
  if (!stale && !missing.length) return root
  let next = clone(root)
  if (next && stale) {
    for (const c of cards(next)) c.tabs = c.tabs.filter((id) => open.has(tabPath(id)))
    next = normalize(next)
  }
  let at = group
  for (const path of missing) {
    const added = addTab(next, path, at)
    next = added.root
    at = added.group
  }
  return next
}

/** Take every tab of a file out. */
export const removePath = (root: Node | null, path: string): Node | null => reconcile(root, allIds(root).map(tabPath).filter((p) => p !== path))

/** Take one tab out; the file stays open if another tab shows it. */
export function removeTab(root: Node | null, id: string): Node | null {
  const next = clone(root)
  if (!next) return null
  for (const c of cards(next)) c.tabs = c.tabs.filter((t) => t !== id)
  return normalize(next)
}

/** The file got a new path (a new file saved): its tabs follow. */
export function renamePath(root: Node | null, from: string, to: string): Node | null {
  const next = clone(root)
  if (!next) return null
  for (const c of cards(next)) {
    c.tabs = c.tabs.map((id) => (tabPath(id) === from ? to + id.slice(from.length) : id))
    c.front = c.tabs.includes(c.front) ? c.front : (c.tabs.find((id) => tabPath(id) === to) ?? c.tabs[0])
  }
  return next
}

/** The tab to show when `id` is closed in its group: the one after it, else the one before. */
export function neighbor(root: Node | null, group: string, id: string): string | null {
  const tabs = cards(root).find((c) => c.id === group)?.tabs ?? []
  const at = tabs.indexOf(id)
  return tabs[at + 1] ?? tabs[at - 1] ?? null
}

/** The group a tab is in. */
export const groupOfTab = (root: Node | null, id: string): Card | undefined => findCard(root, id)

/**
 * Open a tab of the file in a new group on one side of `group`. `copy`: the file stays in
 * the group too (a new tab for the same document). Otherwise the tab moves; null if it is
 * the only one there (nothing would be left to split from).
 */
export function splitOff(root: Node | null, group: string, id: string, side: Side, copy: boolean): { root: Node; group: string; id: string } | null {
  if (!root) return null
  const card = cards(root).find((c) => c.id === group)
  if (!card || !card.tabs.includes(id)) return null
  if (!copy) {
    if (card.tabs.length < 2) return null
    const moved = move(root, { panel: id }, { to: 'beside', card: group, side })
    return moved && { root: moved, group: findCard(moved, id)!.id, id }
  }
  const copyId = freshId(root, tabPath(id))
  const withCopy = clone(root)!
  cards(withCopy).find((c) => c.id === group)!.tabs.push(copyId)
  const moved = move(withCopy, { panel: copyId }, { to: 'beside', card: group, side })
  return moved && { root: moved, group: findCard(moved, copyId)!.id, id: copyId }
}

/** Move a tab, or a whole group, somewhere else: dragging. Null if that changes nothing. */
export function moveTab(root: Node | null, source: DragSource, target: DropTarget): Node | null {
  return move(root, source, target)
}

/** The box a dragged tab would land in, or null if the drop does nothing. */
export function previewDrop(root: Node | null, source: DragSource, target: DropTarget, width: number, height: number): Box | null {
  const moved = move(root, source, target)
  if (!moved) return null
  const id = 'panel' in source ? source.panel : cards(root).find((c) => c.id === source.card)?.front
  const landed = id === undefined ? undefined : findCard(moved, id)
  return (landed && arrange(moved, width, height, GROUP_GAP).boxes.get(landed.id)) || null
}

/**
 * Start dragging the sash after the `index`th visible child of a row. The function returned
 * takes the distance moved since the start and changes the sizes in the tree itself.
 */
export function resizer(root: Node, width: number, height: number, rowId: string, index: number): (delta: number) => void {
  const found = findNode(root, rowId)
  if (!found || !isRow(found)) return () => {}
  const children = visibleChildren(found)
  const { boxes } = arrange(root, width, height, GROUP_GAP)
  const before = children.map((c) => boxes.get(c.id)![found.direction === 'row' ? 'width' : 'height'])
  const mins = children.map((c) => minLength(c, found.direction, GROUP_GAP))
  const sizes = children.map(sizeOf)
  return (delta) => {
    // Always from the starting sizes, so a drag out and back changes nothing.
    children.forEach((c, i) => setSize(c, sizes[i]))
    const after = dragLengths(before, mins, index, Math.round(delta))
    if (after.some((length, i) => length !== before[i])) applyLengths(children, before, after)
  }
}

export { arrange, cards, findCard }
