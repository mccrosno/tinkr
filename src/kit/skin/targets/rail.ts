// view:rail: the side bar left of the dock as a skin target. Contract `view:rail@0.1`
// (experimental: it may change in any minor release, docs/design/skins-3.1.0.md §8.4).
//
// The VM is built by `railVM` from plain inputs (src/views/rail/input.ts reads them from the
// stores). It holds what a skin shows: each pinned panel as a button with its title, icon and
// badge, the "+" button, the collapse button, and which of the two forms is drawn. What the
// rail holds that isn't Tinkr's to draw here are ports: the foot's plugin buttons, volume,
// Settings and the agent dot. The "All panels" list is a popup Vue keeps (it opens beside the
// "+" button, which it is given as its anchor), so it has no port.
//
// The rail is also where a panel's tab is dropped to pin it: the root bundle carries
// `data-pin-target`, which the dock looks for under the pointer (layout/drag.ts).
//
// Tinkr's own skin is a template (below), which is also the fallback for any other skin.

import { UI_ICONS } from '../../../builtins/icons'
import { makeBundle, type Bundle, type IconRef } from '../../model/bundle'
import { CONTROL_LABELS, type ControlLabels } from '../../model/items'
import type { Contract, ObjectShape } from '../contract'
import { share } from '../share'
import type { SkinDef, SkinTarget } from '../types'
import { compileTemplate } from '../template/compile'

/** One pinned panel's button. */
export interface RailPinVM {
  /** The bundle's key: "pin:<panel id>". */
  readonly key: string
  /** The panel's id. */
  readonly id: string
  readonly title: string
  /** The panel's icon, or null for one that is an image file (see `letter`). */
  readonly icon: IconRef | null
  /** The title's first letter: what an icon-less button shows. */
  readonly letter: string
  /** Pressing it shows the panel, or hides its card when it's already on screen. */
  readonly button: Bundle
  /** The panel's card is on screen. */
  readonly active: boolean
  /** The panel has nothing to show now (a plugin's panel that is off). */
  readonly disabled: boolean
  /** The panel wants attention: draw a dot. */
  readonly hasBadge: boolean
  /** The dot's attributes (a test id); a skin that draws no dot may leave it out. */
  readonly badge: Bundle
}

export interface RailVM {
  /**
   * Which of `--tk-nav`'s forms is drawn: "stacked" (labelled, a card of its own over the
   * dock) or "rail" (a narrow strip of icons). The token chooses, but stacked also needs room
   * and shows the rail without it, so this is what is on screen. A skin that draws only one
   * form should draw it in both; a variant mechanism for it is a later step (§1.6).
   */
  readonly form: 'stacked' | 'rail'
  /** A tab is being dragged over the rail: it would be pinned if dropped now. */
  readonly dropOver: boolean
  /** data-tk-part=rail, data-pin-target, the stacked form's box. */
  readonly root: Bundle
  readonly pins: readonly RailPinVM[]
  /** "+": opens the list of every panel. */
  readonly add: { readonly button: Bundle; readonly icon: IconRef; readonly open: boolean }
  /** The button that collapses the rail. */
  readonly collapse: { readonly button: Bundle; readonly icon: IconRef }
  /** The foot: the group of buttons at the bottom (a place for them, if the skin has one). */
  readonly foot: Bundle
  readonly labels: ControlLabels
}

export const RAIL_PORTS = ['statusbar', 'volume', 'settings', 'agent'] as const

const icon: ObjectShape['fields'][string] = { kind: 'icon' }
const button = { kind: 'bundle', needs: 'button' } as const

export const railContract: Contract<RailVM> = {
  target: 'view:rail',
  version: '0.1',
  vm: {
    kind: 'object',
    fields: {
      form: { kind: 'enum', values: ['stacked', 'rail'] },
      dropOver: { kind: 'boolean' },
      root: { kind: 'bundle', needs: 'any' },
      pins: {
        kind: 'list',
        of: {
          kind: 'object',
          fields: {
            key: { kind: 'string' },
            id: { kind: 'string' },
            title: { kind: 'string' },
            icon: { kind: 'icon', nullable: true },
            letter: { kind: 'string' },
            button,
            active: { kind: 'boolean' },
            disabled: { kind: 'boolean' },
            hasBadge: { kind: 'boolean' },
            badge: { kind: 'bundle', needs: 'any', required: false },
          },
        },
      },
      add: { kind: 'object', fields: { button, icon, open: { kind: 'boolean' } } },
      collapse: { kind: 'object', fields: { button, icon } },
      foot: { kind: 'bundle', needs: 'any', required: false },
      labels: { kind: 'enum', values: [...CONTROL_LABELS] },
    },
  },
  ports: RAIL_PORTS,
  minSize: ['add.button', 'collapse.button'],
  example: undefined as unknown as RailVM, // set below, once railVM exists
}

// ---- the view-model --------------------------------------------------------------------

/** One pinned panel, as read from the stores. */
export interface RailPinInput {
  id: string
  title: string
  /** SVG path data, or null for a panel with no path icon. */
  iconPath: string | null
  /** The panel can show something now. */
  enabled: boolean
  /** Its card is on screen. */
  shown: boolean
  badge: boolean
}

/** What the rail shows, read from the stores. */
export interface RailInput {
  /** The stacked form's size, once the dock made room for it; null = the icon strip. */
  box: { width: number; height: number } | null
  dropOver: boolean
  pins: readonly RailPinInput[]
  listOpen: boolean
  /** The collapse button's tooltip, with its shortcut. */
  collapseHint: string
  labels: ControlLabels
}

/** What the rail's buttons do. Each reads state when called, so bundles can be kept between VMs. */
export interface RailActions {
  /** Show the panel where it is; hide its card if it's already on screen. */
  press(id: string): void
  /** Open or close the "All panels" list beside the "+" button. */
  toggleList(anchor: HTMLElement): void
  collapse(): void
  /** A press on a pin, which becomes a drag (to reorder the pins, or into the dock) if the pointer moves. */
  grab(e: PointerEvent, id: string): void
}

const ref = (d: string, name: string): IconRef => Object.freeze({ d, name })

/** The stacked form's place: one gap in from the window's left (App.vue) and the dock's own top. */
export function railBox(box: { width: number; height: number }): string {
  return `left: var(--tk-gap); top: 0px; width: ${box.width}px; height: ${box.height}px`
}

/** A pin's tooltip: a panel with nothing to show says so. */
export const pinTitle = (title: string, enabled: boolean) => (enabled ? title : `${title} (nothing to show)`)

/** A pin's name: a panel that wants attention says so. */
export const pinLabel = (title: string, badge: boolean) => (badge ? `${title}, needs attention` : title)

export function railVM(input: RailInput, act: RailActions, prev?: RailVM | null): RailVM {
  const stacked = input.box !== null
  const next: RailVM = {
    form: stacked ? 'stacked' : 'rail',
    dropOver: input.dropOver,
    root: makeBundle(
      'root',
      { 'data-tk-part': 'rail', 'data-tk-state': stacked ? 'stacked' : null, 'data-pin-target': '', 'aria-label': 'Pinned panels', style: input.box ? railBox(input.box) : null },
    ),
    pins: input.pins.map((p) => ({
      key: `pin:${p.id}`,
      id: p.id,
      title: p.title,
      icon: p.iconPath === null ? null : Object.freeze({ d: p.iconPath }),
      letter: ([...p.title.trim()][0] ?? '?').toUpperCase(),
      button: makeBundle(
        `pin:${p.id}`,
        {
          'aria-label': pinLabel(p.title, p.badge),
          title: pinTitle(p.title, p.enabled),
          'aria-pressed': String(p.shown),
          'aria-disabled': String(!p.enabled && !p.shown),
          'data-pin': p.id,
          'data-tk-part': 'rail.button',
          'data-tk-panel': p.id,
          'data-tk-state': p.shown ? 'active' : null,
        },
        { click: () => act.press(p.id), pointerdown: (e) => act.grab(e as PointerEvent, p.id) },
        { needs: 'button' },
      ),
      active: p.shown,
      disabled: !p.enabled && !p.shown,
      hasBadge: p.badge,
      badge: makeBundle(`badge:${p.id}`, { 'data-testid': 'rail-badge' }, {}, { required: false }),
    })),
    add: {
      button: makeBundle(
        'add',
        { 'aria-label': 'All panels', title: 'All panels', 'aria-haspopup': 'dialog', 'aria-expanded': String(input.listOpen), 'data-testid': 'all-panels' },
        { click: (_e, el) => act.toggleList(el) },
        { needs: 'button' },
      ),
      icon: ref(UI_ICONS.plus, 'plus'),
      open: input.listOpen,
    },
    collapse: {
      button: makeBundle(
        'collapse',
        { 'aria-label': 'Collapse the side bar', title: input.collapseHint, 'data-testid': 'rail-collapse' },
        { click: () => act.collapse() },
        { needs: 'button' },
      ),
      icon: ref(UI_ICONS.collapseLeft, 'collapse-left'),
    },
    foot: makeBundle('foot', {}, {}, { required: false }),
    labels: input.labels,
  }
  return share(prev, next)
}

const inert: RailActions = { press() {}, toggleList() {}, collapse() {}, grab() {} }

const PANELS = {
  chat: { title: 'Chat', iconPath: 'M21 12a8 8 0 0 1-11.5 7.2L4 20.5l1.4-4.8A8 8 0 1 1 21 12z' },
  files: { title: 'Files', iconPath: 'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z' },
  editor: { title: 'Editor', iconPath: 'M8 7l-5 5 5 5M16 7l5 5-5 5' },
  terminal: { title: 'Terminal', iconPath: 'M4 5h16v14H4zM7 9l3 3-3 3M12 15h5' },
  console: { title: 'Console', iconPath: 'M12 4l9 16H3zM12 10v4M12 17v.01' },
} as const

const pin = (id: keyof typeof PANELS, over: Partial<RailPinInput> = {}): RailPinInput => ({ id, ...PANELS[id], enabled: true, shown: false, badge: false, ...over })

export const RAIL_EXAMPLE_INPUT: RailInput = {
  box: null,
  dropOver: false,
  pins: [pin('chat', { shown: true }), pin('files'), pin('editor'), pin('terminal'), pin('console', { badge: true })],
  listOpen: false,
  collapseHint: 'Collapse the side bar (Ctrl+B)',
  labels: 'icons',
}

const BOX = { width: 168, height: 330 }
/** Enough panels that the strip has to scroll. */
const MANY: RailPinInput[] = Array.from({ length: 18 }, (_, i) => ({ id: `plugin${i + 1}`, title: `Plugin panel ${i + 1}`, iconPath: i % 4 === 3 ? null : PANELS.chat.iconPath, enabled: i % 5 !== 4, shown: i === 2, badge: i % 6 === 0 }))

;(railContract as { example: RailVM }).example = railVM(RAIL_EXAMPLE_INPUT, inert)
;(railContract as { fixtures?: readonly RailVM[] }).fixtures = [
  railVM({ ...RAIL_EXAMPLE_INPUT, pins: [] }, inert),
  railVM({ ...RAIL_EXAMPLE_INPUT, pins: [pin('chat')] }, inert),
  railVM({ ...RAIL_EXAMPLE_INPUT, pins: MANY }, inert),
  railVM({ ...RAIL_EXAMPLE_INPUT, pins: [pin('chat', { badge: true }), pin('files', { badge: true, shown: true }), pin('editor')] }, inert),
  railVM({ ...RAIL_EXAMPLE_INPUT, listOpen: true, dropOver: true, labels: 'text' }, inert),
  // The labelled form, empty and many.
  railVM({ ...RAIL_EXAMPLE_INPUT, box: BOX }, inert),
  railVM({ ...RAIL_EXAMPLE_INPUT, box: { width: 168, height: 700 }, pins: MANY, labels: 'both' }, inert),
  railVM({ ...RAIL_EXAMPLE_INPUT, box: { width: 168, height: 100 }, pins: [], listOpen: true }, inert),
]

// ---- Tinkr's own skin --------------------------------------------------------------------

/**
 * The rail as Tinkr draws it, written as a template (the same classes PanelRail.vue uses).
 * `stacked` is the labelled form: the classes and states below are what the CSS keys on.
 */
export const RAIL_TEMPLATE = `
<nav class="rail" tk-bind="root" tk-class:over="dropOver" tk-class:stacked="form == 'stacked'">
  <div class="pins">
    <button tk-for="pin in pins" class="tk-icon-button pin" tk-bind="pin.button">
      <tk-icon tk-if="pin.icon" tk-bind="pin.icon" class="rail-icon"></tk-icon>
      <span tk-else class="rail-letter" aria-hidden="true">{{ pin.letter }}</span>
      <span tk-if="form == 'stacked'" class="label">{{ pin.title }}</span>
      <span tk-if="pin.hasBadge" class="badge" tk-bind="pin.badge"></span>
    </button>
    <div tk-if="form == 'rail'" class="divider" role="presentation"></div>
    <button class="tk-icon-button add" tk-bind="add.button">
      <tk-icon tk-bind="add.icon" class="rail-icon"></tk-icon>
      <span tk-if="form == 'stacked'" class="label">All panels</span>
    </button>
  </div>
  <span class="spacer"></span>
  <div class="foot" tk-bind="foot">
    <tk-port name="statusbar"></tk-port>
    <button class="tk-icon-button" tk-bind="collapse.button"><tk-icon tk-bind="collapse.icon" class="rail-icon small"></tk-icon></button>
    <tk-port name="volume"></tk-port>
    <tk-port name="settings"></tk-port>
    <tk-port name="agent"></tk-port>
  </div>
</nav>
`

export const RAIL_CSS = `
/* The transparent border is where the "drop here" outline appears, without moving anything. */
.rail { position: relative; z-index: 6; flex: none; width: 46px; margin: 0 var(--tk-gap) 0 0; margin-left: var(--tk-gap); display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 4px 0; overflow-y: auto; border: 1px dashed transparent; border-radius: var(--tk-radius-card); }
.pins, .foot { display: contents; }
.spacer { flex: 1; }
.rail .tk-icon-button { display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; padding: 0; border-radius: var(--tk-radius-sm); }
.rail-icon { width: 19px; height: 19px; }
.add .rail-icon { width: 20px; height: 20px; }
.rail-icon.small { width: 16px; height: 16px; }
.rail-letter { font-weight: 600; line-height: 1; }
.badge { position: absolute; top: 5px; right: 5px; width: 7px; height: 7px; border-radius: 50%; background: var(--tk-danger); }
.divider { flex: none; width: 20px; height: 1px; margin: 2px 0; background: var(--tk-border); }

/* Stacked: a labelled card of its own, placed over the room the dock made. */
.rail.stacked { position: absolute; margin: 0; align-items: stretch; gap: 0; padding: 0; overflow: hidden; border: 1px solid var(--tk-card-border); background: var(--tk-bg); }
.stacked .pins { display: flex; flex-direction: column; gap: 2px; flex: 1; min-height: 0; overflow-y: auto; padding: 5px 6px 0; }
.stacked .pins .tk-icon-button { flex: none; width: 100%; height: 32px; justify-content: flex-start; gap: 10px; padding: 0 10px; border-radius: var(--tk-radius); font-size: calc(13px * var(--tk-text-scale)); }
.stacked .pins .tk-icon-button[aria-pressed='true'] { background: var(--tk-selection); color: var(--tk-text); }
.stacked .rail-icon { width: 17px; height: 17px; }
.label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.stacked .badge { top: 13px; right: 10px; }
.stacked .spacer { display: none; }
.stacked .foot { display: flex; flex: none; flex-wrap: wrap; gap: 2px; padding: 5px 6px; border-top: 1px solid var(--tk-border); }
.rail.over { border: 1px dashed var(--tk-accent); background: var(--tk-selection); }
`

export const railDefaultSkin: SkinDef<RailVM> = {
  id: 'default',
  target: 'view:rail',
  provider: 'tinkr',
  contract: '0',
  css: RAIL_CSS,
  template: compileTemplate(RAIL_TEMPLATE, railContract, { file: 'rail (Tinkr)' }),
}

export const railTarget: SkinTarget<RailVM> = {
  contract: railContract,
  defaultSkin: railDefaultSkin,
  events: ['click', 'pointerdown'],
}
