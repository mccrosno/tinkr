<script setup lang="ts">
// The chat's short view of its tasks: a line per sub-agent still going, then background
// commands, and finished work folded into one line. What goes where is chat/taskTree.ts.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { resultOf, taskBlock, type TaskRow } from '../chat/taskTree'
import { formatDuration, isAgentTask, isLive, taskModel } from '../chat/tasks'
import type { TaskInfo } from '../agent/types'
import { useChat } from '../stores/chat'
import { useLayout } from '../stores/layout'

const emit = defineEmits<{ answer: [taskIds: string[]] }>()
const chat = useChat()
const layout = useLayout()

const now = ref(Date.now())
const timer = setInterval(() => (now.value = Date.now()), 1000)
onBeforeUnmount(() => clearInterval(timer))

// The latest turn's tasks stay after it ends, until the next one starts.
const since = ref(0)
watch(() => chat.sessionId, () => (since.value = 0))
watch(() => chat.turnStartedAt, (at) => at && (since.value = at), { immediate: true })

const open = ref(false)
const block = computed(() =>
  taskBlock(
    chat.tasks.filter((t) => isLive(t) || t.startedAt >= since.value),
    chat.askingTasks,
    (t) => resultOf(chat.stepsOf(t.toolUseId)),
  ),
)
const lines = computed(() => (block.value ? block.value.agents.length + block.value.commands.length : 0))
/** One command on its own needs no box. */
const bare = computed(() => !!block.value && !block.value.agents.length && block.value.commands.length === 1 && !block.value.done)

const took = (t: TaskInfo) => (t.startedAt ? formatDuration((t.endedAt ?? now.value) - t.startedAt) : '')
const rows = computed(() => {
  const b = block.value
  if (!b) return []
  return [...b.agents, ...b.commands]
})
const command = (r: TaskRow) => !isAgentTask(r.task)
</script>

<template>
  <div v-if="block && (lines || block.done)" class="tasks-block" :class="{ bare, folded: !lines && !open }" data-tk-part="chat.tasksLine" data-testid="task-block">
    <button v-if="block.done" type="button" class="fold" :aria-expanded="open" @click="open = !open">{{ open ? '▾' : '▸' }} {{ block.done.label }}</button>
    <template v-for="r in [...(open && block.done ? block.done.rows : []), ...rows]" :key="r.task.id">
      <div class="row" :data-state="r.state">
        <span class="dot" :class="[r.state, { square: command(r) }]" aria-hidden="true" />
        <button type="button" class="main" :title="r.title" @click="layout.show('tasks')">
          <span class="line">
            <span class="name">{{ r.title }}</span>
            <span v-if="r.task.model" class="tk-chip">{{ taskModel(r.task) }}</span>
          </span>
          <span v-if="!command(r) || r.state === 'failed'" class="doing">{{ r.doing }}</span>
        </button>
        <button v-if="r.needsYou" type="button" class="answer" @click="emit('answer', [r.task.id, ...r.hidden.map((h) => h.id)])">Answer</button>
        <span v-else class="time">{{ took(r.task) }}</span>
      </div>
    </template>
    <div v-if="!bare" class="foot">
      <span>{{ block.more }}</span>
      <button type="button" class="open-tasks" @click="layout.show('tasks')">Open Tasks</button>
    </div>
  </div>
</template>

<style scoped>
.tasks-block { align-self: stretch; display: flex; flex-direction: column; padding: 4px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); font-size: calc(12.5px * var(--tk-text-scale)); }
.tasks-block.bare { border: 0; padding: 0; }
.tasks-block.folded { flex-direction: row; justify-content: space-between; }
button { border: 0; background: none; padding: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.row { display: flex; align-items: flex-start; gap: 8px; padding: 3px 6px; min-width: 0; }
.dot { flex: none; width: 8px; height: 8px; margin-top: 5px; border-radius: 50%; background: var(--tk-text-muted); }
.dot.square { border-radius: min(2px, var(--tk-radius-sm)); }
.dot.running { background: var(--tk-accent); animation: pulse calc(1s * var(--tk-motion-loop)) ease-in-out infinite alternate; }
.dot.waiting { background: var(--tk-status-waiting); }
.dot.completed { background: var(--tk-ok); }
.dot.failed { background: var(--tk-danger); }
.main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.line { display: flex; align-items: center; gap: 6px; min-width: 0; }
.name, .doing { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tk-chip { flex: none; }
.doing, .time, .foot, .fold { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.row[data-state='failed'] .doing { color: var(--tk-danger); }
.row[data-state='waiting'] .doing { color: var(--tk-status-waiting); }
.time { flex: none; }
.fold { padding: 3px 6px; }
.foot { display: flex; justify-content: space-between; gap: 8px; padding: 3px 6px; }
.answer, .open-tasks { flex: none; color: var(--tk-accent); font-size: calc(12px * var(--tk-text-scale)); }
@keyframes pulse { to { opacity: 0.3; } }
@media (prefers-reduced-motion: reduce) { .dot.running { animation: none; } }
</style>
