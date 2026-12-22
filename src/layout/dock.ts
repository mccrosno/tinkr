// Tinkr's docking layout: the built-in presets and the rules for showing, hiding, closing
// and moving panels. `Dock` holds the arrangement (a tree, tree.ts) behind two faces: the
// small `DockHost` interface the layout store uses (unit-tested with a fake), and what
// DockLayout.vue needs to draw it and handle dragging. It never touches the page.
//
// Panels come from the plugin registry (the built-in ones are plugins too): the dock
// asks it for a panel's default location (`PanelInfo`).
//
// One card can be full screen: it fills the dock and covers the others. The arrangement
// underneath doesn't change, and this isn't saved. It ends when something else asks to be
// seen (a panel shown or moved, a card resized, another layout) or the card goes away.
//
// A panel that is floating (layout/floats.ts) is "away": it keeps its place in the tree,
// so docking it puts it back, but it isn't drawn on its card meanwhile (`setAway`).
//
// Two ways for a panel to leave the screen:
// - Hiding hides its whole card, so it comes back in the same place and size.
// - Closing takes the one panel out of the layout. Where it was is recorded first
//   (`Place`, saved with the layout), so it comes back there.

import type { PanelLocation } from '../plugins/api'
import { DEFAULT_GAP } from './gap'
import { applyLengths, arrange, dragLengths, GROUP_INSETS, minLength, visibleChildren, type Box, type GroupInsets, type GroupStyle, type Sash } from './geometry'
import { readLayout, writeLayout, type Place } from './saved'
import {
  card,
  cards,
  draggedPanel,
  findCard,
  findNode,
  groupOf,
  groups,
  insert,
  isRow,
  isVisible,
  move,
  nodeAround,
  normalize,
  outsideGroup,
  panelsIn,
  parentOf,
  row,
  setSize,
  sizeOf,
  weightOf,
  type Card,
  type DragSource,
  type DropTarget,
  type Node,
  type PanelId,
  type Side,
  type Size,
  type Sized,
} from './tree'

/** A panel's id: a built-in one below, or "<plugin>.<id>". */
export type { PanelId }

/** The built-in panels the presets are made of. */
export const BUILT_IN_PANELS = ['chats', 'files', 'chat', 'editor', 'terminal'] as const

/** What the dock needs to know about a panel. */
export interface PanelInfo {
  location: PanelLocation
}

/** The built-in presets. Their ids are stable: saved arrangements are stored under them. */
export const BUILT_IN_PRESETS = [
  { id: 'agent', name: 'Agent' },
  { id: 'editor', name: 'Editor' },
] as const

export type BuiltInPresetId = (typeof BUILT_IN_PRESETS)[number]['id']

/** Which half of its card a panel splits off into. */
export type SplitSide = Side
/** An outer edge of the whole dock. */
export type DockEdge = 'left' | 'right' | 'bottom'

/** What the layout store needs from the dock. */
export interface DockHost {
  /** Make a panel visible and (by default) its card's front tab. A closed one comes back to its last place. */
  show(id: PanelId, options?: { activate?: boolean }): void
  /** Hide the panel's card, keeping its place and size. */
  hide(id: PanelId): void
  /**
   * Put panels away without taking others with them: a card holding only these is
   * hidden; one holding other panels too just has these closed.
   */
  retract(ids: PanelId[]): void
  /**
   * The panel has nothing to show, or its shortcut hid it: if it's the one in front,
   * hide its card. A card with the chat on it stays, and just the panel is closed. A
   * background tab is left alone.
   */
  putAway(id: PanelId): void
  /** Take a panel out of the layout, remembering where it was. */
  close(id: PanelId): void
  /** Move a panel out of its card into a new one on that side of it. */
  split(id: PanelId, side: SplitSide): void
  /** Move a panel into a new card along an edge of the dock. */
  toEdge(id: PanelId, edge: DockEdge): void
  /** Switch the card a panel is on between keeping its length and sharing the room. */
  toggleKeepSize(id: PanelId): void
  /**
   * Put the card `id` is on and the card `other` is on in a group, `id`'s on `side` of
   * `other`'s. If `other` is already in a group, `id`'s card joins it. False if that changes nothing.
   */
  groupWith(id: PanelId, other: PanelId, side?: Side): boolean
  /** Move the card `id` is on out of its group, to the right of it (or below it). False if it isn't in one. */
  leaveGroup(id: PanelId): boolean
  /** Take a group apart: its cards stay where they are, but are no longer one thing. */
  ungroup(groupId: string): void
  renameGroup(groupId: string, name: string): void
  /** Hide every card in a group. Showing any panel of it brings the whole group back. */
  hideGroup(groupId: string): void
  /** Switch a group between keeping its length and sharing the room. */
  toggleKeepGroup(groupId: string): void
  /** The id of the group a panel is in, if it is in one. */
  groupOfPanel(id: PanelId): string | null
  /** Make a panel's card fill the dock (with that panel in front), or put it back. */
  toggleFullScreen(id: PanelId): void
  /** Move a panel or card, as dragging does. False if that would change nothing. */
  drop(source: DragSource, target: DropTarget): boolean
  /**
   * Make the card a panel is on `length` px wide or tall (by default, along its row),
   * as far as its neighbors allow. Returns the length it ends up with; null if there's
   * nothing to resize against.
   */
  resizePanel(id: PanelId, length: number, axis?: Axis): number | null
  /**
   * A second dock of the same kind and size that isn't on screen, to arrange what a chat
   * that isn't on screen sees without touching the one that is.
   */
  spawn(): DockHost
  /** The cards and where they are. */
  view(): DockView
  /** Visible and the front tab of its card. */
  isShown(id: PanelId): boolean
  /** Shown, and not covered by a full screen card. */
  isOnScreen(id: PanelId): boolean
  /** The panels that are floating, so aren't drawn on their cards. */
  setAway(ids: PanelId[]): void
  /** In the layout and on a visible card (it may be a background tab). */
  isVisible(id: PanelId): boolean
  /** The ids of the panels in the layout. */
  panelIds(): PanelId[]
  /** The front panel of the card last worked in, if that card is on screen. */
  activePanel(): PanelId | null
  /** The arrangement as JSON (saved.ts), to save. */
  snapshot(): unknown
  /** Load a saved arrangement. Returns false if it isn't one (nothing changes then). */
  restore(saved: unknown): boolean
  /** Lay out a built-in preset from scratch. */
  build(preset: BuiltInPresetId): void
  /** Which built-in preset's shape decides where a never-placed panel is added (custom presets use Agent's). */
  setHomeRules(preset: BuiltInPresetId): void
  /** Called after anything changes: a drag, a resize, a panel shown, hidden or closed. */
  onChange(listener: () => void): () => void
}

/** A group as it's drawn: a frame and a title strip around its cards. */
export interface GroupView {
  id: string
  name: string
  /** The whole frame; the title strip is its top `GROUP_HEADER` px. */
  box: Box
  /** The panels in it, front tabs first, in the order they're laid out. */
  panels: PanelId[]
  /** Whether the group keeps its length along its row; null if it isn't in one. */
  keep: { axis: 'width' | 'height'; on: boolean } | null
}

/** A card as it's drawn. */
export interface CardView {
  id: string
  /** The group it's in, if it is in one. */
  group: string | null
  tabs: PanelId[]
  front: PanelId
  hidden: boolean
  /** It fills the dock. */
  fullScreen: boolean
  /** Another card is full screen, so this one isn't drawn. */
  covered: boolean
  box: Box
  /** Whether the card keeps its length along its row; null if it isn't in one. */
  keep: { axis: 'width' | 'height'; on: boolean } | null
}

export type Axis = 'width' | 'height'

export interface DockView {
  cards: CardView[]
  groups: GroupView[]
  sashes: Sash[]
  /** Room made above the top-left card for the labelled side bar; absent when there is none. */
  head?: Box
}

/** The labelled side bar only goes above a card this narrow, in a dock this wide. */
const HEAD_MAX_WIDTH = 380
const HEAD_MIN_AREA = 700
/** The least height left to the card under it. */
const HEAD_MIN_CARD = 220

/** Default lengths (px). */
const SIDEBAR_WIDTH = 240
const RIGHT_WIDTH = 360
const BOTTOM_HEIGHT = 260
const CHAT_WIDTH_IN_EDITOR_PRESET = 420
/** The part of the shared room the editor asks for. */
const EDITOR_SHARE = 0.5

const NOWHERE: Box = { x: 0, y: 0, width: 0, height: 0 }

/** The other sidebar panel (Chats and Files share a card by default). */
const sibling = (id: 'chats' | 'files') => (id === 'chats' ? 'files' : 'chats')

/** Where to put a panel: on a card as a tab, or on a side of a node (none = the dock's edge). */
type Spot = { tab: Card } | { side: Side; target?: Node; size?: Size; targetSize?: Sized }

export class Dock implements DockHost {
  private root: Node | null = null
  /** Where each closed panel was. Saved with the layout. */
  private places = new Map<PanelId, Place>()
  /** The card last worked in. */
  private active: string | null = null
  /** The card that is full screen, if one is. */
  private full: string | null = null
  /** The panels floating over the dock. */
  private away = new Set<PanelId>()
  /** Which built-in preset's rules decide where a never-placed panel is added. */
  private homeRules: BuiltInPresetId = 'agent'
  /** The size of the area the dock fills. */
  private area = { width: 0, height: 0 }
  private listeners = new Set<() => void>()

  /**
   * `info` is the registry's view of a panel; undefined = not registered (yet). `gap`
   * is the space between cards in px (the theme's, so it can change).
   */
  constructor(
    private info: (id: PanelId) => PanelInfo | undefined,
    private gap: () => number = () => DEFAULT_GAP,
    /** The height the labelled side bar wants above the Chats or Files card; 0 = none. */
    private headHeight: () => number = () => 0,
    /** How groups are drawn, which decides the room their frames take. */
    private groupStyle: () => GroupStyle = () => 'frame',
  ) {}

  /** The room a group's frame takes, in the style chosen. */
  insets(): GroupInsets {
    return GROUP_INSETS[this.groupStyle()]
  }

  setHomeRules(preset: BuiltInPresetId) {
    this.homeRules = preset
  }

  onChange(listener: () => void) {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  private changed() {
    this.markAway()
    // The full screen card was hidden or closed.
    if (this.full && !cards(this.root).some((c) => c.id === this.full && !c.hidden && !c.away)) this.full = null
    for (const listener of this.listeners) listener()
  }

  // --- Floating panels ---------------------------------------------------------

  setAway(ids: PanelId[]) {
    if (ids.length === this.away.size && ids.every((id) => this.away.has(id))) return
    this.away = new Set(ids)
    this.changed()
  }

  private markAway() {
    for (const c of cards(this.root)) {
      if (c.tabs.length && c.tabs.every((tab) => this.away.has(tab))) c.away = true
      else delete c.away
    }
  }

  /** The tabs drawn on a card, and the one in front of them. */
  private tabsOf(c: Card) {
    const tabs = c.tabs.filter((tab) => !this.away.has(tab))
    return { tabs, front: tabs.includes(c.front) ? c.front : tabs[0] }
  }

  // --- Drawing ----------------------------------------------------------------

  setArea(width: number, height: number) {
    this.area = { width, height }
  }

  spawn(): DockHost {
    const copy = new Dock(this.info, this.gap, this.headHeight, this.groupStyle)
    copy.setArea(this.area.width, this.area.height)
    return copy
  }

  private geometry(root = this.root) {
    return arrange(root, this.area.width, this.area.height, this.gap(), this.insets())
  }

  view(): DockView {
    const { boxes, sashes } = this.geometry()
    const drawn = cards(this.root).filter((c) => !c.away)
    const views = drawn.map((c): CardView => {
      const parent = parentOf(this.root, c.id)
      return {
        id: c.id,
        group: groupOf(this.root, c.id)?.id ?? null,
        ...this.tabsOf(c),
        hidden: !!c.hidden,
        fullScreen: c.id === this.full,
        covered: !!this.full && c.id !== this.full,
        box: c.id === this.full ? { x: 0, y: 0, ...this.area } : (boxes.get(c.id) ?? NOWHERE),
        keep: parent ? { axis: parent.direction === 'row' ? 'width' : 'height', on: c.px !== undefined } : null,
      }
    })
    // A group is drawn while any of its cards is; none under a full screen card.
    const framed = this.full ? [] : groups(this.root).filter((g) => boxes.has(g.id))
    const frames = framed.map((g): GroupView => {
      const parent = parentOf(this.root, g.id)
      return {
        id: g.id,
        name: g.group!.name,
        box: boxes.get(g.id)!,
        panels: cards(g).flatMap((c) => this.tabsOf(c).tabs),
        keep: parent ? { axis: parent.direction === 'row' ? 'width' : 'height', on: g.px !== undefined } : null,
      }
    })
    return { cards: views, groups: frames, sashes: this.full ? [] : sashes, head: this.makeHead(views) }
  }

  /**
   * Shorten the top-left card from the top and return the room that frees. Its bottom
   * edge stays put, so the sashes and saved sizes are the same with or without it. Only
   * a narrow card holding Chats or Files qualifies: anything else isn't a side bar.
   */
  private makeHead(views: CardView[]): Box | undefined {
    const wanted = this.headHeight()
    if (!wanted || this.full || this.area.width < HEAD_MIN_AREA) return
    const card = views.find((c) => !c.hidden && c.box.x === 0 && c.box.y === 0 && c.box.width > 0)
    if (!card || card.box.width > HEAD_MAX_WIDTH || !card.tabs.some((t) => t === 'chats' || t === 'files')) return
    const gap = this.gap()
    // All of it or none: a cut-off side bar would scroll, and the icon rail fits better.
    const height = wanted
    if (card.box.height - gap - height < HEAD_MIN_CARD) return
    const head = { x: 0, y: 0, width: card.box.width, height }
    card.box = { ...card.box, y: height + gap, height: card.box.height - height - gap }
    return head
  }

  // --- Showing and hiding -------------------------------------------------------

  private card(id: PanelId) {
    return findCard(this.root, id)
  }

  /** Does the panel belong along the bottom (so its height is what matters)? */
  private isBottom(id: PanelId) {
    return id === 'terminal' || this.info(id)?.location === 'bottom'
  }

  /** The room a panel asks for when it gets a card of its own. */
  private defaultSize(id: PanelId): Size | undefined {
    if (this.isBottom(id)) return { px: BOTTOM_HEIGHT }
    if (id === 'editor') return { share: EDITOR_SHARE }
    const location = this.info(id)?.location
    if (location === 'center') return undefined // an equal share
    return { px: location === 'right' ? RIGHT_WIDTH : SIDEBAR_WIDTH }
  }

  /** The room a panel asks for when it's moved to an edge of the dock. */
  private sizeAtEdge(id: PanelId, side: Side): Size {
    if (side === 'top' || side === 'bottom') return { px: BOTTOM_HEIGHT }
    if (id === 'editor') return { share: EDITOR_SHARE }
    return { px: side === 'left' ? SIDEBAR_WIDTH : RIGHT_WIDTH }
  }

  /** Where a closed panel goes back to, if what it was next to is still there. */
  private lastPlace(id: PanelId): Spot | null {
    const place = this.places.get(id)
    if (!place) return null
    for (const mate of place.mates) {
      const found = this.card(mate)
      if (found) return { tab: found }
    }
    if (!place.side) return null
    const target = nodeAround(this.root, place.beside ?? [])
    if (place.beside?.length && !target) return null
    return { side: place.side, target, size: place.size ?? this.defaultSize(id), targetSize: place.besideSize }
  }

  /**
   * Where a panel goes when it has no last place: next to a panel that is in the
   * layout, following the current preset's shape.
   */
  private home(id: PanelId): Spot {
    const size = this.defaultSize(id)
    const edge = (side: Side): Spot => ({ side, size })
    // A panel that has never been placed goes beside a group, not into it (nobody asked for it there).
    const beside = (panel: PanelId, side: Side): Spot => {
      const found = this.card(panel)
      return { side, target: found && outsideGroup(this.root, found), size }
    }
    const tabOn = (panel: PanelId): Spot => ({ tab: this.card(panel)! })
    const has = (panel: PanelId) => !!this.card(panel)
    const editorPreset = this.homeRules === 'editor'
    if (id === 'chat') return has('editor') ? beside('editor', editorPreset ? 'right' : 'left') : edge('right')
    if (id === 'chats' || id === 'files') return has(sibling(id)) ? tabOn(sibling(id)) : edge('left')
    if (id === 'editor') return has('chat') ? beside('chat', editorPreset ? 'left' : 'right') : edge('right')
    // Under the editor in the Editor preset, else along the whole bottom.
    if (id === 'terminal') return editorPreset && has('editor') ? beside('editor', 'bottom') : edge('bottom')
    // A plugin's panel: by its declared location, next to the built-in panel that lives there.
    switch (this.info(id)?.location ?? 'right') {
      case 'left':
        return has('files') ? tabOn('files') : edge('left')
      case 'bottom':
        return has('terminal') ? tabOn('terminal') : edge('bottom')
      case 'center':
        return has('chat') ? tabOn('chat') : edge('right')
      default:
        return has('chat') ? beside('chat', 'right') : edge('right')
    }
  }

  show(id: PanelId, { activate = true } = {}) {
    let on = this.card(id)
    if (on) {
      if (activate) on.front = id
    } else {
      const spot = this.lastPlace(id) ?? this.home(id)
      if ('tab' in spot) {
        on = spot.tab
        on.tabs.push(id)
        if (activate) on.front = id
      } else {
        on = card([id])
        this.root = normalize(insert(this.root, on, spot.side, spot.target?.id, spot.size, spot.targetSize))
      }
      this.places.delete(id)
    }
    // Every card of its group is hidden (the group was): the whole group comes back, not one card.
    const group = groupOf(this.root, on.id)
    if (group && cards(group).every((c) => c.hidden)) for (const c of cards(group)) delete c.hidden
    delete on.hidden
    if (on.id !== this.full) this.full = null
    if (activate || !this.active) this.active = on.id
    this.changed()
  }

  hide(id: PanelId) {
    const on = this.card(id)
    if (!on) return
    on.hidden = true
    this.changed()
  }

  retract(ids: PanelId[]) {
    for (const id of ids) {
      const on = this.card(id)
      if (!on || on.hidden) continue
      if (on.tabs.every((tab) => ids.includes(tab))) this.hide(id)
      else this.close(id)
    }
  }

  putAway(id: PanelId) {
    if (!this.isShown(id)) return
    if (id !== 'chat' && this.card(id)!.tabs.includes('chat')) this.close(id)
    else this.hide(id)
  }

  // --- Closing and moving --------------------------------------------------------

  /** Describe where a panel is, for `lastPlace`; null if it's the only thing in the dock. */
  private placeOf(id: PanelId, on: Card): Place | null {
    const mates = on.tabs.filter((tab) => tab !== id)
    const parent = parentOf(this.root, on.id)
    if (!parent) return mates.length ? { mates } : null
    const index = parent.children.indexOf(on)
    // It's put back after the neighbor before it, or before the one after it.
    const after = index > 0
    const neighbor = parent.children[after ? index - 1 : 1]
    const side: Side = parent.direction === 'row' ? (after ? 'right' : 'left') : after ? 'bottom' : 'top'
    const flexible = parent.children.filter((c) => c.px === undefined && (c === on || isVisible(c)))
    const size: Size = on.px !== undefined ? { px: on.px } : { share: weightOf(on) / flexible.reduce((total, c) => total + weightOf(c), 0) }
    // With one neighbor, closing this card takes their row away, and the neighbor's size in it.
    const alone = !mates.length && parent.children.length === 2
    return { mates, side, beside: panelsIn(neighbor), size, ...(alone ? { besideSize: sizeOf(neighbor) } : {}) }
  }

  close(id: PanelId) {
    const on = this.card(id)
    if (!on) return
    const place = this.placeOf(id, on)
    if (place) this.places.set(id, place)
    const index = on.tabs.indexOf(id)
    on.tabs.splice(index, 1)
    if (on.front === id) on.front = on.tabs[Math.min(index, on.tabs.length - 1)]
    this.root = normalize(this.root)
    if (this.active && !findNode(this.root, this.active)) this.active = cards(this.root).find((c) => !c.hidden)?.id ?? null
    this.changed()
  }

  /** The move a drop would make, with the room an edge drop asks for filled in. */
  private moved(source: DragSource, target: DropTarget) {
    const inGroup = 'group' in source ? panelsIn(findNode(this.root, source.group) ?? null) : []
    const panel = draggedPanel(this.root, source) ?? inGroup[0]
    if (panel === undefined) return null
    const sized = target.to === 'edge' && !target.size ? { ...target, size: this.sizeAtEdge(panel, target.side) } : target
    const to = sized.to === 'group' && !sized.name ? { ...sized, name: this.nextGroupName() } : sized
    // A panel that isn't in the dock (dragged in from the rail) starts as a hidden card of
    // its own, which the move then puts in place.
    const from = 'panel' in source && !findCard(this.root, panel) ? normalize(insert(structuredClone(this.root), card([panel], { hidden: true }), 'right')) : this.root
    const root = move(from, source, to)
    // Whatever was moved, and the panels whose last place no longer counts.
    return root && { root, panel, moved: inGroup.length ? inGroup : [panel], node: 'group' in source ? source.group : findCard(root, panel)!.id }
  }

  /** "Group", or "Group 2", "Group 3"... the first not taken. */
  private nextGroupName() {
    const taken = new Set(groups(this.root).map((g) => g.group!.name))
    for (let n = 1; ; n++) {
      const name = n === 1 ? 'Group' : `Group ${n}`
      if (!taken.has(name)) return name
    }
  }

  /** The box the dragged panel would end up in if dropped there; null if the drop would do nothing. */
  preview(source: DragSource, target: DropTarget): Box | null {
    const result = this.moved(source, target)
    if (!result) return null
    return this.geometry(result.root).boxes.get(result.node) ?? null
  }

  drop(source: DragSource, target: DropTarget) {
    const result = this.moved(source, target)
    if (!result) return false
    this.root = result.root
    for (const panel of result.moved) this.places.delete(panel)
    this.active = findCard(this.root, result.panel)!.id
    if (this.active !== this.full) this.full = null
    this.changed()
    return true
  }

  split(id: PanelId, side: SplitSide) {
    const on = this.card(id)
    // A panel alone on its card has nothing to split off from.
    if (on && on.tabs.length > 1) this.drop({ panel: id }, { to: 'beside', card: on.id, side })
  }

  toEdge(id: PanelId, edge: DockEdge) {
    if (this.card(id)) this.drop({ panel: id }, { to: 'edge', side: edge })
  }

  // --- Sizes ---------------------------------------------------------------------

  /**
   * Start dragging the sash after a row's `index`th visible child. The function returned
   * takes the distance moved since the start.
   */
  resizer(rowId: string, index: number): (delta: number) => void {
    const found = findNode(this.root, rowId)
    if (!found || !isRow(found)) return () => {}
    const children = visibleChildren(found)
    const { boxes } = this.geometry()
    const before = children.map((c) => boxes.get(c.id)![found.direction === 'row' ? 'width' : 'height'])
    const mins = children.map((c) => minLength(c, found.direction, this.gap(), this.insets()))
    const sizes = children.map(sizeOf)
    return (delta) => {
      // Always from the starting sizes, so a drag out and back changes nothing.
      children.forEach((c, i) => setSize(c, sizes[i]))
      const after = dragLengths(before, mins, index, Math.round(delta))
      if (after.some((length, i) => length !== before[i])) applyLengths(children, before, after)
      this.changed()
    }
  }

  /** See `DockHost.resizePanel`. */
  resizePanel(id: PanelId, length: number, axis?: Axis): number | null {
    const on = this.card(id)
    if (!on || on.hidden) return null
    let node: Node = on
    let parent = parentOf(this.root, node.id)
    const direction = axis ? (axis === 'width' ? 'row' : 'column') : parent?.direction
    // A card in a column gets its width from the column, so go up to the first row that
    // runs the right way and has something else on screen to take the room from.
    while (parent && (parent.direction !== direction || visibleChildren(parent).length < 2)) {
      node = parent
      parent = parentOf(this.root, node.id)
    }
    if (!parent) return null
    this.full = null
    const side: Axis = parent.direction === 'row' ? 'width' : 'height'
    const nodeId = node.id
    const measure = () => this.geometry().boxes.get(nodeId)![side]
    // Below its minimum, the cards on its other side would start shrinking too.
    const wanted = Math.max(Math.round(length), minLength(node, parent.direction, this.gap(), this.insets()))
    const children = visibleChildren(parent)
    const index = children.indexOf(node)
    // The sash after it first. The one before it if it's the last, or still short.
    if (index < children.length - 1) this.resizer(parent.id, index)(wanted - measure())
    if (index > 0 && measure() !== wanted) this.resizer(parent.id, index - 1)(measure() - wanted)
    this.changed()
    return measure()
  }

  toggleKeepSize(id: PanelId) {
    const on = this.card(id)
    if (on && !on.hidden) this.toggleKeep(on)
  }

  toggleKeepGroup(groupId: string) {
    const group = groups(this.root).find((g) => g.id === groupId)
    if (group && isVisible(group)) this.toggleKeep(group)
  }

  private toggleKeep(on: Node) {
    const parent = parentOf(this.root, on.id)
    if (!parent) return
    const { boxes } = this.geometry()
    const length = (n: Node) => boxes.get(n.id)![parent.direction === 'row' ? 'width' : 'height']
    if (on.px === undefined) setSize(on, { px: length(on) })
    else {
      // A weight that gives it the length it has now.
      const flexible = visibleChildren(parent).filter((c) => c.px === undefined)
      const weight = flexible.reduce((total, c) => total + weightOf(c), 0)
      const room = flexible.reduce((total, c) => total + length(c), 0)
      setSize(on, { weight: weight && room ? (weight * length(on)) / room : 1 })
    }
    this.changed()
  }

  // --- Groups --------------------------------------------------------------------------

  groupOfPanel(id: PanelId) {
    const on = this.card(id)
    return (on && groupOf(this.root, on.id)?.id) || null
  }

  groupWith(id: PanelId, other: PanelId, side: Side = 'right') {
    const from = this.card(id)
    const to = this.card(other)
    if (!from || !to || from === to) return false
    // Already together in a group.
    const group = groupOf(this.root, from.id)
    if (group && group === groupOf(this.root, to.id)) return false
    return this.drop({ card: from.id }, { to: 'group', card: to.id, side })
  }

  leaveGroup(id: PanelId) {
    const on = this.card(id)
    const group = on && groupOf(this.root, on.id)
    if (!on || !group) return false
    // With two cards left, taking one out is taking the group apart.
    if (cards(group).length <= 2) {
      this.ungroup(group.id)
      return true
    }
    return this.drop({ card: on.id }, { to: 'beside', card: group.id, side: group.direction === 'row' ? 'right' : 'bottom' })
  }

  ungroup(groupId: string) {
    const group = groups(this.root).find((g) => g.id === groupId)
    if (!group) return
    delete group.group
    this.root = normalize(this.root)
    this.changed()
  }

  renameGroup(groupId: string, name: string) {
    const group = groups(this.root).find((g) => g.id === groupId)
    const tidy = name.trim().slice(0, 60)
    if (!group || !tidy || tidy === group.group!.name) return
    group.group!.name = tidy
    this.changed()
  }

  hideGroup(groupId: string) {
    const group = groups(this.root).find((g) => g.id === groupId)
    if (!group) return
    for (const c of cards(group)) c.hidden = true
    this.changed()
  }

  toggleFullScreen(id: PanelId) {
    const on = this.card(id)
    if (!on || on.hidden) return
    on.front = id
    this.active = on.id
    this.full = this.full === on.id ? null : on.id
    this.changed()
  }

  // --- Asking ----------------------------------------------------------------------

  isShown(id: PanelId) {
    const on = this.card(id)
    return !!on && this.isVisible(id) && this.tabsOf(on).front === id
  }

  isOnScreen(id: PanelId) {
    return this.isShown(id) && (!this.full || this.full === this.card(id)!.id)
  }

  isVisible(id: PanelId) {
    const on = this.card(id)
    return !!on && !on.hidden && !this.away.has(id)
  }

  panelIds() {
    return panelsIn(this.root)
  }

  /** The user is working in this card. */
  focus(cardId: string) {
    this.active = cardId
  }

  activePanel() {
    const on = cards(this.root).find((c) => c.id === this.active)
    return on && !on.hidden && !on.away ? this.tabsOf(on).front : null
  }

  // --- Whole layouts ---------------------------------------------------------------

  snapshot() {
    return writeLayout({ root: this.root, places: this.places })
  }

  restore(saved: unknown) {
    const layout = readLayout(saved, this.info)
    if (!layout) return false
    this.keepIds(layout.root)
    this.root = layout.root
    this.places = layout.places
    this.active = null
    this.full = null
    this.changed()
    return true
  }

  /**
   * A card holding the same panels as one on screen keeps its id, so it isn't drawn again:
   * moving a panel's element would reset the scrolling inside it, and switching between
   * chats with layouts of their own happens often.
   */
  private keepIds(next: Node | null) {
    const old = cards(this.root)
    for (const c of cards(next)) {
      const index = old.findIndex((o) => o.tabs.length === c.tabs.length && c.tabs.every((tab) => o.tabs.includes(tab)))
      if (index < 0) continue
      c.id = old[index].id
      old.splice(index, 1)
    }
  }

  build(preset: BuiltInPresetId) {
    this.homeRules = preset
    this.places.clear()
    this.full = null
    const bottom = () => card(['terminal'], { px: BOTTOM_HEIGHT })
    let chat: Card
    let next: Node
    if (preset === 'agent') {
      // [ Chats | Files ] [ Chat ] [ Editor ]
      // [ Terminal, along the bottom        ]
      chat = card(['chat'])
      const sidebar = card(['chats', 'files'], { px: SIDEBAR_WIDTH })
      next = row('column', [row('row', [sidebar, chat, card(['editor'])]), bottom()])
    } else {
      // [ Files | Chats ] [ Editor   ] [ Chat ]
      //                   [ Terminal ]
      chat = card(['chat'], { px: CHAT_WIDTH_IN_EDITOR_PRESET })
      const sidebar = card(['files', 'chats'], { px: SIDEBAR_WIDTH })
      next = row('row', [sidebar, row('column', [card(['editor']), bottom()]), chat])
    }
    this.keepIds(next)
    this.root = next
    this.active = chat.id
    this.changed()
  }
}
