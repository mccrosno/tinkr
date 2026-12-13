// The title bar's model (docs/design/skins-3.1.0.md §6.3, step 4): its state and what its
// buttons do, read from the stores, for both Tinkr's own markup in TitleBar.vue and the
// view-model a skin draws (kit/skin/targets/titlebar.ts). TitleBar.vue keeps only markup,
// menus and the Vue pieces that go into the skin's ports.
//
// The pure part (store values in, the VM's input out) is in input.ts, tested without a page;
// `useTitleBarModel` wires it to the stores and Tauri's window.

import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { openUrl } from '@tauri-apps/plugin-opener'
import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import { titleBarDrag } from '../../app/titleBarDrag'
import { newVersion, RELEASES_PAGE } from '../../app/updates'
import { isHeadFile, readGitBranch } from '../../app/gitBranch'
import { useSkinned } from '../../components/skinned'
import { titleBarVM, type TitleBarActions, type TitleBarVM } from '../../kit/skin/targets/titlebar'
import { useAppearance } from '../../stores/appearance'
import { useGit } from '../../stores/git'
import { useKeybindings } from '../../stores/keybindings'
import { usePlugins } from '../../stores/plugins'
import { useRail } from '../../stores/rail'
import { useWorkspace } from '../../stores/workspace'
import { folderMenuItems, titleBarInput } from './input'

/** A menu that opens under a button: where it is, and what it is anchored to. */
function menuAt(button: Ref<HTMLElement | undefined>) {
  const at = ref<{ x: number; y: number } | null>(null)
  const anchor = ref<HTMLElement>()
  /** `el`: the button a skin drew; without it, Tinkr's own (`button`). */
  function toggle(el?: HTMLElement) {
    if (at.value) return void (at.value = null)
    anchor.value = el ?? button.value!
    const r = anchor.value.getBoundingClientRect()
    at.value = { x: r.left, y: r.bottom + 4 }
  }
  return { at, anchor, toggle }
}

/** `buttons`: Tinkr's own folder and branch buttons, which the menus open under when no skin draws the bar. */
export function useTitleBarModel(buttons: { project: Ref<HTMLElement | undefined>; branch: Ref<HTMLElement | undefined> }) {
  const plugins = usePlugins()
  const keys = useKeybindings()
  const rail = useRail()
  const ws = useWorkspace()
  const git = useGit()
  const appearance = useAppearance()
  git.start()

  /** macOS keeps its own window buttons, in the top left corner (tauri.macos.conf.json). */
  const mac = navigator.userAgent.includes('Mac')
  const windows = navigator.userAgent.includes('Windows')
  const drag = titleBarDrag(() => ({
    startDragging: () => invoke('start_window_drag'), // not Tauri's own: see `titleBarDrag.ts`
    toggleMaximize: () => getCurrentWindow().toggleMaximize(),
  }))

  const run = (command: string, ...args: unknown[]) => void plugins.executeCommand(command, ...args).catch(() => {}) // failures are logged to the Console

  function openReleases() {
    const page = newVersion.value?.url ?? RELEASES_PAGE
    void openUrl(page).catch((e: unknown) => plugins.addLog('tinkr', 'error', `couldn't open ${page}: ${String(e)}`))
  }

  const project = menuAt(buttons.project)
  const projectItems = computed(() => folderMenuItems(ws.root ?? null, ws.recent, keys.label('workspace.openFolder'), run))
  // The branch name is its own button, opening the branch menu.
  const branches = menuAt(buttons.branch)

  /** The open folder's git branch, read again when the folder or its HEAD changes. */
  const branch = ref<string | null>(null)
  async function readBranch() {
    const root = ws.root
    const found = root ? await readGitBranch(root, ws.fs) : null
    if (ws.root === root) branch.value = found // not if the folder changed meanwhile
  }
  watch(
    () => ws.root,
    () => {
      branch.value = null
      void readBranch()
    },
    { immediate: true },
  )
  onBeforeUnmount(ws.onFilesChanged((paths) => void (paths.some(isHeadFile) && readBranch())))

  // ---- for a skin: only while one other than Tinkr's draws view:titlebar --------------
  const skinned = useSkinned('view:titlebar')
  const maximized = ref(false)
  let stopResize: (() => void) | null = null
  watch(
    skinned,
    async (on) => {
      if (!on || mac || stopResize) return
      const win = getCurrentWindow()
      const check = async () => void (maximized.value = await win.isMaximized())
      await check()
      stopResize = await win.onResized(check)
    },
    { immediate: true },
  )
  onBeforeUnmount(() => stopResize?.())

  // Made once: each reads the stores when called, so the VM's bundles can be kept.
  const actions: TitleBarActions = {
    openReleases,
    toggleRail: () => rail.toggleCollapsed(),
    toggleFolderMenu: (el) => project.toggle(el),
    toggleBranchMenu: (el) => branches.toggle(el),
    search: () => run('commands.palette'),
    dragWindows: (e) => drag(e),
    minimize: () => void getCurrentWindow().minimize(),
    toggleMaximize: () => void getCurrentWindow().toggleMaximize(),
    close: () => void getCurrentWindow().close(),
  }
  let last: TitleBarVM | null = null
  const vm = computed<TitleBarVM | null>(() => {
    if (!skinned.value) return (last = null)
    const input = titleBarInput({
      platform: mac ? 'mac' : windows ? 'windows' : 'linux',
      newVersion: newVersion.value,
      railCollapsed: rail.collapsed,
      railHint: keys.hint(rail.collapsed ? 'Show the side bar' : 'Hide the side bar', 'view.toggleRail'),
      folderName: ws.name ?? null,
      folderPath: ws.root ?? null,
      folderMenuOpen: !!project.at.value,
      gitLabel: git.label ?? null,
      headBranch: branch.value,
      changed: git.changed ?? 0,
      ahead: git.status?.ahead ?? 0,
      behind: git.status?.behind ?? 0,
      branchMenuOpen: !!branches.at.value,
      searchShortcut: keys.label('commands.palette'),
      maximized: maximized.value,
      labels: appearance.controlLabels,
    })
    return (last = titleBarVM(input, actions, last))
  })

  return {
    mac, windows, drag, run, openReleases,
    projectAt: project.at, projectAnchor: project.anchor, projectItems, toggleProject: project.toggle,
    git, branch, branchAt: branches.at, branchAnchor: branches.anchor, toggleBranches: branches.toggle,
    skinned, vm,
  }
}
