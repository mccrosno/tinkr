// The title bar's pure helpers (docs/design/skins-3.1.0.md §6.3): the stores' values in, the
// view-model's input and the folder menu out. No Vue, stores or Tauri, so they are tested
// without a page (test/titleBarModel.test.ts); model.ts wires them up.

import { logoHint, type NewVersion } from '../../app/updates'
import type { MenuItem } from '../../components/ContextMenu.vue'
import type { ControlLabels } from '../../kit/model/items'
import type { TitleBarInput } from '../../kit/skin/targets/titlebar'
import { baseName, samePath } from '../../workspace/fs'

/** What the title bar shows, as plain values read from the stores. */
export interface TitleBarState {
  platform: TitleBarInput['platform']
  newVersion: NewVersion | null
  railCollapsed: boolean
  railHint: string
  folderName: string | null
  folderPath: string | null
  folderMenuOpen: boolean
  /** Git's label for the branch, else the one read from HEAD. */
  gitLabel: string | null
  headBranch: string | null
  changed: number
  ahead: number
  behind: number
  branchMenuOpen: boolean
  searchShortcut: string
  maximized: boolean
  labels: ControlLabels
}

/** The view-model's input from the stores' values. */
export function titleBarInput(s: TitleBarState): TitleBarInput {
  const name = s.gitLabel || s.headBranch
  return {
    platform: s.platform,
    logoHint: logoHint(s.newVersion),
    updateAvailable: !!s.newVersion,
    railCollapsed: s.railCollapsed,
    railHint: s.railHint,
    folderName: s.folderName,
    folderPath: s.folderPath,
    folderMenuOpen: s.folderMenuOpen,
    branch: name ? { name, changed: s.changed, ahead: s.ahead, behind: s.behind, menuOpen: s.branchMenuOpen } : null,
    searchPlaceholder: s.folderPath ? 'Search commands, files and chats' : 'Search commands and chats',
    searchShortcut: s.searchShortcut || null,
    maximized: s.maximized,
    labels: s.labels,
  }
}

/** The folder menu: open, close the folder, then up to 8 recent folders other than the open one. */
export function folderMenuItems(root: string | null, recent: readonly string[], hint: string, run: (command: string, ...args: unknown[]) => void): MenuItem[] {
  const items: MenuItem[] = [{ label: 'Open folder…', hint, run: () => run('workspace.openFolder') }]
  if (root) items.push({ label: 'Close folder', run: () => run('workspace.closeFolder') })
  const others = recent.filter((p) => !root || !samePath(p, root)).slice(0, 8)
  others.forEach((path, i) => items.push({ label: baseName(path), title: path, separator: i === 0, run: () => run('workspace.openFolder', path) }))
  return items
}
