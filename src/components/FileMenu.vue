<script setup lang="ts">
// The files offered above the message box while "@" is being typed. ChatView owns the
// keys (arrows, Tab, Enter, Esc); this draws the list and reports clicks.
import { nextTick, ref, watch } from 'vue'
import type { FileSuggestion } from '../chat/mention'

const props = defineProps<{ files: FileSuggestion[]; active: number }>()
defineEmits<{ pick: [file: FileSuggestion] }>()

const list = ref<HTMLElement>()

// Keep the highlighted row in view as the arrows move it.
watch(
  () => props.active,
  async () => {
    await nextTick()
    list.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  },
)
</script>

<template>
  <ul ref="list" class="file-menu" role="listbox" aria-label="Files" data-tk-part="chat.fileMenu" data-testid="file-menu">
    <!-- mousedown, not click: the click would first take the focus from the message box. -->
    <li v-for="(f, i) in files" :key="f.relative" role="option" :aria-selected="i === active" :class="{ active: i === active }" :title="f.relative" @mousedown.prevent="$emit('pick', f)">
      <span class="name">{{ f.name }}</span>
      <span class="path">{{ f.relative }}</span>
    </li>
  </ul>
</template>

<style scoped>
.file-menu { position: absolute; left: 12px; right: 12px; bottom: calc(100% - 8px); z-index: 20; max-width: 720px; margin: 0 auto; padding: 4px; max-height: 280px; overflow-y: auto; list-style: none; background: var(--tk-popup); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-popup); box-shadow: var(--tk-shadow); }
li { display: flex; align-items: baseline; gap: 8px; min-width: 0; padding: 5px 8px; border-radius: var(--tk-radius-sm); font-size: calc(13px * var(--tk-text-scale)); cursor: pointer; }
li.active, li:hover { background: var(--tk-surface-2); }
.name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--tk-font-mono); color: var(--tk-text); }
.path { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
</style>
