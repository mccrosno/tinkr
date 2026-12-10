<script setup lang="ts">
// The window's top bar, which replaces the system's: the logo (the version on hover, a dot
// when a newer one is out, the releases page on click), the side bar button, the
// open folder (a menu), the command search, plugins' buttons, the layout menu and the
// window buttons. Any part of it that isn't a button drags the window, and a
// double-click there maximizes: Tauri's `data-tauri-drag-region="deep"` on macOS and
// Linux, our own handler on Windows (`app/titleBarDrag.ts` says why).
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { openUrl } from '@tauri-apps/plugin-opener'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { titleBarDrag } from '../app/titleBarDrag'
import { logoHint, newVersion, RELEASES_PAGE } from '../app/updates'
import { isHeadFile, readGitBranch } from '../app/gitBranch'
import { PANEL_ICONS, UI_ICONS } from '../builtins/icons'
import { useKeybindings } from '../stores/keybindings'
import { usePlugins } from '../stores/plugins'
import { useRail } from '../stores/rail'
import { useWorkspace } from '../stores/workspace'
import { baseName, samePath } from '../workspace/fs'
import ActionSlot from './ActionSlot.vue'
import AgentButton from './AgentButton.vue'
import AppIcon from './AppIcon.vue'
import AppLogo from './AppLogo.vue'
import SettingsButton from './SettingsButton.vue'
import VolumeButton from './VolumeButton.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import LayoutMenu from './LayoutMenu.vue'
import RunMenu from './RunMenu.vue'
import WindowControls from './WindowControls.vue'
import BranchMenu from './git/BranchMenu.vue'
import PluginSlot from './PluginSlot.vue'
import { useGit } from '../stores/git'

const plugins = usePlugins()
const keys = useKeybindings()
const rail = useRail()
const ws = useWorkspace()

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

const projectButton = ref<HTMLButtonElement>()
const projectAt = ref<{ x: number; y: number } | null>(null)

const projectItems = computed<MenuItem[]>(() => {
  const items: MenuItem[] = [{ label: 'Open folder…', hint: keys.label('workspace.openFolder'), run: () => run('workspace.openFolder') }]
  if (ws.root) items.push({ label: 'Close folder', run: () => run('workspace.closeFolder') })
  const recent = ws.recent.filter((p) => !ws.root || !samePath(p, ws.root)).slice(0, 8)
  recent.forEach((path, i) => items.push({ label: baseName(path), title: path, separator: i === 0, run: () => run('workspace.openFolder', path) }))
  return items
})

function toggleProject() {
  if (projectAt.value) return void (projectAt.value = null)
  const r = projectButton.value!.getBoundingClientRect()
  projectAt.value = { x: r.left, y: r.bottom + 4 }
}

// The branch name is its own button, opening the branch menu.
const git = useGit()
git.start()
const branchButton = ref<HTMLButtonElement>()
const branchAt = ref<{ x: number; y: number } | null>(null)
function toggleBranches() {
  if (branchAt.value) return void (branchAt.value = null)
  const r = branchButton.value!.getBoundingClientRect()
  branchAt.value = { x: r.left, y: r.bottom + 4 }
}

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
</script>

<template>
  <header class="titlebar" :class="{ mac }" data-tk-part="titlebar" :data-tauri-drag-region="windows ? undefined : 'deep'" @mousedown="windows && drag($event)">
    <div class="start">
      <button type="button" class="about" data-tk-part="titlebar.logo" :title="logoHint(newVersion)" :aria-label="logoHint(newVersion)" data-testid="logo-releases" @click="openReleases">
        <AppLogo />
        <span v-if="newVersion" class="dot" />
      </button>
      <button
        type="button"
        class="tk-icon-button"
        :aria-pressed="!rail.collapsed"
        :aria-label="rail.collapsed ? 'Show the side bar' : 'Hide the side bar'"
        :title="keys.hint(`${rail.collapsed ? 'Show' : 'Hide'} the side bar`, 'view.toggleRail')"
        data-testid="rail-toggle"
        @click="rail.toggleCollapsed()"
      >
        <AppIcon :icon="{ path: UI_ICONS.rail }" />
      </button>
      <!-- The rail's buttons, while it's collapsed. -->
      <template v-if="rail.collapsed">
        <AgentButton side="below" />
        <VolumeButton side="below" />
        <SettingsButton />
        <ActionSlot slot-name="statusbar" />
      </template>
      <button ref="projectButton" type="button" class="project" :title="ws.root ?? 'No folder open'" aria-haspopup="menu" :aria-expanded="!!projectAt" data-testid="project-menu" @click="toggleProject">
        <span class="name">{{ ws.name ?? 'No folder' }}</span>
        <AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="14" />
      </button>
      <ContextMenu v-if="projectAt" v-bind="projectAt" title="Folder" :items="projectItems" :anchor="projectButton" @close="projectAt = null" />
      <button v-if="git.label || branch" ref="branchButton" type="button" class="branch" data-tk-part="titlebar.branch" :title="git.changed ? `Switch or create a branch\nUncommitted changes: ${git.changed}` : 'Switch or create a branch'" :aria-expanded="!!branchAt" data-testid="branch-menu" @click="toggleBranches">
        <AppIcon :icon="{ path: PANEL_ICONS.git }" :size="12" />
        <span class="name">{{ git.label ?? branch }}</span>
        <span v-if="git.changed" class="changed" />
        <span v-if="git.status?.behind" class="sync">↓{{ git.status.behind }}</span>
        <span v-if="git.status?.ahead" class="sync">↑{{ git.status.ahead }}</span>
      </button>
      <BranchMenu v-if="branchAt" v-bind="branchAt" :anchor="branchButton" @close="branchAt = null" />
    </div>
    <button type="button" class="search" data-testid="command-search" data-tk-part="titlebar.search" @click="run('commands.palette')">
      <span class="what">{{ ws.root ? 'Search commands, files and chats' : 'Search commands and chats' }}</span>
      <kbd v-if="keys.label('commands.palette')">{{ keys.label('commands.palette') }}</kbd>
    </button>
    <div class="end" data-tk-part="titlebar.actions">
      <RunMenu />
      <ActionSlot slot-name="titlebar" />
      <LayoutMenu />
      <PluginSlot name="titlebar.end" />
      <template v-if="!mac">
        <span class="divider" />
        <WindowControls />
      </template>
    </div>
  </header>
</template>

<style scoped>
/* Above the dock, so menus opening from here are never under a panel. */
.titlebar { position: relative; z-index: 40; flex: none; display: grid; grid-template-columns: minmax(110px, 1fr) minmax(0, 420px) minmax(max-content, 1fr); align-items: center; gap: 8px; height: 40px; user-select: none; }
/* A background picture would make the text hard to see: give the bar a panel color. */
:global(.tk-has-background .titlebar) { background: var(--tk-surface); }
.start, .end { display: flex; align-items: center; gap: 4px; min-width: 0; }
.start { padding-left: 14px; overflow: hidden; }
.about { position: relative; display: flex; flex: none; align-items: center; justify-content: center; width: 26px; height: 26px; margin-left: -4px; padding: 0; border: 0; border-radius: min(7px, var(--tk-radius-control)); background: none; }
.about:hover { background: var(--tk-surface-2); }
/* Over the logo's corner, ringed so it shows against any accent color. */
.dot { position: absolute; top: 1px; right: 1px; width: 8px; height: 8px; border: 1.5px solid var(--tk-window); border-radius: 50%; background: var(--tk-warn); }
.mac .start { padding-left: 80px; }
.end { justify-content: flex-end; align-self: stretch; }
.mac .end { padding-right: 8px; }
.project { display: flex; align-items: center; gap: 4px; min-width: 0; height: 28px; padding: 0 8px; border: 0; border-radius: min(7px, var(--tk-radius-control)); background: none; font-weight: 600; }
.project:hover { background: var(--tk-surface-2); }
.name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* Gives up its room long before the folder's name does. */
.changed { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--tk-warn); }
.sync { flex: none; }
.branch { display: flex; align-items: center; gap: 5px; flex: 0 1000 auto; min-width: 0; overflow: hidden; white-space: nowrap; padding: 2px 8px; border: 0; cursor: pointer; border-radius: var(--tk-radius-sm); background: var(--tk-surface-2); color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); font-weight: 400; }
.search { display: flex; align-items: center; justify-content: space-between; gap: 12px; height: 26px; min-width: 0; padding: 0 10px; overflow: hidden; border: 1px solid var(--tk-border); border-radius: min(7px, var(--tk-radius-control)); background: var(--tk-bg); color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); white-space: nowrap; }
.search:hover { border-color: var(--tk-text-muted); }
.what { overflow: hidden; text-overflow: ellipsis; }
kbd { font-size: calc(11px * var(--tk-text-scale)); }
.divider { width: 1px; height: 20px; margin: 0 4px; background: var(--tk-border); }
</style>
