<script setup lang="ts">
// Claude's own to-do list while it works: what's done, what it's on, what's left. Updates
// each time Claude rewrites the list (its TodoWrite tool).
import { computed } from 'vue'
import type { TodoItem } from '../agent/types'

const props = defineProps<{ items: TodoItem[] }>()
const done = computed(() => props.items.filter((t) => t.status === 'completed').length)
</script>

<template>
  <div v-if="items.length" class="todos" data-testid="todos" data-tk-part="chat.todos">
    <div class="count" aria-live="polite">{{ done }} of {{ items.length }} done</div>
    <ul>
      <li v-for="(t, i) in items" :key="i" :class="t.status" :data-tk-state="t.status">
        <span class="box" aria-hidden="true">{{ t.status === 'completed' ? '✓' : '' }}</span>
        <span class="text">{{ t.status === 'in_progress' ? t.doing : t.text }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.todos { border: 1px solid var(--tk-border); border-radius: 10px; padding: 10px 14px; background: var(--tk-surface); font-size: 13.5px; }
.count { font-size: 11.5px; color: var(--tk-text-muted); margin-bottom: 6px; }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
li { display: flex; align-items: flex-start; gap: 10px; color: var(--tk-text); }
.box { flex: none; width: 15px; height: 15px; margin-top: 2px; border-radius: 50%; border: 1.5px solid var(--tk-text-muted); display: grid; place-items: center; font-size: 10px; line-height: 1; }
li.completed { color: var(--tk-text-muted); }
li.completed .box { background: var(--tk-ok); border-color: var(--tk-ok); color: var(--tk-on-accent); }
li.in_progress .box { border-color: var(--tk-accent); border-top-color: transparent; animation: spin 0.9s linear infinite; }
li.in_progress .text { font-weight: 600; }
li.pending { color: var(--tk-text-muted); }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { li.in_progress .box { animation: none; border-top-color: var(--tk-accent); } }
</style>
