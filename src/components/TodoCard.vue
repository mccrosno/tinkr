<script setup lang="ts">
// Claude's own to-do list while it works: what's done, what it's on, what's left. Updates
// each time Claude rewrites the list (its TodoWrite tool). It folds to one line, which
// still names what's being worked on; the choice is kept for every chat.
import { computed } from 'vue'
import type { TodoItem } from '../agent/types'
import { UI_ICONS } from '../builtins/icons'
import { useSettings } from '../stores/settings'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ items: TodoItem[] }>()
const done = computed(() => props.items.filter((t) => t.status === 'completed').length)
const current = computed(() => props.items.find((t) => t.status === 'in_progress'))

const settings = useSettings()
const FOLDED = 'chat.todosFolded'
const folded = computed(() => settings.appValue<unknown>(FOLDED, false) === true)
const toggle = () => settings.setAppValue(FOLDED, folded.value ? undefined : true)
</script>

<template>
  <div v-if="items.length" class="todos" data-testid="todos" data-tk-part="chat.todos">
    <button type="button" class="head" :aria-expanded="!folded" @click="toggle">
      <AppIcon :icon="{ path: folded ? UI_ICONS.chevronRight : UI_ICONS.chevronDown }" :size="12" />
      <span class="count" aria-live="polite">{{ done }} of {{ items.length }} done</span>
      <span v-if="folded && current" class="now in_progress"><span class="box" data-tk-part="chat.todos.marker" aria-hidden="true" /><span class="text">{{ current.doing }}</span></span>
    </button>
    <ul v-if="!folded">
      <li v-for="(t, i) in items" :key="i" :class="t.status" :data-tk-state="t.status">
        <span class="box" data-tk-part="chat.todos.marker" aria-hidden="true">{{ t.status === 'completed' ? '✓' : '' }}</span>
        <span class="text">{{ t.status === 'in_progress' ? t.doing : t.text }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.todos { border: 1px solid var(--tk-border); border-radius: min(10px, var(--tk-radius)); background: var(--tk-surface); font-size: calc(13.5px * var(--tk-text-scale)); }
.head { display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0; padding: 8px 14px; border: 0; background: none; color: var(--tk-text-muted); text-align: left; cursor: pointer; }
.head:hover { color: var(--tk-text); }
.head > svg { flex: none; }
.count { flex: none; font-size: calc(11.5px * var(--tk-text-scale)); }
.now { display: flex; align-items: center; gap: 8px; min-width: 0; margin-left: 6px; color: var(--tk-text); }
.now .box { margin-top: 0; }
.now .text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; font-size: calc(13px * var(--tk-text-scale)); }
ul { list-style: none; margin: 0; padding: 0 14px 10px; display: grid; gap: 6px; }
li { display: flex; align-items: flex-start; gap: 10px; color: var(--tk-text); }
.box { flex: none; width: 15px; height: 15px; margin-top: 3px; border-radius: 50%; border: 1.5px solid var(--tk-text-muted); display: grid; place-items: center; font-size: calc(10px * var(--tk-text-scale)); line-height: 1; }
li.completed { color: var(--tk-text-muted); }
li.completed .box { background: var(--tk-ok); border-color: var(--tk-ok); color: var(--tk-on-accent); }
li.in_progress .box, .now .box { border-color: var(--tk-accent); border-top-color: transparent; animation: spin calc(0.9s * var(--tk-motion-loop)) linear infinite; }
li.in_progress .text { font-weight: 600; }
li.pending { color: var(--tk-text-muted); }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { li.in_progress .box, .now .box { animation: none; border-top-color: var(--tk-accent); } }
</style>
