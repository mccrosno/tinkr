<script setup lang="ts">
import { UI_ICONS } from '../builtins/icons'
import { closeFile as close } from '../editor/closeFile'
import { markdownPreview, toggleMarkdownPreview } from '../editor/markdownPreview'
import { useEditor } from '../stores/editor'
import { useKeybindings } from '../stores/keybindings'
import AppIcon from './AppIcon.vue'

const editor = useEditor()
const keys = useKeybindings()
defineEmits<{ hide: [] }>()
</script>

<template>
  <div class="tabs tk-thin-scrollbar" role="tablist" data-tk-part="editor.tabs">
    <div
      v-for="t in editor.tabs"
      :key="t.path"
      class="tab"
      :class="{ unsaved: editor.isDirty(t) }"
      role="tab"
      :aria-selected="t.path === editor.activePath"
      :title="t.untitled ? 'Not saved yet' : t.path"
      :data-path="t.path"
      @click="editor.activePath = t.path"
      @auxclick.middle="close(t.path)"
    >
      <span class="name">{{ t.name }}</span>
      <span class="slot">
        <span v-if="editor.isDirty(t)" class="dirty" role="img" aria-label="unsaved changes" />
        <button class="close" title="Close" :aria-label="`Close ${t.name}`" @click.stop="close(t.path)">
          <AppIcon :icon="{ path: UI_ICONS.close }" :size="12" />
        </button>
      </span>
    </div>
    <button class="tk-icon-button new" :title="keys.hint('New file', 'file.new')" aria-label="New file" @click="editor.newFile()">
      <AppIcon :icon="{ path: UI_ICONS.plus }" />
    </button>
    <span class="fill" />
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
    <button class="tk-icon-button hide" :title="keys.hint('Hide the editor', 'editor.toggle')" aria-label="Hide the editor" @click="$emit('hide')">
      <AppIcon :icon="{ path: UI_ICONS.chevronRight }" />
    </button>
  </div>
</template>

<style scoped>
.tabs { display: flex; overflow-x: auto; border-bottom: 1px solid var(--tk-border); min-height: 34px; }
.tab { flex: none; display: flex; align-items: center; gap: 6px; padding: 0 6px 0 12px; border-right: 1px solid var(--tk-border); cursor: pointer; color: var(--tk-text-muted); white-space: nowrap; font-size: 13px; }
.tab[aria-selected='true'] { background: var(--tk-surface-2); color: var(--tk-text); box-shadow: inset 0 2px 0 var(--tk-accent); }
/* One place for the unsaved dot and the close button: the button shows on the current
   or hovered tab, except that an unsaved one shows its dot until hovered. */
.slot { position: relative; flex: none; width: 18px; height: 18px; display: inline-flex; align-items: center; justify-content: center; }
.dirty { width: 7px; height: 7px; border-radius: 50%; background: var(--tk-accent); }
.close { position: absolute; inset: 0; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 0; border-radius: 4px; background: none; color: var(--tk-text-muted); opacity: 0; }
.tab[aria-selected='true']:not(.unsaved) .close, .tab:hover .close, .close:focus-visible { opacity: 1; }
.tab:hover .dirty, .slot:focus-within .dirty { visibility: hidden; }
.close:hover { background: var(--tk-border); color: var(--tk-text); }
.fill { flex: 1; }
.new, .hide, .preview { align-self: center; margin: 0 2px; }
.preview { position: sticky; right: 32px; background: var(--tk-bg); }
.preview[aria-pressed='true'] { background: var(--tk-surface-2); }
.hide { position: sticky; right: 0; background: var(--tk-bg); }
</style>
