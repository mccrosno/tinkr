<script setup lang="ts">
// A task's state as an icon: its shape says it as well as its color.
import { computed } from 'vue'
import type { RowState } from '../chat/taskTree'
import { stateLabel } from '../chat/taskTree'
import { UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ state: RowState; needsYou?: boolean; size?: number }>()
const path = computed(() => {
  if (props.state === 'running') return UI_ICONS.spinner
  if (props.state === 'waiting') return props.needsYou ? UI_ICONS.question : UI_ICONS.hourglass
  if (props.state === 'completed') return UI_ICONS.check
  return props.state === 'failed' ? UI_ICONS.close : UI_ICONS.stop
})
const label = computed(() => stateLabel(props.state, props.needsYou))
</script>

<template>
  <span class="state-icon" :class="state" role="img" :aria-label="label" :title="label"><AppIcon :icon="{ path }" :size="size ?? 16" /></span>
</template>

<style scoped>
.state-icon { flex: none; display: flex; color: var(--tk-text-muted); }
.running { color: var(--tk-accent); }
.waiting { color: var(--tk-status-waiting); }
.completed { color: var(--tk-ok); }
.failed { color: var(--tk-danger); }
.running :deep(svg) { animation: spin calc(1.4s * var(--tk-motion-loop)) linear infinite; }
@keyframes spin { to { rotate: 360deg; } }
@media (prefers-reduced-motion: reduce) { .running :deep(svg) { animation: none; } }
</style>
