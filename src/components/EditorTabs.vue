<script setup lang="ts">
import { computed, ref } from 'vue'
import { SHOW_IN_FILE_MANAGER, showInFileManager } from '../app/fileManager'
import { UI_ICONS } from '../builtins/icons'
import { closeFile as close } from '../editor/closeFile'
import { folderHints } from '../editor/tabHints'
import { pluginFileView, toggleFileView } from '../editor/fileView'
import { markdownPreview, toggleMarkdownPreview } from '../editor/markdownPreview'
import { pluginOnlyItems } from '../plugins/menuActions'
import { useEditor, type Tab } from '../stores/editor'
import { useKeybindings } from '../stores/keybindings'
import { usePlugins } from '../stores/plugins'
import { useReview } from '../stores/review'
import { iconOf } from '../workspace/fileIcons'
import ActionSlot from './ActionSlot.vue'
import AppIcon from './AppIcon.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import FileIconView from './FileIconView.vue'

const editor = useEditor()
const plugins = usePlugins()
const review = useReview()
const keys = useKeybindings()
const props = defineProps<{ groupId: string; showHide?: boolean }>()
defineEmits<{ hide: []; press: [event: PointerEvent, id: string] }>()
const view = computed(() => pluginFileView())

/** This side: its tabs (a file open on two sides has a tab on each) and the one in front. */
const group = computed(() => editor.sides.find((c) => c.id === props.groupId))
const entries = computed(() =>
  (group.value?.tabs ?? []).flatMap((id) => {
    const tab = editor.tabOfId(id)
    return tab ? [{ id, tab }] : []
  }),
)
const isActive = computed(() => editor.activeGroup === props.groupId)

/** The folder after the name of a tab whose name another open tab shares. */
const hints = computed(() => folderHints(editor.tabs))

/** Close a tab. A file that another side shows stays open: only this side's tab goes. */
function closeTab(id: string, path: string) {
  if (editor.tabsOfPath(path).length > 1) editor.removeEntry(props.groupId, id)
  else void close(path)
}

/** A tab's right-click menu: close the others, copy the path, show it in the file manager, and a plugin's items. */
const menu = ref<{ x: number; y: number; items: MenuItem[] } | null>(null)
async function closeAll(paths: string[]) {
  // One at a time: a file with unsaved changes asks first, and Cancel stops there.
  for (const path of paths) {
    await close(path)
    if (editor.tabs.some((t) => t.path === path)) return
  }
}
function openMenu(e: MouseEvent, id: string, t: Tab) {
  e.preventDefault()
  const list = entries.value
  const at = list.findIndex((x) => x.id === id)
  const others = list.filter((x) => x.id !== id).map((x) => x.tab.path)
  const right = list.slice(at + 1).map((x) => x.tab.path)
  const items: MenuItem[] = [
    { label: 'Split right', action: 'tab-split-right', hint: keys.label('editor.split'), run: () => void editor.splitTab(props.groupId, id, 'right') },
    { label: 'Split down', action: 'tab-split-down', run: () => void editor.splitTab(props.groupId, id, 'bottom') },
    { label: 'Close', action: 'tab-close', separator: true, run: () => closeTab(id, t.path) },
    { label: 'Close others', action: 'tab-close-others', disabled: !others.length, run: () => void closeAll(others) },
    { label: 'Close to the right', action: 'tab-close-right', disabled: !right.length, run: () => void closeAll(right) },
  ]
  if (!t.untitled) {
    items.push(
      { label: 'Copy path', action: 'tab-copy-path', separator: true, run: () => void navigator.clipboard?.writeText(t.path).catch(() => {}) },
      { label: SHOW_IN_FILE_MANAGER, action: 'tab-reveal', run: () => void showInFileManager(t.path) },
    )
    const extra = pluginOnlyItems('editor.tab.menu', { kind: 'file', path: t.path, isDir: false })
    if (extra.length) items.push({ ...extra[0]!, separator: true }, ...extra.slice(1))
  }
  menu.value = { x: e.clientX, y: e.clientY, items }
}
</script>

<template>
  <div class="tabs tk-thin-scrollbar" :class="{ active: isActive, 'has-hide': showHide }" role="tablist" data-tk-part="editor.tabs" :data-group="groupId">
    <div
      v-for="{ id, tab: t } in entries"
      :key="id"
      class="tab"
      :class="{ unsaved: editor.isDirty(t) }"
      role="tab"
      :aria-selected="id === group?.front"
      :title="t.untitled ? 'Not saved yet' : t.path"
      :data-path="t.path"
      :data-id="id"
      @pointerdown.left="$emit('press', $event, id)"
      @click="editor.activateTab(groupId, id)"
      @auxclick.middle="closeTab(id, t.path)"
      @contextmenu="openMenu($event, id, t)"
    >
      <FileIconView class="kind" :icon="iconOf(t.name, false, false, plugins.fileIcons)" />
      <span class="name">{{ t.name }}</span>
      <span v-if="hints.get(t.path)" class="where" :title="t.path">{{ hints.get(t.path) }}</span>
      <span v-if="review.find(t.path)" class="changed" role="img" aria-label="changed by Claude" title="Changed by Claude, waiting for review" data-testid="tab-changed" />
      <span class="slot">
        <span v-if="editor.isDirty(t)" class="dirty" role="img" aria-label="unsaved changes" />
        <button class="close" title="Close" :aria-label="`Close ${t.name}`" @click.stop="closeTab(id, t.path)" @pointerdown.stop>
          <AppIcon :icon="{ path: UI_ICONS.close }" :size="12" />
        </button>
      </span>
    </div>
    <button class="tk-icon-button new" :title="keys.hint('New file', 'file.new')" aria-label="New file" @click="editor.newFile()">
      <AppIcon :icon="{ path: UI_ICONS.plus }" />
    </button>
    <span class="fill" />
    <!-- The buttons stay in view however many tabs there are. -->
    <span class="right">
    <!-- Run and Debug, and what plugins add beside them. -->
    <span class="toolbar" data-tk-part="editor.toolbar"><ActionSlot slot-name="editor.toolbar" /></span>
    <button
      v-if="markdownPreview().available"
      class="tk-icon-button preview"
      :title="markdownPreview().blocked || keys.hint(markdownPreview().showing ? 'Show the text' : 'Preview', 'editor.markdownPreview')"
      :aria-label="markdownPreview().showing ? 'Show the text' : 'Preview'"
      :aria-pressed="markdownPreview().showing"
      :aria-disabled="!!markdownPreview().blocked"
      data-tk-part="editor.preview.button"
      @click="toggleMarkdownPreview()"
    >
      <AppIcon :icon="{ path: markdownPreview().showing ? UI_ICONS.code : UI_ICONS.preview }" />
    </button>
    <!-- A plugin's view of this kind of file, in the preview's place. -->
    <button
      v-if="view.viewer && view.hasText"
      class="tk-icon-button preview"
      :title="view.blocked || keys.hint(view.showing ? 'Show the text' : view.viewer.title, 'editor.fileView')"
      :aria-label="view.showing ? 'Show the text' : view.viewer.title"
      :aria-pressed="view.showing"
      :aria-disabled="!!view.blocked"
      data-testid="file-view-button"
      data-tk-part="editor.view.button"
      @click="toggleFileView()"
    >
      <AppIcon :icon="{ path: view.showing ? UI_ICONS.code : UI_ICONS.preview }" />
    </button>
    <button class="tk-icon-button split" :title="keys.hint('Split the editor', 'editor.split')" aria-label="Split the editor" data-testid="editor-split" @click="editor.splitTab(groupId, group?.front ?? '', 'right')">
      <AppIcon :icon="{ path: UI_ICONS.split }" />
    </button>
    <button v-if="showHide" class="tk-icon-button hide" :title="keys.hint('Hide the editor', 'editor.toggle')" aria-label="Hide the editor" @click="$emit('hide')">
      <AppIcon :icon="{ path: UI_ICONS.chevronRight }" />
    </button>
    </span>
    <ContextMenu v-if="menu" :x="menu.x" :y="menu.y" :items="menu.items" @close="menu = null" />
  </div>
</template>

<style scoped>
.tabs { display: flex; overflow-x: auto; border-bottom: 1px solid var(--tk-border); min-height: 34px; }
.tab { flex: none; display: flex; align-items: center; gap: 6px; padding: 0 6px 0 12px; border-right: 1px solid var(--tk-border); cursor: pointer; color: var(--tk-text-muted); white-space: nowrap; font-size: calc(13px * var(--tk-text-scale)); }
.tab[aria-selected='true'] { background: var(--tk-surface-2); color: var(--tk-text); box-shadow: inset 0 -2px 0 var(--tk-border); }
/* The side being worked in: an accent line under its tab. */
.tabs.active .tab[aria-selected='true'] { box-shadow: inset 0 -2px 0 var(--tk-accent); }
/* One place for the unsaved dot and the close button: the button shows on the current
   or hovered tab, except that an unsaved one shows its dot until hovered. */
.kind { flex: none; color: var(--tk-text-muted); }
.tab[aria-selected='true'] .kind { color: var(--tk-text); }
.where { color: var(--tk-text-muted); opacity: 0.7; font-size: calc(11.5px * var(--tk-text-scale)); }
.changed { flex: none; width: 7px; height: 7px; border-radius: 2px; background: var(--tk-ok); }
.slot { position: relative; flex: none; width: 18px; height: 18px; display: inline-flex; align-items: center; justify-content: center; }
.dirty { width: 7px; height: 7px; border-radius: 50%; background: var(--tk-accent); }
.close { position: absolute; inset: 0; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: min(4px, var(--tk-radius-control)); background: none; color: var(--tk-text-muted); opacity: 0; }
.tab[aria-selected='true']:not(.unsaved) .close, .tab:hover .close, .close:focus-visible { opacity: 1; }
.tab:hover .dirty, .slot:focus-within .dirty { visibility: hidden; }
.close:hover { background: var(--tk-border); color: var(--tk-text); }
.fill { flex: 1; }
.new, .hide, .preview, .split { align-self: center; margin: 0 2px; }
.right { flex: none; position: sticky; right: 0; display: flex; align-items: center; background: var(--tk-bg); }
.toolbar { display: flex; align-items: center; }
.toolbar :deep(.action) { margin: 0 2px; }
.preview[aria-pressed='true'] { background: var(--tk-surface-2); }
</style>
