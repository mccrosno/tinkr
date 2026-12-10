<script setup lang="ts">
import { prefs } from '../app/preferences'
import { computed, nextTick, ref, watch } from 'vue'
import { SHOW_IN_FILE_MANAGER, showInFileManager } from '../app/fileManager'
import { UI_ICONS } from '../builtins/icons'
import { slotItems } from '../plugins/menuActions'
import { useEditor } from '../stores/editor'
import { usePlugins } from '../stores/plugins'
import { useWorkspace } from '../stores/workspace'
import { iconOf } from '../workspace/fileIcons'
import { parentOf, relativeTo, samePath, type DirEntry } from '../workspace/fs'
import { targetFolder } from '../workspace/newEntry'
import type { TreeRow } from '../workspace/tree'
import AppIcon from './AppIcon.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import FileIconView from './FileIconView.vue'

const ws = useWorkspace()
const emit = defineEmits<{ 'close-folder': [] }>()
const editor = useEditor()
const plugins = usePlugins()

/** The row last clicked: where "New file" and "New folder" go. It follows the open file. */
const selected = ref<{ path: string; isDir: boolean } | null>(null)
watch(
  () => editor.activePath,
  (path) => {
    if (path && ws.root && relativeTo(ws.root, path) !== path) selected.value = { path, isDir: false }
  },
  { immediate: true },
)

function activate(entry: DirEntry) {
  selected.value = { path: entry.path, isDir: entry.isDir }
  if (entry.isDir) ws.toggle(entry.path)
  else editor.open(entry.path)
}

/** The new file or folder being named, in the folder it will be made in. */
const adding = ref<{ dir: string; isDir: boolean } | null>(null)
const name = ref('')
const problem = ref<string | null>(null)
const input = ref<HTMLInputElement[]>()
let making = false

watch(
  () => ws.root,
  () => {
    adding.value = null
    selected.value = null
  },
)

async function startNew(isDir: boolean, dir?: string) {
  const root = ws.root
  if (!root) return
  // A selected row that's gone (deleted, or in a folder closed since) counts as none.
  const shown = ws.rows.some((r) => r.entry.path === selected.value?.path)
  const target = dir ?? targetFolder(root, shown ? selected.value : null, parentOf)
  const into = samePath(target, root) ? root : target
  if (into !== root && !ws.expanded.has(into)) await ws.toggle(into)
  name.value = ''
  problem.value = null
  adding.value = { dir: into, isDir }
  await nextTick()
  input.value?.[0]?.focus()
}

/** Enter, or leaving the box. Leaving it with a name that can't be used gives up. */
async function finishNew(leaving: boolean) {
  const entry = adding.value
  if (!entry || making) return
  if (leaving && !name.value.trim()) return void (adding.value = null)
  making = true
  try {
    const path = await ws.createEntry(entry.dir, name.value, entry.isDir)
    adding.value = null
    selected.value = { path, isDir: entry.isDir }
    if (!entry.isDir) await editor.open(path)
  } catch (e) {
    if (leaving) adding.value = null
    else problem.value = e instanceof Error ? e.message : String(e)
  } finally {
    making = false
  }
}

/** The tree's rows, with the box for a new entry at the top of its folder. */
const rows = computed(() => {
  const list: (TreeRow | { entry: null; depth: number })[] = [...ws.rows]
  if (!adding.value) return list
  const at = ws.rows.findIndex((r) => r.entry.path === adding.value!.dir)
  list.splice(at + 1, 0, { entry: null, depth: at < 0 ? 0 : ws.rows[at].depth + 1 })
  return list
})

const indent = (depth: number) => ({ paddingLeft: `${8 + depth * prefs.filesIndent.get()}px` })
const icon = (entryName: string, isDir: boolean, open = false) => iconOf(entryName, isDir, open, plugins.fileIcons)

/** The right-click menu (on a row) or the header's ··· menu. */
const menu = ref<{ x: number; y: number; items: MenuItem[]; anchor: HTMLElement | null } | null>(null)

const pathItems = (path: string): MenuItem[] => [
  { label: SHOW_IN_FILE_MANAGER, run: () => void showInFileManager(path) },
  { label: 'Copy path', run: () => void navigator.clipboard?.writeText(path).catch(() => {}) },
]
const newItems = (dir?: string): MenuItem[] => [
  { label: 'New file…', action: 'new-file', run: () => void startNew(false, dir) },
  { label: 'New folder…', action: 'new-folder', run: () => void startNew(true, dir) },
]

function openMenu(e: MouseEvent, entry: DirEntry) {
  e.preventDefault()
  const items: MenuItem[] = entry.isDir
    ? [...newItems(entry.path), ...pathItems(entry.path).map((item, i) => (i ? item : { ...item, separator: true }))]
    : [{ label: 'Open', run: () => void editor.open(entry.path) }, ...pathItems(entry.path)]
  menu.value = { x: e.clientX, y: e.clientY, items: [...items, ...slotItems('files.menu', { kind: 'file', path: entry.path, isDir: entry.isDir })], anchor: null }
}

function headerMenu(e: MouseEvent) {
  const anchor = e.currentTarget as HTMLElement
  if (menu.value?.anchor === anchor) return void (menu.value = null)
  const box = anchor.getBoundingClientRect()
  const items: MenuItem[] = [
    ...newItems(),
    ...pathItems(ws.root!).map((item, i) => (i ? item : { ...item, separator: true })),
    { label: 'Close folder', action: 'close-folder', separator: true, run: () => emit('close-folder') },
  ]
  menu.value = { x: box.left, y: box.bottom + 2, items, anchor }
}
</script>

<template>
  <nav class="tree" aria-label="Files">
    <div class="header">
      <span class="title" :title="ws.root ?? ''">{{ ws.name }}</span>
      <button type="button" class="tk-icon-button new" title="New file" aria-label="New file" @click="startNew(false)">
        <AppIcon :icon="{ path: UI_ICONS.newFile }" :size="16" />
      </button>
      <button type="button" class="tk-icon-button new" title="New folder" aria-label="New folder" @click="startNew(true)">
        <AppIcon :icon="{ path: UI_ICONS.newFolder }" :size="16" />
      </button>
      <button type="button" class="tk-icon-button" title="More" aria-label="Folder actions" aria-haspopup="menu" @click="headerMenu">
        <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
      </button>
    </div>
    <p v-if="ws.error" class="error">{{ ws.error }}</p>
    <ul role="tree" @click.self="selected = null">
      <template v-for="row in rows" :key="row.entry?.path ?? ':new'">
        <li v-if="row.entry"
          role="treeitem"
          :aria-expanded="row.entry.isDir ? row.expanded : undefined"
          :aria-selected="row.entry.path === editor.activePath"
          :class="{ dir: row.entry.isDir, active: row.entry.path === editor.activePath, selected: row.entry.path === selected?.path }"
          :style="indent(row.depth)"
          :title="row.entry.path"
          :data-path="row.entry.path"
          data-tk-part="files.row"
          :data-tk-state="[row.entry.isDir ? 'folder' : '', row.entry.path === editor.activePath ? 'active' : '', row.entry.path === selected?.path ? 'selected' : ''].filter(Boolean).join(' ') || undefined"
          tabindex="0"
          @click="activate(row.entry)"
          @contextmenu="openMenu($event, row.entry)"
          @keydown.enter.prevent="activate(row.entry)"
        >
          <span class="chevron" aria-hidden="true">
            <AppIcon v-if="row.entry.isDir" :icon="{ path: row.expanded ? UI_ICONS.chevronDown : UI_ICONS.chevronRight }" :size="12" />
          </span>
          <FileIconView class="kind" :icon="icon(row.entry.name, row.entry.isDir, row.expanded)" />
          <span class="label">{{ row.entry.name }}</span>
        </li>
        <li v-else class="adding" :style="indent(row.depth)">
          <span class="chevron" />
          <FileIconView class="kind" :icon="icon(name, adding!.isDir)" />
          <input
            ref="input"
            v-model="name"
            :aria-label="adding!.isDir ? 'Name of the new folder' : 'Name of the new file'"
            :aria-invalid="!!problem"
            spellcheck="false"
            @input="problem = null"
            @keydown.enter.prevent="finishNew(false)"
            @keydown.escape.prevent.stop="adding = null"
            @blur="finishNew(true)"
          />
        </li>
        <li v-if="!row.entry && problem" class="problem" role="alert">{{ problem }}</li>
      </template>
    </ul>
    <p v-if="ws.root && !rows.length && !ws.error" class="empty">This folder is empty.</p>
    <ContextMenu v-if="menu" :x="menu.x" :y="menu.y" :anchor="menu.anchor" :items="menu.items" @close="menu = null" />
  </nav>
</template>

<style scoped>
.tree { height: 100%; display: flex; flex-direction: column; font-size: calc(13px * var(--tk-text-scale)); min-width: 0; container-type: inline-size; }
.header { display: flex; align-items: center; gap: 2px; padding: 5px 6px 7px 12px; border-bottom: 1px solid var(--tk-border); }
.title { flex: 1; min-width: 0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.header .tk-icon-button { min-width: 24px; height: 24px; }
ul { list-style: none; margin: 0; padding: 4px 0; overflow: auto; flex: 1; }
li { display: flex; align-items: center; gap: 4px; padding: 2px 8px; cursor: pointer; white-space: nowrap; color: var(--tk-text); }
li:hover, li.selected { background: var(--tk-surface-2); }
li.active { background: var(--tk-selection); }
li:focus-visible { outline-offset: -2px; }
.chevron { display: flex; width: 12px; color: var(--tk-text-muted); flex: none; }
.kind { color: var(--tk-text-muted); }
.label { overflow: hidden; text-overflow: ellipsis; }
li.adding, li.problem { cursor: default; background: none; }
.adding input { flex: 1; min-width: 0; padding: 0 4px; background: var(--tk-bg); border: 1px solid var(--tk-accent); border-radius: var(--tk-radius-sm); outline: none; }
.adding input[aria-invalid='true'] { border-color: var(--tk-danger); }
li.problem { white-space: normal; color: var(--tk-danger); font-size: calc(12px * var(--tk-text-scale)); }
.error, .empty { padding: 8px 12px; color: var(--tk-text-muted); margin: 0; }
.error { color: var(--tk-danger); }
/* Narrow: making things moves into the ··· menu, so the folder's name keeps some room. */
@container (max-width: 159px) {
  .header { padding-left: 8px; }
  .new { display: none; }
}
</style>
