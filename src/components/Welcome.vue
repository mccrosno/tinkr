<script setup lang="ts">
import { useWorkspace } from '../stores/workspace'
import { baseName } from '../workspace/fs'

const ws = useWorkspace()
/** `compact`: the narrow sidebar version (the chat is the main area). */
defineProps<{ compact?: boolean }>()
defineEmits<{ open: [path?: string] }>()
</script>

<template>
  <div class="welcome" data-tk-part="welcome" :class="{ compact }">
    <div class="tk-empty">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z" />
      </svg>
      <strong>No folder open</strong>
      <p>Open one so Claude can read and edit it.</p>
      <button class="tk-button primary" @click="$emit('open')">Open folder…</button>
      <p v-if="ws.error" class="error">{{ ws.error }}</p>
      <section v-if="ws.recent.length" class="recent">
        <h2>Recent</h2>
        <div class="recent-list">
          <button v-for="p in ws.recent" :key="p" class="recent-item" :title="p" @click="$emit('open', p)">
            <strong>{{ baseName(p) }}</strong> <span>{{ p }}</span>
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.welcome { min-width: 0; }
.tk-empty svg { width: 40px; height: 40px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; color: var(--tk-text-muted); }
.tk-empty p { color: var(--tk-text-muted); }
.error { color: var(--tk-danger); margin-top: 12px; }
.recent { width: 100%; max-width: 520px; min-width: 0; margin-top: 24px; text-align: left; }
.recent h2 { font-size: calc(11px * var(--tk-text-scale)); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--tk-text-muted); margin: 0 0 8px; padding: 0; }
.recent-list { display: flex; flex-direction: column; gap: 2px; }
.recent-item { width: 100%; display: flex; gap: 8px; align-items: flex-start; text-align: left; background: none; border: 0; padding: 6px 10px; border-radius: var(--tk-radius-sm); color: var(--tk-text); cursor: pointer; overflow: hidden; }
.recent-item:hover { background: var(--tk-surface-2); }
.recent-item strong { flex: none; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.recent-item span { flex: 1; min-width: 0; max-width: 100%; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* In the Files panel, the path goes under the folder's name. */
.compact .recent-item { flex-direction: column; gap: 0; }
.compact .recent-item span { flex: none; }
</style>
