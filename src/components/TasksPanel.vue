<script setup lang="ts">
// The Tasks panel: background commands and sub-agents, grouped by the chat that started
// them. A row shows what it is, its model, what it's doing and how long. Opening one
// shows its whole conversation like a chat, with ways to carry it on.
import { prefs } from '../app/preferences'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { type StepEntry, carryOnPrompt, formatDuration, formatTokens, isAgentTask, isLive, rowTip, statusLabel, taskKind, taskModel, taskTitle } from '../chat/tasks'
import { modelLabel, modelPickerOptions } from '../chat/models'
import type { TaskInfo } from '../agent/types'
import { useChat } from '../stores/chat'
import { useLayout } from '../stores/layout'
import { chooseModel, chosenModel, runHistory, backgroundRuns, MODEL_LADDER } from '../plugins/backgroundTasks'
import { UI_ICONS } from '../builtins/icons'
import { slotItems } from '../plugins/menuActions'
import type { ActionTarget } from '../plugins/api'
import AppIcon from './AppIcon.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import PickerMenu from './PickerMenu.vue'
import TaskTranscript from './TaskTranscript.vue'
import TreeLines from './TreeLines.vue'
import MessageBody from './MessageBody.vue'
import { resultOf, taskRows } from '../chat/taskTree'

const chat = useChat()
const layout = useLayout()

// A reopened chat's sub-agents are read from disk when it comes on screen.
watch(() => chat.sessionId, () => void chat.loadSavedTasks(), { immediate: true })

const now = ref(Date.now())
const timer = setInterval(() => (now.value = Date.now()), 1000)
onBeforeUnmount(() => clearInterval(timer))

const groups = computed(() => chat.taskGroups)

/** Rows folded shut. */
const shut = ref(new Set<string>())
function fold(id: string) {
  const next = new Set(shut.value)
  if (!next.delete(id)) next.add(id)
  shut.value = next
}
const trees = computed(() =>
  groups.value.map((g) => ({ ...g, rows: taskRows(g.tasks, shut.value, g.asking, (t) => resultOf(chat.stepsOf(t.toolUseId, g.key))) })),
)

/** The task being looked at, or null for the list. */
const open = ref<{ key: string; id: string } | null>(null)
const group = computed(() => groups.value.find((g) => g.key === open.value?.key))
const task = computed(() => group.value?.tasks.find((t) => t.id === open.value?.id) ?? null)
const steps = computed(() => chat.stepsOf(task.value?.toolUseId, open.value?.key))

// A time of 0 is a saved task, whose times weren't kept.
const took = (t: TaskInfo) => (t.startedAt ? formatDuration((t.endedAt ?? now.value) - t.startedAt) : '')
/** "4 tools · 42k", leaving out what wasn't reported. */
const counts = (t: TaskInfo) =>
  [t.toolUses ? `${t.toolUses} ${t.toolUses === 1 ? 'tool' : 'tools'}` : '', t.tokens ? formatTokens(t.tokens).replace(' tokens', '') : ''].filter(Boolean).join(' · ')
const result = computed(() => (task.value && !isLive(task.value) && isAgentTask(task.value) ? resultOf(steps.value) : ''))
const numbers = (t: TaskInfo) =>
  [took(t), t.toolUses ? `${t.toolUses} tool ${t.toolUses === 1 ? 'call' : 'calls'}` : null, t.tokens ? formatTokens(t.tokens) : null].filter(Boolean).join(' · ')

/** Only a turn that is still running can stop or move one of its tasks. */
const canStop = computed(() => !!task.value && isLive(task.value) && !!group.value?.busy && !task.value.noStop)
const canBackground = computed(() => canStop.value && !task.value!.background && !!task.value!.toolUseId && !!group.value?.claude)

const wide = ref(false)
function widen() {
  wide.value = !wide.value
  layout.resize('tasks', 'width', wide.value ? Math.round((window.innerWidth * prefs.tasksWidePercent.get()) / 100) : 340)
}

// The ⋯ menu of the task or plugin run that is open. Plugins add to it ("tasks.menu").
const more = ref<{ x: number; y: number; items: MenuItem[] } | null>(null)
const moreButton = ref<HTMLElement | null>(null)
function toggleMore(e: MouseEvent, target: ActionTarget) {
  if (more.value) return void (more.value = null)
  moreButton.value = e.currentTarget as HTMLElement
  const r = moreButton.value.getBoundingClientRect()
  const items: MenuItem[] = []
  if (target.kind === 'task' && target.type !== 'plugin' && canBackground.value) {
    const id = task.value!.toolUseId!
    const key = open.value!.key
    items.push({ label: 'Send to background', title: 'Claude carries on without waiting, and is told when it finishes', action: 'background', run: () => void chat.backgroundTool(id, key) })
  }
  items.push(...slotItems('tasks.menu', target))
  more.value = { x: r.right - 200, y: r.bottom + 4, items }
}

// Carrying a sub-agent on in a chat of its own.
const claudeModels = computed(() => modelPickerOptions(chat.modelsOf('claude'), null))
const converting = ref(false)
watch(open, () => (converting.value = false))
function runAgain(model: string) {
  const t = task.value!
  void chat.openAsChat(open.value!.key, { title: t.description, prompt: t.prompt ?? t.description, model })
  layout.show('chat')
}
async function convert(stopOriginal: boolean) {
  const t = task.value!
  const key = open.value!.key
  // Left running, the original is still on it; stopped, the new chat takes over.
  const prompt = carryOnPrompt(t, steps.value, isLive(t) && !stopOriginal)
  converting.value = false
  if (stopOriginal) await chat.stopTask(t.id, key)
  await chat.openAsChat(key, { title: t.description, prompt })
  layout.show('chat')
}
// Plugins' runs, apart from any chat.
const openRun = ref<number | null>(null)
const run = computed(() => runHistory.find((r) => r.key === openRun.value) ?? null)
const runTook = (r: (typeof runHistory)[number]) => formatDuration((r.endedAt ?? now.value) - r.startedAt)
const RUN_STATUS = { running: 'Running', completed: 'Done', failed: 'Failed', stopped: 'Stopped' }
const familyName = (m: string) => (MODEL_LADDER.includes(m) ? m[0]!.toUpperCase() + m.slice(1) : m)
const runModels = [{ value: '', label: 'Auto model' }, ...MODEL_LADDER.map((m) => ({ value: m, label: familyName(m) }))]
const stopRun = (key: number) => backgroundRuns.find((r) => r.key === key)?.stop()
const modelName = (t: TaskInfo) => {
  const listed = chat.modelsOf('claude').find((m) => m.resolvedModel === t.model)
  return listed ? modelLabel(listed).replace(' (latest)', '') : taskModel(t)
}
</script>

<template>
  <section class="tasks" data-tk-part="tasks" data-testid="tasks">
    <template v-if="run">
      <header class="bar" data-tk-part="tasks.header">
        <button type="button" class="tk-icon-button" aria-label="All tasks" title="All tasks" @click="openRun = null"><AppIcon :icon="{ path: UI_ICONS.back }" :size="18" /></button>
        <span class="dot" :class="run.status" aria-hidden="true" />
        <h2 :title="run.title">{{ run.title }}</h2>
        <button v-if="run.status === 'running'" type="button" class="tk-icon-button stop" title="Stop" aria-label="Stop" @click="stopRun(run.key)"><AppIcon :icon="{ path: UI_ICONS.stop }" :size="18" /></button>
        <button type="button" class="tk-icon-button" :title="wide ? 'Narrow the panel' : 'Widen the panel'" :aria-label="wide ? 'Narrow the panel' : 'Widen the panel'" @click="widen"><AppIcon :icon="{ path: wide ? UI_ICONS.narrow : UI_ICONS.widen }" :size="16" /></button>
        <button type="button" class="tk-icon-button" aria-label="Task options" title="Task options" aria-haspopup="menu" :aria-expanded="!!more" @click="toggleMore($event, { kind: 'task', title: run.title, type: 'plugin', status: run.status })"><AppIcon :icon="{ path: UI_ICONS.more }" :size="18" /></button>
      </header>
      <div class="detail">
        <p class="meta">Plugin {{ run.plugin }}, about {{ run.about }} · {{ familyName(run.model) }} · <span :class="['state', run.status]">{{ RUN_STATUS[run.status] }}</span> · {{ runTook(run) }}</p>
        <p v-if="run.error" class="error">{{ run.error }}</p>
        <TaskTranscript :prompt="run.prompt" :from="`The plugin ${run.plugin}`" :steps="[...(run.steps as StepEntry[]), ...(run.answer ? [{ id: 'answer', kind: 'text' as const, summary: '```json\n' + run.answer + '\n```' }] : [])]" :live="run.status === 'running'" />
      </div>
      <footer class="foot">
        <span class="meta">Model for this task from now on</span>
        <PickerMenu label="Model for this task" :value="chosenModel(run.plugin, run.task)" :options="runModels" @pick="chooseModel(run.plugin, run.task, $event)" />
      </footer>
    </template>

    <template v-else-if="task">
      <header class="bar" data-tk-part="tasks.header">
        <button type="button" class="tk-icon-button" data-testid="tasks-back" aria-label="All tasks" title="All tasks" @click="open = null"><AppIcon :icon="{ path: UI_ICONS.back }" :size="18" /></button>
        <span class="dot" :class="task.status" aria-hidden="true" />
        <h2 :title="taskTitle(task)">{{ taskTitle(task) }}</h2>
        <button v-if="canStop" type="button" class="tk-icon-button stop" data-testid="task-stop" title="Stop" aria-label="Stop" @click="chat.stopTask(task.id, open!.key)"><AppIcon :icon="{ path: UI_ICONS.stop }" :size="18" /></button>
        <button type="button" class="tk-icon-button" :title="wide ? 'Narrow the panel' : 'Widen the panel'" :aria-label="wide ? 'Narrow the panel' : 'Widen the panel'" @click="widen"><AppIcon :icon="{ path: wide ? UI_ICONS.narrow : UI_ICONS.widen }" :size="16" /></button>
        <button type="button" class="tk-icon-button" data-testid="task-menu" aria-label="Task options" title="Task options" aria-haspopup="menu" :aria-expanded="!!more" @click="toggleMore($event, { kind: 'task', title: taskTitle(task), type: isAgentTask(task) ? 'agent' : 'command', status: task.status })"><AppIcon :icon="{ path: UI_ICONS.more }" :size="18" /></button>
      </header>
      <div class="detail">
        <p class="meta">
          {{ taskKind(task) }}<template v-if="task.model"> · {{ modelName(task) }}</template> · <span :class="['state', task.status]">{{ statusLabel(task) }}</span>
          <template v-if="numbers(task)"> · {{ numbers(task) }}</template>
          <template v-if="!task.background && isLive(task)"> · Claude is waiting for it</template>
        </p>
        <p v-if="task.error" class="error">{{ task.error }}</p>
        <template v-if="isAgentTask(task) && result">
          <div class="result"><span class="meta">Result</span><MessageBody :text="result" /></div>
          <details><summary class="meta">Instructions and steps</summary><TaskTranscript :prompt="task.prompt" :from="`${chat.agentLabel}, from ${group!.title}`" :steps="steps" :live="isLive(task)" /></details>
        </template>
        <TaskTranscript v-else-if="isAgentTask(task)" :prompt="task.prompt" :from="`${chat.agentLabel}, from ${group!.title}`" :steps="steps" :live="isLive(task)" />
        <template v-else>
          <pre v-if="task.prompt" class="command">{{ task.prompt }}</pre>
          <p class="meta">{{ task.summary || 'Its output goes back to the chat when it ends.' }}</p>
        </template>
      </div>
      <footer v-if="isAgentTask(task) && task.prompt" class="foot">
        <template v-if="converting">
          <span class="meta">It is still running. Stop it?</span>
          <button type="button" class="tk-button primary" @click="convert(true)">Stop it and convert</button>
          <button type="button" class="tk-button" @click="convert(false)">Keep it running</button>
          <button type="button" class="tk-button" @click="converting = false">Cancel</button>
        </template>
        <template v-else>
          <PickerMenu v-if="group!.claude && claudeModels.length" label="Run again on" value="" :options="[{ value: '', label: 'Run again on…', disabled: true }, ...claudeModels]" title="Start a chat with the same instructions" @pick="runAgain" />
          <span class="spacer" />
          <button type="button" class="quiet" title="Open a chat that has its instructions and what it did" @click="canStop ? (converting = true) : convert(false)">Convert to chat</button>
        </template>
      </footer>
    </template>

    <div v-else-if="groups.length || runHistory.length" class="groups">
      <div v-for="g in trees" :key="g.key" class="group" data-tk-part="tasks.group">
        <h2 class="group-title" :title="g.title">{{ g.title }}</h2>
        <ul>
          <li v-for="r in g.rows" :key="r.task.id" :style="{ '--depth': r.depth }">
            <TreeLines :depth="r.depth" :last="r.last" :rails="r.rails" :nested="r.nested" :open="r.open" />
            <button type="button" class="row" :class="r.state" :data-task="r.task.id" data-tk-part="tasks.row" :data-tk-state="r.task.status" :title="rowTip(r.title, r.doing)" data-tk-tip="html" :aria-description="r.doing" @click="open = { key: g.key, id: r.task.id }">
              <span class="dot" :class="{ square: !isAgentTask(r.task) }" aria-hidden="true" />
              <span class="main">
                <span class="line">
                  <span class="title">{{ r.title }}</span>
                  <span v-if="r.task.model" class="tk-chip">{{ modelName(r.task) }}</span>
                </span>
                <span class="doing">{{ r.doing }}</span>
              </span>
              <span class="time">{{ took(r.task) }}<span v-if="counts(r.task)">{{ counts(r.task) }}</span></span>
            </button>
            <span v-if="r.hidden.length" class="inside">
              <span v-for="h in r.hidden.slice(0, 5)" :key="h.id" class="small" :class="h.state" />
              {{ r.hidden.length }}
            </span>
            <button v-if="r.nested" type="button" class="caret" :class="{ shut: !r.open }" :aria-expanded="r.open" :aria-label="`${r.open ? 'Hide' : 'Show'} the tasks under ${r.title}`" @click="fold(r.task.id)">
              <AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="14" />
            </button>
          </li>
        </ul>
      </div>
      <div v-if="runHistory.length" class="group" data-tk-part="tasks.group">
        <h2 class="group-title">Plugins</h2>
        <button v-for="r in runHistory" :key="r.key" type="button" class="row" :class="r.status" data-tk-part="tasks.row" :data-tk-state="r.status" data-tk-tip="html" :title="rowTip(r.title, `${r.plugin} · ${RUN_STATUS[r.status]}`)" :aria-description="`${r.plugin} · ${RUN_STATUS[r.status]}`" @click="openRun = r.key">
          <span class="dot" aria-hidden="true" />
          <span class="main">
            <span class="line">
              <span class="title">{{ r.title }}</span>
              <span class="tk-chip">{{ familyName(r.model) }}</span>
            </span>
            <span class="doing">{{ r.plugin }} · {{ RUN_STATUS[r.status] }}</span>
          </span>
          <span class="time">{{ runTook(r) }}</span>
        </button>
      </div>
    </div>
    <div v-else class="tk-empty">
      <span>Background commands and sub-agents appear here as they work.</span>
    </div>
    <ContextMenu v-if="more" v-bind="more" :anchor="moreButton" @close="more = null" />
  </section>
</template>

<style scoped>
.tasks { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; font-size: calc(13px * var(--tk-text-scale)); }
.bar, .foot { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px 10px; }
.bar { flex-wrap: nowrap; padding-bottom: 12px; border-bottom: 1px solid var(--tk-border); }
.bar h2 { flex: 1; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: calc(13px * var(--tk-text-scale)); font-weight: 600; }
.bar .dot { margin: 0; }
.dot.running, .dot.paused { background: var(--tk-accent); animation: pulse calc(1s * var(--tk-motion-loop)) ease-in-out infinite alternate; }
.dot.completed { background: var(--tk-ok); }
.dot.failed { background: var(--tk-danger); }
.stop:hover:not(:disabled) { color: var(--tk-danger); }
.quiet { padding: 2px 4px; border: 0; background: none; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); cursor: pointer; }
.quiet:hover { color: var(--tk-text); }
.foot { border-top: 1px solid var(--tk-border); }
.spacer { flex: 1; }
.groups { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; padding: 10px; }
ul { list-style: none; margin: 0; padding: 0; --indent: 22px; --dot-y: 11px; --line: var(--tk-tree-width); --tree-x: 10px; }
li { position: relative; display: flex; align-items: center; padding-left: calc(var(--depth, 0) * var(--indent)); border-radius: var(--tk-radius-sm); }
li:hover { background: var(--tk-surface-2); }
.tasks { container-type: inline-size; }
@container (max-width: 260px) { ul { --indent: 15px; } }
li .row { flex: 1; }
.dot.square { border-radius: min(2px, var(--tk-radius-sm)); }
li .row .dot { position: relative; z-index: 2; }
.waiting .dot { background: var(--tk-status-waiting); }
.time { display: flex; flex-direction: column; align-items: flex-end; }
.inside { flex: none; display: flex; align-items: center; gap: 4px; padding: 1px 7px; border: 1px solid var(--tk-border); border-radius: min(999px, var(--tk-radius-control)); color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); }
.small { width: 6px; height: 6px; border-radius: 50%; background: var(--tk-text-muted); }
.small.running { background: var(--tk-accent); }
.small.waiting { background: var(--tk-status-waiting); }
.small.completed { background: var(--tk-ok); }
.small.failed { background: var(--tk-danger); }
.caret { flex: none; display: flex; padding: 4px; border: 0; background: none; color: var(--tk-text-muted); cursor: pointer; }
.caret.shut { rotate: -90deg; }
.result { padding: 8px; border-radius: var(--tk-radius-sm); background: var(--tk-surface-2); }
.group { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.group-title { margin: 0; padding: 0 6px 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); font-weight: 600; }
.row { display: flex; align-items: flex-start; gap: 8px; min-width: 0; padding: 6px; border: 0; border-radius: var(--tk-radius-sm); background: none; color: inherit; font-size: inherit; text-align: left; cursor: pointer; }
.dot { flex: none; width: 8px; height: 8px; margin-top: 5px; border-radius: 50%; background: var(--tk-text-muted); }
.running .dot, .paused .dot { background: var(--tk-accent); animation: pulse calc(1s * var(--tk-motion-loop)) ease-in-out infinite alternate; }
.completed .dot { background: var(--tk-ok); }
.failed .dot { background: var(--tk-danger); }
.main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.line { display: flex; align-items: center; gap: 6px; min-width: 0; }
.title, .doing { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.line .tk-chip { flex: none; }
.doing, .time, .meta { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.time { flex: none; margin-top: 2px; }
.meta { margin: 0; }
.detail { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding: 10px 12px; }
.detail > * { flex: none; }
.state.running { color: var(--tk-accent); }
.state.completed { color: var(--tk-ok); }
.state.failed, .error { color: var(--tk-danger); }
.error { margin: 0; }
.command { margin: 0; padding: 6px 8px; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); white-space: pre-wrap; overflow-wrap: anywhere; font-size: calc(12px * var(--tk-text-scale)); }
@keyframes pulse { to { opacity: 0.3; } }
@media (prefers-reduced-motion: reduce) { .dot.running, .dot.paused, .running .dot, .paused .dot { animation: none; } }
</style>
