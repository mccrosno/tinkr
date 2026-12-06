<script setup lang="ts">
// The line under the newest message while Claude's turn runs: moving dots, what it's
// doing, and a running timer of how long the turn has taken, so a quiet stretch between
// steps doesn't look like a stall. `since` is when the turn started, from its chat.
import { computed, onBeforeUnmount, ref } from 'vue'
import { formatDuration } from '../chat/tasks'
import type { Activity, ActivityDetail } from '../stores/chat'

const props = defineProps<{ activity: Activity; since: number; detail?: ActivityDetail | null }>()

const now = ref(Date.now())
// Twice a second, so that a late tick doesn't make the count skip one.
const timer = setInterval(() => (now.value = Date.now()), 500)
onBeforeUnmount(() => clearInterval(timer))

// `now` can be a tick older than a turn that has just started; the format starts at "0 s".
const elapsed = computed(() => formatDuration(now.value - props.since))
</script>

<template>
  <div class="working" :class="{ waiting: activity.waiting }" data-testid="working" data-tk-part="chat.working" :data-tk-state="activity.waiting ? 'waiting' : undefined">
    <span class="dots" aria-hidden="true"><i /><i /><i /></span>
    <!-- Only the label is announced; a ticking time would be read out every second. -->
    <span role="status">{{ activity.label }}</span>
    <span class="elapsed" data-testid="working-elapsed" aria-hidden="true">{{ elapsed }}</span>
    <!-- Step-by-step progress (Settings): what Claude is thinking, what it has done, who is helping. -->
    <div v-if="detail && (detail.thinking || detail.thinkingTokens || detail.summary || detail.agents.length)" class="detail" data-testid="working-detail">
      <p v-if="detail.thinking" class="thinking-line">{{ detail.thinking }}</p>
      <p v-else-if="detail.thinkingTokens" class="thinking-line">Thinking, about {{ detail.thinkingTokens }} tokens so far</p>
      <p v-if="detail.summary" class="so-far">So far: {{ detail.summary.toLowerCase() }}</p>
      <ul v-if="detail.agents.length" class="agents">
        <li v-for="a in detail.agents" :key="a.id"><strong>{{ a.title }}</strong> <span>{{ a.doing }}</span></li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.working { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 13px; color: var(--tk-text-muted); }
.dots { display: inline-flex; gap: 4px; }
.dots i { width: 6px; height: 6px; border-radius: 50%; background: var(--tk-accent); animation: bounce 1.2s ease-in-out infinite; }
.dots i:nth-child(2) { animation-delay: 0.15s; }
.dots i:nth-child(3) { animation-delay: 0.3s; }
@keyframes bounce {
  0%, 60%, 100% { opacity: 0.3; transform: translateY(0); }
  30% { opacity: 1; transform: translateY(-3px); }
}
/* Waiting on the user: Claude isn't working, so nothing moves. */
.waiting .dots i { animation: none; opacity: 0.6; background: var(--tk-warn); }
.detail { flex-basis: 100%; min-width: 0; margin-left: 30px; font-size: 12.5px; }
.detail p, .detail ul { margin: 2px 0; }
.thinking-line { font-style: italic; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.agents { list-style: none; padding: 0; }
.agents li { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.agents strong { font-weight: 500; color: var(--tk-text); }
.elapsed { font-variant-numeric: tabular-nums; opacity: 0.75; }
@media (prefers-reduced-motion: reduce) {
  .dots i { animation: none; opacity: 0.8; }
}
</style>
