<script setup lang="ts">
// What a plugin's completion offers above the message box. ChatView owns the keys; this
// draws the list and reports clicks.
import { nextTick, ref, watch } from 'vue'
import type { CompletionItem } from '../plugins/api'

const props = defineProps<{ items: CompletionItem[]; active: number }>()
defineEmits<{ pick: [item: CompletionItem] }>()

const list = ref<HTMLElement>()
watch(
  () => props.active,
  async () => {
    await nextTick()
    list.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  },
)
</script>

<template>
  <ul ref="list" class="completion-menu" role="listbox" aria-label="Suggestions" data-tk-part="chat.completionMenu" data-testid="completion-menu">
    <!-- mousedown, not click: the click would first take the focus from the message box. -->
    <li v-for="(item, i) in items" :key="i" role="option" :aria-selected="i === active" :class="{ active: i === active }" @mousedown.prevent="$emit('pick', item)">
      <span class="name">{{ item.label }}</span>
      <span v-if="item.detail" class="detail">{{ item.detail }}</span>
    </li>
  </ul>
</template>

<style scoped>
.completion-menu { position: absolute; left: 12px; right: 12px; bottom: calc(100% - 8px); z-index: 20; max-width: 720px; margin: 0 auto; padding: 4px; max-height: 280px; overflow-y: auto; list-style: none; background: var(--tk-popup); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-popup); box-shadow: var(--tk-shadow); }
li { display: flex; align-items: baseline; gap: 8px; min-width: 0; padding: 5px 8px; border-radius: var(--tk-radius-sm); font-size: calc(13px * var(--tk-text-scale)); cursor: pointer; }
li.active, li:hover { background: var(--tk-surface-2); }
.name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text); }
.detail { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
</style>
