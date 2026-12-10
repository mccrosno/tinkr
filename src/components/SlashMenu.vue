<script setup lang="ts">
// The list of slash commands above the message box, while a command name is being typed.
// ChatView owns the keys (arrows, Tab, Enter, Esc); this draws the list and reports clicks.
import { nextTick, ref, watch } from 'vue'
import type { SlashEntry } from '../chat/slash'

const props = defineProps<{ entries: SlashEntry[]; active: number }>()
defineEmits<{ pick: [entry: SlashEntry] }>()

const list = ref<HTMLElement>()

const BADGE: Record<SlashEntry['source'], string> = { tinkr: '', plugin: 'plugin', panel: 'panel', claude: 'Claude Code', agent: 'agent' }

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
  <ul ref="list" class="slash-menu" role="listbox" aria-label="Slash commands" data-tk-part="chat.slashMenu" data-testid="slash-menu">
    <!-- mousedown, not click: the click would first take the focus from the message box. -->
    <li
      v-for="(e, i) in entries"
      :key="`${e.source}:${e.name}`"
      role="option"
      :aria-selected="i === active"
      :class="{ active: i === active }"
      :data-command="e.name"
      @mousedown.prevent="$emit('pick', e)"
    >
      <span class="name">/{{ e.name }}</span>
      <span v-if="e.argumentHint" class="hint">{{ e.argumentHint }}</span>
      <span class="desc">{{ e.description }}</span>
      <span v-if="BADGE[e.source]" class="badge">{{ BADGE[e.source] }}</span>
    </li>
  </ul>
</template>

<style scoped>
.slash-menu { position: absolute; left: 12px; right: 12px; bottom: calc(100% - 8px); z-index: 20; max-width: 720px; margin: 0 auto; padding: 4px; max-height: 280px; overflow-y: auto; list-style: none; background: var(--tk-popup); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-popup); box-shadow: var(--tk-shadow); }
li { display: flex; align-items: baseline; gap: 8px; min-width: 0; padding: 5px 8px; border-radius: var(--tk-radius-sm); font-size: calc(13px * var(--tk-text-scale)); cursor: pointer; }
li.active, li:hover { background: var(--tk-surface-2); }
.name { flex: none; font-family: var(--tk-font-mono); color: var(--tk-text); }
.hint { flex: none; font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.desc { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); }
.badge { flex: none; font-size: calc(11px * var(--tk-text-scale)); color: var(--tk-text-muted); border: 1px solid var(--tk-border); border-radius: min(999px, var(--tk-radius-control)); padding: 0 6px; }
</style>
