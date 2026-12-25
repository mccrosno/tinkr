<script setup lang="ts">
// One task in the Tasks panel's list: state and name with its time, what it is doing, and
// what kind of thing it is. Attributes and listeners go to the button.
import type { RowState } from '../chat/taskTree'
import AppIcon from './AppIcon.vue'
import TaskState from './TaskState.vue'

defineProps<{ state: RowState; needsYou?: boolean; title: string; doing: string; time: string; icon: string; kind: string; tip?: string }>()
</script>

<template>
  <button type="button" class="card" :class="[state, { asks: needsYou }]" data-tk-part="tasks.row" :title="tip" :data-tk-tip="tip ? 'html' : undefined">
    <TaskState :state="state" :needs-you="needsYou" />
    <span class="main">
      <span class="line">
        <span class="title">{{ title }}</span>
        <span v-if="time" class="time">{{ time }}</span>
      </span>
      <span class="doing">{{ doing }}</span>
      <span class="kind"><AppIcon :icon="{ path: icon }" :size="13" /><span>{{ kind }}</span></span>
    </span>
  </button>
</template>

<style scoped>
.card { display: flex; align-items: flex-start; gap: 9px; width: 100%; min-width: 0; padding: 8px; border: 1px solid transparent; border-radius: var(--tk-radius-sm); background: var(--tk-surface); color: inherit; font: inherit; text-align: left; cursor: pointer; }
.card:hover { border-color: var(--tk-border); background: var(--tk-surface-2); }
.asks { border-color: var(--tk-status-waiting); }
.asks:hover { border-color: var(--tk-status-waiting); }
.main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.line { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.title, .doing, .kind span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.title { flex: 1; font-weight: 600; }
.doing { font-size: calc(12.5px * var(--tk-text-scale)); }
.asks .doing { color: var(--tk-status-waiting); }
.failed .doing { color: var(--tk-danger); }
.time, .kind, .completed .title, .completed .doing, .stopped .title, .stopped .doing { color: var(--tk-text-muted); }
.time { flex: none; font-size: calc(12px * var(--tk-text-scale)); }
.kind { display: flex; align-items: center; gap: 5px; min-width: 0; font-size: calc(12px * var(--tk-text-scale)); }
.kind :deep(svg) { flex: none; }
.folds .kind { padding-right: 24px; }
</style>
