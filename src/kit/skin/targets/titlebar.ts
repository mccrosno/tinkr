// view:titlebar: the window's top bar as a skin target. Contract `view:titlebar@0`
// (experimental: it may change in any minor release, docs/design/skins-3.1.0.md §8.4).
//
// The VM is built by `titleBarVM` from plain inputs (src/components/useTitleBarModel.ts reads
// them from the stores). It holds only what a skin shows: the folder's *name* is a field, its
// path is only the folder button's tooltip, which a template can't read (§9.2, the F4 lesson).
// What the bar holds that isn't Tinkr's to draw here (the logo mark, Run, plugins' buttons,
// the layout menu, the collapsed rail's buttons) are ports.
//
// Tinkr's own skin is a template (below), which is also the fallback for any other skin.

import { makeBundle, type Bundle, type IconRef } from '../../model/bundle'
import { CONTROL_LABELS, type ControlLabels } from '../../model/items'
import type { Contract, ObjectShape } from '../contract'
import { share } from '../share'
import type { SkinDef, SkinTarget } from '../types'
import { compileTemplate } from '../template/compile'

export interface TitleBarVM {
  readonly platform: 'mac' | 'windows' | 'linux'
  /** data-tk-part=titlebar. */
  readonly root: Bundle
  /** Needs a box: pressing it drags the window (data-tauri-drag-region, or the Windows handler). */
  readonly drag: Bundle
  /** The right end (data-tk-part=titlebar.actions), if the skin has such a place. */
  readonly actionsArea: Bundle
  readonly logo: { readonly button: Bundle; readonly updateAvailable: boolean }
  readonly railToggle: { readonly button: Bundle; readonly collapsed: boolean; readonly icon: IconRef }
  readonly folder: { readonly button: Bundle; readonly name: string; readonly chevron: IconRef }
  readonly branch: null | { readonly button: Bundle; readonly name: string; readonly icon: IconRef; readonly changed: number; readonly ahead: number; readonly behind: number }
  readonly search: { readonly button: Bundle; readonly placeholder: string; readonly shortcut: string | null }
  /** Null on macOS, which keeps its own window buttons. */
  readonly window: null | {
    readonly area: Bundle
    readonly minimize: Bundle
    readonly maximize: Bundle
    readonly close: Bundle
    readonly maximized: boolean
    readonly minimizeIcon: IconRef
    readonly maximizeIcon: IconRef
    readonly closeIcon: IconRef
  }
  readonly labels: ControlLabels
}

export const TITLEBAR_PORTS = ['logoMark', 'collapsedRail', 'run', 'actions', 'layout', 'end'] as const

const icon: ObjectShape['fields'][string] = { kind: 'icon' }
const button = { kind: 'bundle', needs: 'button' } as const

export const titleBarContract: Contract<TitleBarVM> = {
  target: 'view:titlebar',
  version: '0.1',
  vm: {
    kind: 'object',
    fields: {
      platform: { kind: 'enum', values: ['mac', 'windows', 'linux'] },
      root: { kind: 'bundle', needs: 'any' },
      drag: { kind: 'bundle', needs: 'region' },
      actionsArea: { kind: 'bundle', needs: 'any', required: false },
      logo: { kind: 'object', fields: { button, updateAvailable: { kind: 'boolean' } } },
      railToggle: { kind: 'object', fields: { button, collapsed: { kind: 'boolean' }, icon } },
      folder: { kind: 'object', fields: { button, name: { kind: 'string' }, chevron: icon } },
      branch: { kind: 'object', nullable: true, fields: { button, name: { kind: 'string' }, icon, changed: { kind: 'number' }, ahead: { kind: 'number' }, behind: { kind: 'number' } } },
      search: { kind: 'object', fields: { button, placeholder: { kind: 'string' }, shortcut: { kind: 'string', nullable: true } } },
      window: {
        kind: 'object',
        nullable: true,
        fields: { area: { kind: 'bundle', needs: 'any', required: false }, minimize: button, maximize: button, close: button, maximized: { kind: 'boolean' }, minimizeIcon: icon, maximizeIcon: icon, closeIcon: icon },
      },
      labels: { kind: 'enum', values: [...CONTROL_LABELS] },
    },
  },
  ports: TITLEBAR_PORTS,
  minSize: ['window.minimize', 'window.maximize', 'window.close'],
  example: undefined as unknown as TitleBarVM, // set below, once titleBarVM exists
}

// ---- the view-model --------------------------------------------------------------------

/** What the title bar shows, read from the stores. */
export interface TitleBarInput {
  platform: 'mac' | 'windows' | 'linux'
  logoHint: string
  updateAvailable: boolean
  railCollapsed: boolean
  /** The rail toggle's tooltip, with its shortcut. */
  railHint: string
  folderName: string | null
  folderPath: string | null
  folderMenuOpen: boolean
  branch: null | { name: string; changed: number; ahead: number; behind: number; menuOpen: boolean }
  searchPlaceholder: string
  searchShortcut: string | null
  maximized: boolean
  labels: ControlLabels
}

/** What the title bar's buttons do. Each reads state when called, so bundles can be kept between VMs. */
export interface TitleBarActions {
  openReleases(): void
  toggleRail(): void
  toggleFolderMenu(anchor: HTMLElement): void
  toggleBranchMenu(anchor: HTMLElement): void
  search(): void
  /** Windows: the title bar's mousedown (app/titleBarDrag.ts). */
  dragWindows(e: MouseEvent): void
  minimize(): void
  toggleMaximize(): void
  close(): void
}

export const TITLEBAR_ICONS = {
  rail: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 4v16',
  chevronDown: 'M6 9l6 6 6-6',
  git: 'M7 8v8M7 8a2 2 0 1 0 0-4a2 2 0 1 0 0 4zM7 20a2 2 0 1 0 0-4a2 2 0 1 0 0 4zM17 8a2 2 0 1 0 0-4a2 2 0 1 0 0 4zM17 8c0 5-10 3-10 8',
  // The window buttons' glyphs (WindowControls.vue's, drawn on an 11 grid) scaled to 24, so an
  // 11 px icon with a 1 px stroke is what Tinkr draws today.
  minimize: 'M2.18 12h19.64',
  maximize: 'M3.27 3.27h17.46v17.46H3.27z',
  restore: 'M3.27 7.64h13.09v13.09H3.27zM7.64 7.64V3.27h13.09v13.09h-4.36',
  close: 'M3.27 3.27l17.46 17.46M20.73 3.27L3.27 20.73',
} as const

const ref = (d: string, name: string): IconRef => Object.freeze({ d, name })

export function titleBarVM(input: TitleBarInput, act: TitleBarActions, prev?: TitleBarVM | null): TitleBarVM {
  const mac = input.platform === 'mac'
  const windows = input.platform === 'windows'
  const next: TitleBarVM = {
    platform: input.platform,
    root: makeBundle('root', { 'data-tk-part': 'titlebar' }),
    drag: windows
      ? makeBundle('drag', {}, { mousedown: (e) => act.dragWindows(e as MouseEvent) }, { needs: 'region' })
      : makeBundle('drag', { 'data-tauri-drag-region': 'deep' }, {}, { needs: 'region' }),
    actionsArea: makeBundle('actions', { 'data-tk-part': 'titlebar.actions' }, {}, { required: false }),
    logo: {
      button: makeBundle('logo', { 'aria-label': input.logoHint, title: input.logoHint, 'data-tk-part': 'titlebar.logo', 'data-testid': 'logo-releases' }, { click: () => act.openReleases() }, { needs: 'button' }),
      updateAvailable: input.updateAvailable,
    },
    railToggle: {
      button: makeBundle('rail', { 'aria-label': input.railCollapsed ? 'Show the side bar' : 'Hide the side bar', title: input.railHint, 'aria-pressed': String(!input.railCollapsed), 'data-testid': 'rail-toggle' }, { click: () => act.toggleRail() }, { needs: 'button' }),
      collapsed: input.railCollapsed,
      icon: ref(TITLEBAR_ICONS.rail, 'rail'),
    },
    folder: {
      button: makeBundle('folder', { title: input.folderPath ?? 'No folder open', 'aria-haspopup': 'menu', 'aria-expanded': String(input.folderMenuOpen), 'data-testid': 'project-menu' }, { click: (_e, el) => act.toggleFolderMenu(el) }, { needs: 'button' }),
      name: input.folderName ?? 'No folder',
      chevron: ref(TITLEBAR_ICONS.chevronDown, 'chevron-down'),
    },
    branch: input.branch
      ? {
          button: makeBundle('branch', { 'data-tk-part': 'titlebar.branch', title: input.branch.changed ? `Switch or create a branch\nUncommitted changes: ${input.branch.changed}` : 'Switch or create a branch', 'aria-expanded': String(input.branch.menuOpen), 'data-testid': 'branch-menu' }, { click: (_e, el) => act.toggleBranchMenu(el) }, { needs: 'button' }),
          name: input.branch.name,
          icon: ref(TITLEBAR_ICONS.git, 'git'),
          changed: input.branch.changed,
          ahead: input.branch.ahead,
          behind: input.branch.behind,
        }
      : null,
    search: {
      button: makeBundle('search', { 'data-testid': 'command-search', 'data-tk-part': 'titlebar.search' }, { click: () => act.search() }, { needs: 'button' }),
      placeholder: input.searchPlaceholder,
      shortcut: input.searchShortcut,
    },
    window: mac
      ? null
      : {
          area: makeBundle('window', { 'data-tk-part': 'window.controls' }, {}, { required: false }),
          minimize: makeBundle('minimize', { 'aria-label': 'Minimize', title: 'Minimize', 'data-window': 'minimize' }, { click: () => act.minimize() }, { needs: 'button' }),
          maximize: makeBundle('maximize', { 'aria-label': input.maximized ? 'Restore' : 'Maximize', title: input.maximized ? 'Restore' : 'Maximize', 'data-window': 'maximize' }, { click: () => act.toggleMaximize() }, { needs: 'button' }),
          close: makeBundle('close', { 'aria-label': 'Close', title: 'Close', 'data-window': 'close' }, { click: () => act.close() }, { needs: 'button' }),
          maximized: input.maximized,
          minimizeIcon: ref(TITLEBAR_ICONS.minimize, 'minimize'),
          maximizeIcon: input.maximized ? ref(TITLEBAR_ICONS.restore, 'restore') : ref(TITLEBAR_ICONS.maximize, 'maximize'),
          closeIcon: ref(TITLEBAR_ICONS.close, 'close'),
        },
    labels: input.labels,
  }
  return share(prev, next)
}

const inert: TitleBarActions = { openReleases() {}, toggleRail() {}, toggleFolderMenu() {}, toggleBranchMenu() {}, search() {}, dragWindows() {}, minimize() {}, toggleMaximize() {}, close() {} }

export const TITLEBAR_EXAMPLE_INPUT: TitleBarInput = {
  platform: 'linux',
  logoHint: 'Tinkr 3.1.0',
  updateAvailable: false,
  railCollapsed: false,
  railHint: 'Hide the side bar (Ctrl+B)',
  folderName: 'tinkr',
  folderPath: '/home/me/tinkr',
  folderMenuOpen: false,
  branch: { name: 'main', changed: 2, ahead: 1, behind: 0, menuOpen: false },
  searchPlaceholder: 'Search commands, files and chats',
  searchShortcut: 'Ctrl+Shift+P',
  maximized: false,
  labels: 'icons',
}
;(titleBarContract as { example: TitleBarVM }).example = titleBarVM(TITLEBAR_EXAMPLE_INPUT, inert)
;(titleBarContract as { fixtures?: readonly TitleBarVM[] }).fixtures = [
  titleBarVM({ ...TITLEBAR_EXAMPLE_INPUT, platform: 'mac', branch: null }, inert),
  titleBarVM({ ...TITLEBAR_EXAMPLE_INPUT, platform: 'windows', folderName: null, folderPath: null, branch: null, updateAvailable: true, maximized: true }, inert),
  titleBarVM({ ...TITLEBAR_EXAMPLE_INPUT, folderName: 'a folder with a very long name that will not fit in the bar at all', railCollapsed: true, labels: 'text', searchShortcut: null }, inert),
]

// ---- Tinkr's own skin --------------------------------------------------------------------

/** The bar as Tinkr draws it, written as a template (the same classes TitleBar.vue uses). */
export const TITLEBAR_TEMPLATE = `
<header class="titlebar" tk-bind="root" tk-attr:data-platform="platform" tk-class:mac="platform == 'mac'">
  <div class="tb-drag" tk-bind="drag"></div>
  <div class="start">
    <button class="about" tk-bind="logo.button">
      <tk-port name="logoMark"></tk-port>
      <span tk-if="logo.updateAvailable" class="dot" aria-hidden="true"></span>
    </button>
    <button class="tk-icon-button" tk-bind="railToggle.button"><tk-icon tk-bind="railToggle.icon" class="tb-icon"></tk-icon></button>
    <tk-port name="collapsedRail"></tk-port>
    <button class="project" tk-bind="folder.button"><span class="name">{{ folder.name }}</span><tk-icon tk-bind="folder.chevron" class="chev"></tk-icon></button>
    <button tk-if="branch" class="branch" tk-bind="branch.button">
      <tk-icon tk-bind="branch.icon" class="branch-icon"></tk-icon><span class="name">{{ branch.name }}</span>
      <span tk-if="branch.changed > 0" class="changed" aria-hidden="true"></span>
      <span tk-if="branch.behind > 0" class="sync">↓{{ branch.behind }}</span>
      <span tk-if="branch.ahead > 0" class="sync">↑{{ branch.ahead }}</span>
    </button>
  </div>
  <button class="search" tk-bind="search.button"><span class="what">{{ search.placeholder }}</span><kbd tk-if="search.shortcut">{{ search.shortcut }}</kbd></button>
  <div class="end" tk-bind="actionsArea">
    <tk-port name="run"></tk-port><tk-port name="actions"></tk-port><tk-port name="layout"></tk-port><tk-port name="end"></tk-port>
    <span tk-if="window" class="divider" aria-hidden="true"></span>
    <div tk-if="window" class="window-controls" tk-bind="window.area">
      <button class="win" tk-bind="window.minimize"><tk-icon tk-bind="window.minimizeIcon"></tk-icon></button>
      <button class="win" tk-bind="window.maximize"><tk-icon tk-bind="window.maximizeIcon"></tk-icon></button>
      <button class="win close" tk-bind="window.close"><tk-icon tk-bind="window.closeIcon"></tk-icon></button>
    </div>
  </div>
</header>
`

export const TITLEBAR_CSS = `
.titlebar { position: relative; z-index: 40; flex: none; display: grid; grid-template-columns: minmax(110px, 1fr) minmax(0, 420px) minmax(max-content, 1fr); align-items: center; gap: 8px; height: 40px; user-select: none; }
/* The drag area fills the bar behind everything; the bar's groups let the pointer through to it, their buttons don't. */
.tb-drag { position: absolute; inset: 0; }
.start, .end { position: relative; display: flex; align-items: center; gap: 4px; min-width: 0; pointer-events: none; }
.start > *, .end > * { pointer-events: auto; }
.search { position: relative; }
.start { padding-left: 14px; overflow: hidden; }
.mac .start { padding-left: 80px; }
.end { justify-content: flex-end; align-self: stretch; }
.mac .end { padding-right: 8px; }
.about { position: relative; display: flex; flex: none; align-items: center; justify-content: center; width: 26px; height: 26px; margin-left: -4px; padding: 0; border: 0; border-radius: min(7px, var(--tk-radius-control)); background: none; }
.about:hover { background: var(--tk-surface-2); }
.dot { position: absolute; top: 1px; right: 1px; width: 8px; height: 8px; border: 1.5px solid var(--tk-window); border-radius: 50%; background: var(--tk-warn); }
.tb-icon { width: 18px; height: 18px; }
.project { display: flex; align-items: center; gap: 4px; min-width: 0; height: 28px; padding: 0 8px; border: 0; border-radius: min(7px, var(--tk-radius-control)); background: none; font-weight: 600; }
.project:hover { background: var(--tk-surface-2); }
.chev { width: 14px; height: 14px; }
.name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.changed { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--tk-warn); }
.sync { flex: none; }
.branch { display: flex; align-items: center; gap: 5px; flex: 0 1000 auto; min-width: 0; overflow: hidden; white-space: nowrap; padding: 2px 8px; border: 0; cursor: pointer; border-radius: var(--tk-radius-sm); background: var(--tk-surface-2); color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); font-weight: 400; }
.branch-icon { width: 12px; height: 12px; }
.search { display: flex; align-items: center; justify-content: space-between; gap: 12px; height: 26px; min-width: 0; padding: 0 10px; overflow: hidden; border: 1px solid var(--tk-border); border-radius: min(7px, var(--tk-radius-control)); background: var(--tk-bg); color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); white-space: nowrap; }
.search:hover { border-color: var(--tk-text-muted); }
.what { overflow: hidden; text-overflow: ellipsis; }
kbd { font-size: calc(11px * var(--tk-text-scale)); }
.divider { width: 1px; height: 20px; margin: 0 4px; background: var(--tk-border); }
.window-controls { display: flex; align-self: stretch; }
.win { display: flex; align-items: center; justify-content: center; width: 44px; padding: 0; border: 0; border-radius: 0; background: none; color: var(--tk-text); }
.win:hover { background: var(--tk-surface-2); }
.win.close:hover { background: var(--tk-danger); color: var(--tk-on-accent); }
.win .tk-skin-icon { width: 11px; height: 11px; --tk-icon-stroke: 2.1818; stroke-linecap: butt; stroke-linejoin: miter; }
`

export const titleBarDefaultSkin: SkinDef<TitleBarVM> = {
  id: 'default',
  target: 'view:titlebar',
  provider: 'tinkr',
  contract: '0',
  css: TITLEBAR_CSS,
  template: compileTemplate(TITLEBAR_TEMPLATE, titleBarContract, { file: 'titlebar (Tinkr)' }),
}

export const titleBarTarget: SkinTarget<TitleBarVM> = {
  contract: titleBarContract,
  defaultSkin: titleBarDefaultSkin,
  events: ['click', 'mousedown'],
}
