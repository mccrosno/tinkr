<script setup lang="ts">
// The Tasks panel: background commands and sub-agents, grouped by the chat that started
// them. A card shows its state, what it's doing, how long and what it is; the list can be
// narrowed by state. Opening one shows its result, steps and instructions, with ways to
// carry it on.
import { prefs } from '../app/preferences'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { type StepEntry, carryOnPrompt, formatDuration, formatTokens, isAgentTask, isLive, rowTip, taskKind, taskModel, taskTitle } from '../chat/tasks'
import { modelLabel, modelPickerOptions } from '../chat/models'
import type { TaskInfo } from '../agent/types'
import { useChat } from '../stores/chat'
import { useLayout } from '../stores/layout'
import { chooseModel, chosenModel, runHistory, backgroundRuns, MODEL_LADDER } from '../plugins/backgroundTasks'
import { PANEL_ICONS, UI_ICONS } from '../builtins/icons'
import { slotItems } from '../plugins/menuActions'
import type { ActionTarget } from '../plugins/api'
import AppIcon from './AppIcon.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import PermissionCard from './PermissionCard.vue'
import PickerMenu from './PickerMenu.vue'
import QuestionCard from './QuestionCard.vue'
import TaskTranscript from './TaskTranscript.vue'
import TaskCard from './TaskCard.vue'
import TaskState from './TaskState.vue'
import MessageBody from './MessageBody.vue'
import { type RowState, type TaskFilter, type TaskRow, counted, filterRows, matchesFilter, resultOf, stateLabel, taskRows } from '../chat/taskTree'

const chat = useChat()
const layout = useLayout()

// A reopened chat's sub-agents are read from disk when it comes on screen.
watch(() => chat.sessionId, () => void chat.loadSavedTasks(), { immediate: true })

const now = ref(Date.now())
const timer = setInterval(() => (now.value = Date.now()), 1000)
onBeforeUnmount(() => clearInterval(timer))

const groups = computed(() => chat.taskGroups)

/** Rows and chats folded shut. */
const shut = ref(new Set<string>())
const shutGroups = ref(new Set<string>())
const toggled = (set: Set<string>, id: string) => {
  const next = new Set(set)
  if (!next.delete(id)) next.add(id)
  return next
}

const filter = ref<TaskFilter>('all')
const PLUGINS = 'plugins'
/**
 * The cards a task's agent is waiting on. They are the chat's own cards, so answering here
 * is answering there, and plugins are kept off them in both places.
 */
const asksOf = (key: string, taskId: string) =>
  (chat.openChatBy(key)?.messages ?? []).flatMap((m) => (m.permission?.state === 'pending' && m.permission.agentId === taskId ? [m.permission] : []))
/** Every task with its row, folded or not: what the filters count and pick from. */
const unfolded = computed(() =>
  groups.value.map((g) => ({ ...g, all: taskRows(g.tasks, new Set(), g.asking, (t) => resultOf(chat.stepsOf(t.toolUseId, g.key))) })),
)
// A filter looks past what is folded, so nothing it counts can be out of sight.
const trees = computed(() =>
  unfolded.value
    .map((g) => ({
      ...g,
      rows: filter.value === 'all' ? taskRows(g.tasks, shut.value, g.asking, (t) => resultOf(chat.stepsOf(t.toolUseId, g.key))) : filterRows(g.all, filter.value),
    }))
    .filter((g) => g.rows.length),
)
const runs = computed(() => runHistory.filter((r) => matchesFilter({ state: r.status, needsYou: false }, filter.value)))
const filters = computed(() => {
  const all = [...unfolded.value.flatMap((g) => g.all), ...runHistory.map((r) => ({ state: r.status as RowState, needsYou: false }))]
  const of = (id: TaskFilter, label: string, icon: string) => ({ id, label, icon, count: all.filter((r) => matchesFilter(r, id)).length })
  return [of('all', 'All tasks', PANEL_ICONS.tasks), of('needsYou', 'Needs you', UI_ICONS.question), of('running', 'Running', UI_ICONS.spinner), of('failed', 'Failed', UI_ICONS.close)]
})
const groupOpen = (key: string) => filter.value !== 'all' || !shutGroups.value.has(key)
const hiddenText = (r: TaskRow) => {
  const running = r.hidden.filter((h) => h.state === 'running').length
  const failed = r.hidden.filter((h) => h.state === 'failed').length
  return [`${r.hidden.length} under it`, running && `${running} running`, failed && `${failed} failed`].filter(Boolean).join(', ')
}
const kindOf = (t: TaskInfo) => (isAgentTask(t) ? 'Agent' : taskKind(t))
const cardKind = (r: TaskRow) => [kindOf(r.task), r.task.model ? modelName(r.task) : '', r.hidden.length ? hiddenText(r) : ''].filter(Boolean).join(' · ')
const kindIcon = (t: TaskInfo) => (isAgentTask(t) ? UI_ICONS.agent : PANEL_ICONS.terminal)

/** The task being looked at, or null for the list. */
const open = ref<{ key: string; id: string } | null>(null)
const group = computed(() => groups.value.find((g) => g.key === open.value?.key))
const task = computed(() => group.value?.tasks.find((t) => t.id === open.value?.id) ?? null)
const steps = computed(() => chat.stepsOf(task.value?.toolUseId, open.value?.key))

// A time of 0 is a saved task, whose times weren't kept.
const took = (t: TaskInfo) => (t.startedAt ? formatDuration((t.endedAt ?? now.value) - t.startedAt) : '')
const result = computed(() => (task.value && !isLive(task.value) && isAgentTask(task.value) ? resultOf(steps.value) : ''))
/** The open task's row, which says its state and what it is doing as the list does. */
const openRow = computed(() => unfolded.value.find((g) => g.key === open.value?.key)?.all.find((r) => r.task.id === task.value?.id) ?? null)
/** What was reported of it: what a saved task or a command doesn't have is left out. */
const stats = (t: TaskInfo) =>
  [
    { label: 'Time', value: took(t) },
    { label: 'Tools', value: t.toolUses ? String(t.toolUses) : '' },
    { label: 'Tokens', value: t.tokens ? formatTokens(t.tokens).replace(' tokens', '') : '' },
    { label: 'Model', value: t.model ? modelName(t) : '' },
  ].filter((x) => x.value)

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
        <TaskState :state="run.status" />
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
        <h2 :title="taskTitle(task)">{{ taskTitle(task) }}</h2>
        <button v-if="canStop" type="button" class="tk-icon-button stop" data-testid="task-stop" title="Stop" aria-label="Stop" @click="chat.stopTask(task.id, open!.key)"><AppIcon :icon="{ path: UI_ICONS.stop }" :size="18" /></button>
        <button type="button" class="tk-icon-button" :title="wide ? 'Narrow the panel' : 'Widen the panel'" :aria-label="wide ? 'Narrow the panel' : 'Widen the panel'" @click="widen"><AppIcon :icon="{ path: wide ? UI_ICONS.narrow : UI_ICONS.widen }" :size="16" /></button>
        <button type="button" class="tk-icon-button" data-testid="task-menu" aria-label="Task options" title="Task options" aria-haspopup="menu" :aria-expanded="!!more" @click="toggleMore($event, { kind: 'task', title: taskTitle(task), type: isAgentTask(task) ? 'agent' : 'command', status: task.status })"><AppIcon :icon="{ path: UI_ICONS.more }" :size="18" /></button>
      </header>
      <div class="summary" data-tk-part="tasks.summary">
        <p v-if="openRow" class="state" :class="openRow.state">
          <TaskState :state="openRow.state" :needs-you="openRow.needsYou" />
          <span>{{ stateLabel(openRow.state, openRow.needsYou) }}</span>
          <span class="meta">{{ kindOf(task) }}<template v-if="!task.background && isLive(task)"> · Claude is waiting for it</template></span>
        </p>
        <p v-if="openRow && isLive(task) && !openRow.needsYou" class="meta">{{ openRow.doing }}</p>
        <p v-if="task.error" class="error">{{ task.error }}</p>
        <template v-for="p in asksOf(open!.key, task.id)" :key="p.requestId">
          <QuestionCard v-if="p.questions" class="ask" :request="p" />
          <PermissionCard v-else class="ask" :request="p" />
        </template>
        <dl v-if="stats(task).length" class="stats">
          <div v-for="x in stats(task)" :key="x.label"><dt>{{ x.label }}</dt><dd :title="x.value">{{ x.value }}</dd></div>
        </dl>
      </div>
      <div :key="task.id" class="detail">
        <template v-if="isAgentTask(task)">
          <details v-if="result" class="section" open>
            <summary><AppIcon :icon="{ path: UI_ICONS.document }" :size="16" /><span>Result</span><AppIcon class="chevron" :icon="{ path: UI_ICONS.chevronDown }" :size="14" /></summary>
            <div class="body"><MessageBody :text="result" /></div>
          </details>
          <details class="section" :open="!result">
            <summary><AppIcon :icon="{ path: PANEL_ICONS.tasks }" :size="16" /><span>Steps</span><span v-if="steps.length" class="meta">{{ steps.length }}</span><AppIcon class="chevron" :icon="{ path: UI_ICONS.chevronDown }" :size="14" /></summary>
            <div class="body"><TaskTranscript from="" :steps="steps" :live="isLive(task)" /></div>
          </details>
          <details v-if="task.prompt" class="section">
            <summary><AppIcon :icon="{ path: PANEL_ICONS.chat }" :size="16" /><span>Instructions</span><AppIcon class="chevron" :icon="{ path: UI_ICONS.chevronDown }" :size="14" /></summary>
            <div class="body">
              <p class="meta">From {{ chat.agentLabel }}, in {{ group!.title }}</p>
              <MessageBody :text="task.prompt" />
            </div>
          </details>
        </template>
        <details v-else class="section" open>
          <summary><AppIcon :icon="{ path: PANEL_ICONS.terminal }" :size="16" /><span>Command</span><AppIcon class="chevron" :icon="{ path: UI_ICONS.chevronDown }" :size="14" /></summary>
          <div class="body">
            <pre v-if="task.prompt" class="command">{{ task.prompt }}</pre>
            <p class="meta">{{ task.summary || 'Its output goes back to the chat when it ends.' }}</p>
          </div>
        </details>
      </div>
      <footer v-if="isAgentTask(task) && task.prompt" class="foot">
        <template v-if="converting">
          <span class="meta">It is still running. Stop it?</span>
          <button type="button" class="tk-button primary" @click="convert(true)">Stop it and continue</button>
          <button type="button" class="tk-button" @click="convert(false)">Keep it running</button>
          <button type="button" class="tk-button" @click="converting = false">Cancel</button>
        </template>
        <template v-else>
          <PickerMenu v-if="group!.claude && claudeModels.length" label="Run again on" value="" :options="[{ value: '', label: 'Run again on…', disabled: true }, ...claudeModels]" title="Start a chat with the same instructions" @pick="runAgain" />
          <span class="spacer" />
          <button type="button" class="tk-button primary" data-testid="task-continue" title="Open a chat that has its instructions and what it did" @click="canStop ? (converting = true) : convert(false)">Continue in chat</button>
        </template>
      </footer>
    </template>

    <template v-else-if="groups.length || runHistory.length">
      <div class="filters" data-tk-part="tasks.filters" role="group" aria-label="Show">
        <button v-for="x in filters" :key="x.id" type="button" class="tk-icon-button filter" :class="[x.id, { on: filter === x.id }]" :data-filter="x.id" :title="x.label" :aria-label="`${x.label}: ${x.count}`" :aria-pressed="filter === x.id" @click="filter = x.id">
          <AppIcon :icon="{ path: x.icon }" :size="16" />
          <span>{{ x.count }}</span>
        </button>
      </div>
      <div class="groups">
        <div v-for="g in trees" :key="g.key" class="group" data-tk-part="tasks.group">
          <h2 class="group-title">
            <button type="button" :title="g.title" :aria-expanded="groupOpen(g.key)" @click="shutGroups = toggled(shutGroups, g.key)">
              <AppIcon class="chevron" :class="{ shut: !groupOpen(g.key) }" :icon="{ path: UI_ICONS.chevronDown }" :size="14" />
              <span>{{ g.title }}</span>
              <span v-if="!groupOpen(g.key)" class="meta">{{ counted(g.tasks) }}</span>
            </button>
          </h2>
          <ul v-if="groupOpen(g.key)">
            <li v-for="r in g.rows" :key="r.task.id" :class="{ child: r.depth }" :style="{ '--depth': r.depth }">
              <TaskCard :class="{ folds: r.nested && filter === 'all' }" :state="r.state" :needs-you="r.needsYou" :title="r.title" :doing="r.doing" :time="took(r.task)" :icon="kindIcon(r.task)" :kind="cardKind(r)" :data-task="r.task.id" :data-tk-state="r.task.status" :tip="rowTip(r.title, r.doing)" :aria-description="r.doing" @click="open = { key: g.key, id: r.task.id }" />
              <template v-for="p in asksOf(g.key, r.task.id)" :key="p.requestId">
                <QuestionCard v-if="p.questions" class="ask" :request="p" />
                <PermissionCard v-else class="ask" :request="p" />
              </template>
              <button v-if="r.nested && filter === 'all'" type="button" class="tk-icon-button caret" :aria-expanded="r.open" :title="r.open ? 'Hide the tasks under it' : 'Show the tasks under it'" :aria-label="`${r.open ? 'Hide' : 'Show'} the tasks under ${r.title}`" @click="shut = toggled(shut, r.task.id)">
                <AppIcon class="chevron" :class="{ shut: !r.open }" :icon="{ path: UI_ICONS.chevronDown }" :size="14" />
              </button>
            </li>
          </ul>
        </div>
        <div v-if="runs.length" class="group" data-tk-part="tasks.group">
          <h2 class="group-title">
            <button type="button" :aria-expanded="groupOpen(PLUGINS)" @click="shutGroups = toggled(shutGroups, PLUGINS)">
              <AppIcon class="chevron" :class="{ shut: !groupOpen(PLUGINS) }" :icon="{ path: UI_ICONS.chevronDown }" :size="14" />
              <span>Plugins</span>
            </button>
          </h2>
          <ul v-if="groupOpen(PLUGINS)">
            <li v-for="r in runs" :key="r.key">
              <TaskCard :state="r.status" :title="r.title" :doing="`${r.plugin} · ${RUN_STATUS[r.status]}`" :time="runTook(r)" :icon="UI_ICONS.plugin" :kind="familyName(r.model)" :data-tk-state="r.status" :tip="rowTip(r.title, `${r.plugin} · ${RUN_STATUS[r.status]}`)" :aria-description="`${r.plugin} · ${RUN_STATUS[r.status]}`" @click="openRun = r.key" />
            </li>
          </ul>
        </div>
        <p v-if="!trees.length && !runs.length" class="meta none">No tasks like that now.</p>
      </div>
    </template>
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
.stop:hover:not(:disabled) { color: var(--tk-danger); }
.foot { border-top: 1px solid var(--tk-border); }
.spacer { flex: 1; }
.tasks { container-type: inline-size; }
.filters { flex: none; display: flex; flex-wrap: wrap; gap: 4px; padding: 8px 10px; border-bottom: 1px solid var(--tk-border); }
.filters .filter { display: flex; align-items: center; gap: 5px; width: auto; min-width: 0; padding: 4px 7px; }
.filters .filter.on { background: var(--tk-surface-2); color: var(--tk-text); }
.filter.needsYou :deep(svg) { color: var(--tk-status-waiting); }
.filter.running :deep(svg) { color: var(--tk-accent); }
.filter.failed :deep(svg) { color: var(--tk-danger); }
.groups { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding: 8px; }
.none { text-align: center; }
.group { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.group-title { margin: 0; font-size: calc(12.5px * var(--tk-text-scale)); font-weight: 600; }
.group-title button { display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; padding: 2px 4px; border: 0; background: none; color: var(--tk-text-muted); font: inherit; text-align: left; cursor: pointer; }
.group-title button:hover { color: var(--tk-text); }
.group-title span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chevron { flex: none; }
.chevron.shut { rotate: -90deg; }
ul { list-style: none; margin: 0; padding: 0; --indent: 18px; display: flex; flex-direction: column; gap: 4px; }
@container (max-width: 260px) { ul { --indent: 10px; } }
li { position: relative; min-width: 0; }
/* A task another one started sits in from it, beside a line. */
li.child { margin-left: calc(var(--depth) * var(--indent) - var(--indent) / 2); padding-left: calc(var(--indent) / 2); border-left: var(--tk-tree-width) solid var(--tk-tree-line); }
/* In the card's corner, which the card keeps clear for it. */
.caret { position: absolute; right: 5px; top: 48px; width: 24px; height: 22px; }
.ask { min-width: 0; margin-top: 4px; }
.summary { flex: none; max-height: 60%; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-bottom: 1px solid var(--tk-border); }
.summary p { margin: 0; overflow-wrap: anywhere; }
.summary .state { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-weight: 600; }
.summary .state .meta { margin-left: auto; font-weight: 400; }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(72px, 1fr)); gap: 4px; margin: 0; }
.stats div { min-width: 0; padding: 5px 7px; border-radius: var(--tk-radius-sm); background: var(--tk-surface); }
.stats dt { color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
.stats dd { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.section { min-width: 0; border-radius: var(--tk-radius-sm); background: var(--tk-surface); }
.section > summary { display: flex; align-items: center; gap: 8px; padding: 8px; font-weight: 600; list-style: none; cursor: pointer; }
.section > summary::-webkit-details-marker { display: none; }
.section > summary .chevron { margin-left: auto; }
.section:not([open]) > summary .chevron { rotate: -90deg; }
.body { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 0 10px 10px; user-select: text; }
.body p { margin: 0; }
.meta { margin: 0; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); font-weight: 400; }
.detail { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; }
.detail > * { flex: none; }
.state.running { color: var(--tk-accent); }
.state.waiting { color: var(--tk-status-waiting); }
.state.completed { color: var(--tk-ok); }
.state.failed, .error { color: var(--tk-danger); }
.error { margin: 0; }
.command { margin: 0; padding: 6px 8px; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); white-space: pre-wrap; overflow-wrap: anywhere; font-size: calc(12px * var(--tk-text-scale)); }
</style>
