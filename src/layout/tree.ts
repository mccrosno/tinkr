// The dock's model: a tree of rows and columns with cards at the leaves. A card holds one
// or more panels as tabs. These are the operations on the tree; nothing here knows about
// the page, so it's all tested directly.
//
// Sizes. Each node says how much of its parent row it takes, in one of two ways:
// - `weight` (the default, 1): a share of the room left over, relative to its siblings.
//   Cards that are added, closed or hidden leave the others' proportions alone, because
//   nothing has to be recalculated.
// - `px`: a fixed length, which stays put while the others share the rest (a sidebar).
// A row holding only fixed nodes shares the room in proportion to their lengths.

export type PanelId = string
/** The way a row runs: `row` = side by side, `column` = stacked. */
export type Direction = 'row' | 'column'
export type Side = 'left' | 'right' | 'top' | 'bottom'

export interface Sized {
  weight?: number
  px?: number
}

export interface Card extends Sized {
  id: string
  /** The panels tabbed on this card, left to right. */
  tabs: PanelId[]
  /** The tab in front. */
  front: PanelId
  /** Off screen, keeping its place and size. */
  hidden?: boolean
  /** Every panel on it is floating, so it isn't drawn. Worked out by the dock, never saved. */
  away?: boolean
}

export interface Row extends Sized {
  id: string
  direction: Direction
  children: Node[]
  /**
   * A group: this row and everything in it move, size and hide as one thing, under a name.
   * Groups don't nest (`normalize` drops the mark from one inside another) and a group
   * that is left with one child stops being one.
   */
  group?: { name: string }
}

export type Node = Card | Row

/** The room something new asks for: a fixed length, or a part (0 to 1) of the shared room. */
export type Size = { px: number } | { share: number }

/** Where dragged panels can go. */
export type DropTarget =
  /** Along an outer edge of the whole dock. */
  | { to: 'edge'; side: Side; size?: Size }
  /** In a new place on one side of a card, or of a group (`card` is then the group's id), taking half of it. */
  | { to: 'beside'; card: string; side: Side }
  /**
   * Like `beside`, but the two end up in a group called `name`: if the card is in one, that
   * group takes the panel in; if not, a new group is made of the card and what's dropped.
   */
  | { to: 'group'; card: string; side: Side; name?: string }
  /** Onto a card as a tab, at `index` or at the end. */
  | { to: 'tab'; card: string; index?: number }

/** One panel, a whole card with all its tabs, or a whole group (`group` is its id). */
export type DragSource = { panel: PanelId } | { card: string } | { group: string }

export const isRow = (node: Node): node is Row => 'children' in node
export const directionOf = (side: Side): Direction => (side === 'left' || side === 'right' ? 'row' : 'column')
const comesFirst = (side: Side) => side === 'left' || side === 'top'

let lastId = 0
/** Ids are only unique while the app runs; saved layouts don't keep them. */
export const newId = () => `n${++lastId}`

export function card(tabs: PanelId[], extra: Partial<Card> = {}): Card {
  return { id: newId(), tabs: [...tabs], front: tabs[0], ...extra }
}

export function row(direction: Direction, children: Node[], size: Sized = {}): Row {
  return { id: newId(), direction, children, ...size }
}

export function cards(node: Node | null): Card[] {
  if (!node) return []
  return isRow(node) ? node.children.flatMap(cards) : [node]
}

export const panelsIn = (node: Node | null) => cards(node).flatMap((c) => c.tabs)

/** A row is on screen if anything in it is. */
export const isVisible = (node: Node): boolean => (isRow(node) ? node.children.some(isVisible) : !node.hidden && !node.away)

export const findCard = (root: Node | null, panel: PanelId) => cards(root).find((c) => c.tabs.includes(panel))

/** The panel a drag is about: the one dragged, or the front tab of the card; none for a group. */
export function draggedPanel(root: Node | null, source: DragSource): PanelId | undefined {
  if ('panel' in source) return source.panel
  if ('card' in source) return cards(root).find((c) => c.id === source.card)?.front
  return undefined
}

/** Every group in the tree. */
export function groups(node: Node | null): Row[] {
  if (!node || !isRow(node)) return []
  return [...(node.group ? [node] : []), ...node.children.flatMap(groups)]
}

/** The group a node is in (or is), if any. Groups don't nest, so there is at most one. */
export function groupOf(root: Node | null, id: string): Row | undefined {
  return groups(root).find((g) => g.id === id || !!findNode(g, id))
}

/** `node`, or the group it's in: where something goes that must stay out of the group. */
export function outsideGroup(root: Node | null, node: Node): Node {
  return groupOf(root, node.id) ?? node
}

/** Is the node with this id the node itself or somewhere inside it? */
export const holds = (node: Node, id: string) => !!findNode(node, id)

export function findNode(root: Node | null, id: string): Node | undefined {
  if (!root || root.id === id) return root ?? undefined
  if (!isRow(root)) return undefined
  for (const child of root.children) {
    const found = findNode(child, id)
    if (found) return found
  }
  return undefined
}

export function parentOf(root: Node | null, id: string): Row | undefined {
  if (!root || !isRow(root)) return undefined
  if (root.children.some((c) => c.id === id)) return root
  for (const child of root.children) {
    const found = parentOf(child, id)
    if (found) return found
  }
  return undefined
}

/** The smallest node holding all of these panels (those that are in the tree). */
export function nodeAround(root: Node | null, panels: PanelId[]): Node | undefined {
  const present = panels.filter((p) => findCard(root, p))
  if (!root || !present.length) return undefined
  const inner = isRow(root) ? root.children.find((c) => present.every((p) => findCard(c, p))) : undefined
  return inner ? nodeAround(inner, present) : root
}

export const weightOf = (node: Sized) => node.weight ?? 1
const sum = (numbers: number[]) => numbers.reduce((total, n) => total + n, 0)

export const sizeOf = ({ weight, px }: Sized): Sized => (px !== undefined ? { px } : weight !== undefined ? { weight } : {})

export function setSize(node: Sized, size: Sized) {
  delete node.weight
  delete node.px
  Object.assign(node, sizeOf(size))
}

/** The size to give something joining `siblings`, so it gets what it asked for and they keep their proportions. */
export function sizeAmong(siblings: Node[], size?: Size): Sized {
  if (size && 'px' in size) return { px: size.px }
  const flexible = siblings.filter((n) => n.px === undefined)
  const shown = flexible.filter(isVisible)
  const counted = shown.length ? shown : flexible
  const total = sum(counted.map(weightOf))
  if (!total) return { weight: 1 }
  // No share asked for: an equal one.
  const share = Math.min(0.95, Math.max(0.05, size?.share ?? 1 / (counted.length + 1)))
  return { weight: (total * share) / (1 - share) }
}

/**
 * Tidy a tree after something was taken out or put in: empty rows go, a row with one child
 * is replaced by it, and a row directly inside a row running the same way is merged into it.
 */
export function normalize(node: Node | null, insideGroup = false): Node | null {
  if (!node) return null
  if (!isRow(node)) {
    if (!node.tabs.length) return null
    if (!node.tabs.includes(node.front)) node.front = node.tabs[0]
    return node
  }
  if (insideGroup) delete node.group // groups don't nest
  node.children = node.children.flatMap((child) => {
    const tidy = normalize(child, insideGroup || !!node.group)
    if (!tidy) return []
    // A group keeps its own row; anything else running the same way joins its parent.
    return isRow(tidy) && !tidy.group && tidy.direction === node.direction ? merged(tidy) : [tidy]
  })
  if (node.children.length > 1) return node
  const only = node.children[0]
  if (only) setSize(only, node) // it takes the row's place, and so its size
  return only ?? null
}

/** The children of a row that's being merged into its parent, sized to take up what it did. */
function merged(inner: Row): Node[] {
  const flexible = inner.children.filter((c) => c.px === undefined)
  const total = sum(flexible.map(weightOf))
  for (const child of flexible) {
    const part = weightOf(child) / total
    setSize(child, inner.px !== undefined ? { px: inner.px * part } : { weight: weightOf(inner) * part })
  }
  return inner.children
}

/** Take a node (and everything in it) out. */
export function without(root: Node, id: string): Node | null {
  if (root.id === id) return null
  const parent = parentOf(root, id)
  if (parent) parent.children = parent.children.filter((c) => c.id !== id)
  return normalize(root)
}

/**
 * Put `added` next to `at`, wrapping the two in a new row if its parent runs the other
 * way. `sizes` sizes `added` among its new siblings; `atSize` is what `at` should take in
 * a new row.
 */
function placeBeside(root: Node, at: Node, added: Node, side: Side, sizes: (siblings: Node[]) => void, atSize?: Sized): Node {
  const direction = directionOf(side)
  const parent = parentOf(root, at.id)
  if (parent?.direction === direction) {
    sizes(parent.children)
    parent.children.splice(parent.children.indexOf(at) + (comesFirst(side) ? 0 : 1), 0, added)
    return root
  }
  const wrapper = row(direction, [], parent ? sizeOf(at) : {})
  // A card alone in the dock keeps the size it asked for when it got there.
  setSize(at, atSize ?? (parent || at.px === undefined ? { weight: 1 } : { px: at.px }))
  sizes([at])
  wrapper.children = comesFirst(side) ? [added, at] : [at, added]
  if (!parent) return wrapper
  parent.children[parent.children.indexOf(at)] = wrapper
  return root
}

/**
 * Put `added` into the tree on one side of the node `target`, or along that edge of the
 * whole tree. Returns the new root. The others keep their proportions. `targetSize` is
 * what the target takes if the two get a new row of their own.
 */
export function insert(root: Node | null, added: Node, side: Side, target?: string, size?: Size, targetSize?: Sized): Node {
  if (!root) {
    setSize(added, sizeAmong([], size))
    return added
  }
  const at = (target && findNode(root, target)) || root
  // Along the edge of a row that already runs this way: one more child in it. (Not a group:
  // that is one thing, so what's added goes beside it.)
  if (isRow(at) && !at.group && at.direction === directionOf(side)) {
    setSize(added, sizeAmong(at.children, size))
    if (comesFirst(side)) at.children.unshift(added)
    else at.children.push(added)
    return root
  }
  return placeBeside(root, at, added, side, (siblings) => setSize(added, sizeAmong(siblings, size)), targetSize)
}

/** Put `added` on one side of a card or group, the two taking half of its room each. */
function halve(root: Node, target: Node, added: Node, side: Side): Node {
  const parent = parentOf(root, target.id)
  if (parent?.direction !== directionOf(side)) return placeBeside(root, target, added, side, () => setSize(added, { weight: 1 }))
  const half: Sized = target.px !== undefined ? { px: target.px / 2 } : { weight: weightOf(target) / 2 }
  setSize(target, half)
  return placeBeside(root, target, added, side, () => setSize(added, half))
}

/**
 * Put `added` on one side of `target`, in a group: the one `target` is in, which takes
 * `added` in, or a new one called `name` that the two make together.
 */
function joinGroup(root: Node, target: Card, added: Node, side: Side, name: string): Node {
  if (groupOf(root, target.id)) return halve(root, target, added, side)
  const parent = parentOf(root, target.id)
  const wrapper = row(directionOf(side), comesFirst(side) ? [added, target] : [target, added], parent ? sizeOf(target) : {})
  wrapper.group = { name }
  setSize(target, { weight: 1 })
  setSize(added, { weight: 1 })
  if (!parent) return wrapper
  parent.children[parent.children.indexOf(target)] = wrapper
  return root
}

/** Move a whole group somewhere else (`next` is a copy, changed here). */
function moveGroup(next: Node, from: Node, target: DropTarget): Node | null {
  if (!isRow(from) || !from.group || next === from) return null
  // A group goes on a side of something, or along an edge; it isn't a tab, and it doesn't join a group.
  if (target.to === 'tab' || target.to === 'group') return null
  let to: Node | undefined
  if (target.to === 'beside') {
    const found = findNode(next, target.card)
    // Next to a card in another group means next to that group, as groups don't nest.
    to = found && outsideGroup(next, found)
    if (!to || holds(from, to.id)) return null
  }
  const rest = without(next, from.id)
  if (!rest) return null
  if (target.to === 'beside') {
    const at = findNode(rest, to!.id)
    return at ? normalize(halve(rest, at, from, target.side)) : null
  }
  return normalize(insert(rest, from, target.side, undefined, target.size))
}

/**
 * Move a panel, a card or a group somewhere else. Returns the new tree (the one given isn't
 * changed), or null if the move would change nothing.
 */
export function move(root: Node | null, source: DragSource, target: DropTarget): Node | null {
  if (!root) return null
  let next: Node = structuredClone(root)
  if ('group' in source) return moveGroup(next, findNode(next, source.group) as Node, target)
  const found = 'card' in source ? findNode(next, source.card) : findCard(next, source.panel)
  if (!found || isRow(found)) return null
  const from: Card = found
  const tabs = 'card' in source ? [...from.tabs] : [source.panel]
  const whole = tabs.length === from.tabs.length
  const front = 'card' in source ? from.front : source.panel
  const to = target.to === 'edge' ? undefined : findNode(next, target.card)
  // A card can go beside a group as a whole; everything else needs a card to go on or by.
  if (target.to !== 'edge' && (!to || (isRow(to) && !(target.to === 'beside' && to.group)))) return null
  // Beside its own group, when taking it out would leave the group one card (and so no group).
  if (to && isRow(to) && holds(to, from.id) && cards(to).length <= 2) return null

  const takeTabs = () => {
    from.tabs = from.tabs.filter((t) => !tabs.includes(t))
  }

  if (target.to === 'tab') {
    const onto = to as Card
    if (onto === from) {
      // Reordering the tabs of one card. `index` counts with the moved tab still there.
      if (whole) return null
      const was = from.tabs.indexOf(front)
      const wanted = target.index ?? from.tabs.length
      const index = wanted > was ? wanted - 1 : wanted
      if (index === was) return null
      takeTabs()
      from.tabs.splice(index, 0, front)
      from.front = front
      return next
    }
    takeTabs()
    onto.tabs.splice(target.index ?? onto.tabs.length, 0, ...tabs)
    onto.front = front
    delete onto.hidden
    return normalize(next)
  }

  // A new place. A card moving whole is moved itself; some of its tabs get a new card.
  if (whole && (to === from || next === from)) return null
  const moving = whole ? from : card(tabs, { front })
  // Moving within a group: if taking the card out leaves one card, the group dissolves, so
  // remember it and make it again around the two once the card is put back.
  const shared = to && !isRow(to) ? groupOf(next, from.id) : undefined
  const sharedName = shared && holds(shared, to!.id) ? shared.group!.name : undefined
  if (whole) next = without(next, from.id)!
  else takeTabs()
  from.front = from.tabs.includes(from.front) ? from.front : from.tabs[0]
  delete moving.hidden
  if (target.to === 'edge') return normalize(insert(next, moving, target.side, undefined, target.size))
  // Taking the card out may have dissolved the group it was beside.
  const at = findNode(next, to!.id)
  if (!at) return null
  if (target.to === 'group') return normalize(joinGroup(next, at as Card, moving, target.side, target.name ?? 'Group'))
  if (sharedName !== undefined && !isRow(at) && !groupOf(next, at.id)) return normalize(joinGroup(next, at, moving, target.side, sharedName))
  return normalize(halve(next, at, moving, target.side))
}
