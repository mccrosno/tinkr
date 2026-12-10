<script setup lang="ts">
// A sub-agent's whole conversation, laid out like a chat but read-only: what it was
// asked as the first message, then everything it wrote and every tool it called, each
// call opening to show its input and what came back.
import type { StepEntry } from '../chat/tasks'
import MessageBody from './MessageBody.vue'

defineProps<{ prompt?: string; from: string; steps: StepEntry[]; live: boolean }>()
</script>

<template>
  <div class="transcript" data-tk-part="tasks.transcript">
    <div v-if="prompt" class="asked">
      <span class="from">{{ from }}</span>
      <div class="bubble" data-tk-part="chat.bubble"><MessageBody :text="prompt" own /></div>
    </div>
    <template v-for="s in steps" :key="s.id">
      <MessageBody v-if="s.kind === 'text'" :text="s.summary" />
      <details v-else class="call" :class="s.status" data-tk-part="chat.tool" :data-tk-state="s.status">
        <summary>
          <span class="dot" aria-hidden="true" />
          <span class="name">{{ s.name?.replace(/^mcp__tinkr__/, '') }}</span>
          <span class="what">{{ s.summary }}</span>
        </summary>
        <pre v-if="s.input">{{ s.input }}</pre>
        <template v-if="s.output">
          <span class="label">{{ s.status === 'error' ? 'Error' : 'Result' }}</span>
          <pre>{{ s.output }}</pre>
        </template>
        <span v-else class="label">{{ s.status === 'running' ? 'Running…' : 'No output.' }}</span>
      </details>
    </template>
    <p v-if="!steps.length" class="label">{{ live ? 'Starting…' : "Nothing was kept of what it did." }}</p>
  </div>
</template>

<style scoped>
.transcript { display: flex; flex-direction: column; gap: 10px; min-width: 0; user-select: text; }
.asked { align-self: flex-end; display: flex; flex-direction: column; align-items: flex-end; gap: 3px; max-width: 90%; min-width: 0; }
.from, .label { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.bubble { max-width: 100%; padding: 8px 12px; background: var(--tk-user-bubble); color: var(--tk-user-bubble-text); border-radius: var(--tk-radius); overflow-wrap: anywhere; }
.call { min-width: 0; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); }
.call summary { display: flex; align-items: center; gap: 8px; min-width: 0; cursor: pointer; list-style: none; }
.call summary::-webkit-details-marker { display: none; }
.dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--tk-ok); }
.call.running .dot { background: var(--tk-accent); animation: pulse calc(1s * var(--tk-motion-loop)) ease-in-out infinite alternate; }
.call.error .dot { background: var(--tk-danger); }
.name { flex: none; color: var(--tk-text); }
.what { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); }
pre { max-height: 260px; margin: 4px 0; padding: 6px 8px; overflow: auto; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); color: var(--tk-text); font-size: calc(12px * var(--tk-text-scale)); white-space: pre-wrap; overflow-wrap: anywhere; }
@keyframes pulse { to { opacity: 0.3; } }
@media (prefers-reduced-motion: reduce) { .call.running .dot { animation: none; } }
</style>
