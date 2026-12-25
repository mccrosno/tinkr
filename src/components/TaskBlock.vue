<script setup lang="ts">
// The chat's short view of its tasks: a line per sub-agent still going, then background
// commands, and finished work folded into one line. What goes where is chat/taskTree.ts.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { resultOf, taskBlock, type TaskRow } from '../chat/taskTree'
import { formatDuration, isAgentTask, isLive, taskModel } from '../chat/tasks'
import type { TaskInfo } from '../agent/types'
import { useChat } from '../stores/chat'
import { useLayout } from '../stores/layout'
import { PANEL_ICONS, UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'
import TaskState from './TaskState.vue'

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
/** The "+8 more" line is opened. */
const showRest = ref(false)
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
  return [...b.agents, ...(showRest.value ? b.rest : []), ...b.commands]
})
const command = (r: TaskRow) => !isAgentTask(r.task)
</script>

<template>
  <div v-if="block && (lines || block.done)" class="tasks-block" :class="{ bare, folded: !lines && !open }" data-tk-part="chat.tasksLine" data-testid="task-block">
    <button v-if="block.done" type="button" class="fold" :aria-expanded="open" @click="open = !open">{{ open ? '▾' : '▸' }} {{ block.done.label }}</button>
    <template v-for="r in [...(open && block.done ? block.done.rows : []), ...rows]" :key="r.task.id">
      <div class="row" :data-state="r.state">
        <TaskState :state="r.state" :needs-you="r.needsYou" :size="14" />
        <button type="button" class="main" :title="r.title" @click="layout.show('tasks')">
          <span class="line">
            <span class="name">{{ r.title }}</span>
            <span v-if="!bare" class="kind">
              <AppIcon v-if="command(r)" :icon="{ path: PANEL_ICONS.terminal }" :size="13" title="Command" />
              <template v-else>{{ r.task.model ? taskModel(r.task) : '' }}</template>
            </span>
          </span>
          <span v-if="r.state === 'failed' || (!command(r) && r.doing !== 'Done')" class="doing">{{ r.doing }}</span>
        </button>
        <button v-if="r.needsYou" type="button" class="answer" @click="emit('answer', [r.task.id, ...r.hidden.map((h) => h.id)])">Answer</button>
        <span v-else class="time">{{ took(r.task) }}</span>
      </div>
    </template>
    <div v-if="!bare" class="foot">
      <button v-if="block.more" type="button" class="more" :aria-expanded="showRest" @click="showRest = !showRest">
        <AppIcon class="chevron" :class="{ shut: !showRest }" :icon="{ path: UI_ICONS.chevronDown }" :size="14" />
        <span>{{ block.more }}</span>
      </button>
      <span v-else />
      <button type="button" class="open-tasks tk-icon-button" title="Open Tasks" aria-label="Open Tasks" @click="layout.show('tasks')">
        <AppIcon :icon="{ path: PANEL_ICONS.tasks }" :size="15" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.tasks-block { align-self: stretch; display: flex; flex-direction: column; padding: 4px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); font-size: calc(12.5px * var(--tk-text-scale)); }
.tasks-block.bare { border: 0; padding: 0; }
.tasks-block.folded { flex-direction: row; justify-content: space-between; }
button { border: 0; background: none; padding: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.row { display: flex; align-items: flex-start; gap: 8px; min-width: 0; padding: 4px 6px; border-radius: var(--tk-radius-sm); }
.row:hover { background: var(--tk-surface); }
.row[data-state='waiting'] { background: var(--tk-surface); box-shadow: inset 2px 0 var(--tk-status-waiting); }
.row > :first-child { margin-top: 2px; }
.main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.name, .doing { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.name { font-weight: 600; }
/* The model gives way before the name does. */
.kind { flex: 0 100 auto; display: flex; min-width: 0; overflow: hidden; white-space: nowrap; }
.kind, .doing, .time, .foot, .fold { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.row[data-state='failed'] .doing { color: var(--tk-danger); }
.row[data-state='waiting'] .doing { color: var(--tk-status-waiting); }
.time { flex: none; font-variant-numeric: tabular-nums; }
.fold { padding: 3px 6px; }
.foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 2px; padding: 2px 2px 0 6px; border-top: 1px solid var(--tk-border); }
.more { display: flex; align-items: center; gap: 6px; min-width: 0; }
.more span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.more:hover { color: var(--tk-text); }
.chevron { flex: none; }
.chevron.shut { rotate: -90deg; }
.answer { flex: none; color: var(--tk-accent); font-size: calc(12px * var(--tk-text-scale)); }
.open-tasks { flex: none; }
</style>
