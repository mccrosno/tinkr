<script setup lang="ts">
// A scheduled chat's form: name, prompt, folder, agent and model, mode and schedule.
// Saved only on Save. Bypass is never offered.
import { computed, onMounted, ref, watch } from 'vue'
import { AGENT_IDS, AGENT_LABELS, agentFeatures, type AgentId } from '@shared/agents'
import { MAX_HOURS, MAX_NAME, MAX_PROMPT, SCHEDULE_MODES, SCHEDULE_MODE_LABELS, draftProblem, type Repeat, type ScheduleDraft, type ScheduleEntry, type ScheduleMode } from '../app/schedule'
import { modelLabel } from '../chat/models'
import { useChat } from '../stores/chat'
import { tauriHost, useWorkspace } from '../stores/workspace'
import PickerMenu, { type PickerOption } from './PickerMenu.vue'
import { baseName, samePath } from '../workspace/fs'

const props = defineProps<{ entry: ScheduleEntry | null }>()
const emit = defineEmits<{ save: [draft: ScheduleDraft]; cancel: [] }>()
const chat = useChat()
const ws = useWorkspace()

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
type Kind = Repeat['kind']
const KINDS: { value: Kind; label: string }[] = [
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'daily', label: 'Every day' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'hours', label: 'Every N hours' },
]

const e = props.entry
const name = ref(e?.name ?? '')
const prompt = ref(e?.prompt ?? '')
const folder = ref<string | null>(e ? e.folder : ws.root)
const agent = ref<AgentId>(e?.agent ?? chat.defaultAgent)
const model = ref(e?.model ?? 'default')
// A new entry asks before changing anything: nobody is there when it runs.
const mode = ref<ScheduleMode>(e?.mode ?? 'default')
const kind = ref<Kind>(e?.repeat.kind ?? 'weekdays')
const at = ref(e && e.repeat.kind !== 'hours' ? e.repeat.at.padStart(5, '0') : '08:00')
const day = ref(e?.repeat.kind === 'weekly' ? e.repeat.day : 1)
const every = ref(e?.repeat.kind === 'hours' ? e.repeat.every : 4)
const error = ref('')
const nameField = ref<HTMLInputElement>()

// The entry's own agent stays listed even before the installed ones are known.
const installed = computed(() => AGENT_IDS.filter((id) => id === 'claude' || id === agent.value || chat.agents?.find((a) => a.id === id)?.installed))
const models = computed(() => chat.modelsOf(agent.value))
const modes = computed(() => SCHEDULE_MODES.filter((m) => m !== 'plan' || agentFeatures(agent.value).allModes))
/** The folders offered: the open one, recent ones, and this entry's own. */
const folders = computed(() => {
  const list: string[] = []
  for (const f of [folder.value, ws.root, ...ws.recent]) if (f && !list.some((x) => samePath(x, f))) list.push(f)
  return list
})

watch(agent, (id) => {
  void chat.loadModels(id)
  if (!models.value.some((m) => m.value === model.value)) model.value = 'default'
  if (!modes.value.includes(mode.value)) mode.value = 'default'
})

async function chooseFolder() {
  const picked = await tauriHost.pickFolder().catch(() => null)
  if (picked) folder.value = picked
}

const folderOptions = computed<PickerOption[]>(() => [
  { value: '', label: 'No folder' },
  ...folders.value.map((f) => ({ value: f, label: baseName(f), description: f })),
  { value: '?choose', label: 'Choose…', action: true },
])
function pickFolder(value: string) {
  if (value === '?choose') void chooseFolder()
  else folder.value = value || null
}
const agentOptions = computed<PickerOption[]>(() => installed.value.map((id) => ({ value: id, label: AGENT_LABELS[id] })))
const modelOptions = computed<PickerOption[]>(() => {
  const list: PickerOption[] = [{ value: 'default', label: 'Default' }, ...models.value.filter((m) => m.value !== 'default').map((m) => ({ value: m.value, label: modelLabel(m) }))]
  // A model the agent doesn't list (yet) is still the entry's own.
  if (!list.some((o) => o.value === model.value)) list.push({ value: model.value, label: model.value })
  return list
})
const modeOptions = computed<PickerOption[]>(() =>
  modes.value.map((m) => ({ value: m, label: SCHEDULE_MODE_LABELS[m], description: m === 'default' ? 'It waits for your answer whenever it asks' : undefined })),
)
const dayOptions = DAYS.map((d, i) => ({ value: String(i), label: d }))

function repeat(): Repeat {
  if (kind.value === 'hours') return { kind: 'hours', every: Number(every.value) }
  if (kind.value === 'weekly') return { kind: 'weekly', day: Number(day.value), at: at.value }
  return { kind: kind.value, at: at.value }
}

function save() {
  const draft: ScheduleDraft = { name: name.value.trim(), prompt: prompt.value.trim(), folder: folder.value, agent: agent.value, model: model.value, mode: mode.value, repeat: repeat() }
  error.value = draftProblem(draft) ?? ''
  if (!error.value) emit('save', draft)
}

onMounted(() => {
  void chat.loadModels(agent.value)
  nameField.value?.focus()
})
</script>

<template>
  <form class="form" data-testid="schedule-form" @submit.prevent="save" @keydown.escape.stop="emit('cancel')">
    <input ref="nameField" v-model="name" class="tk-input name" :maxlength="MAX_NAME" placeholder="Name" aria-label="Name" />
    <div class="box">
      <textarea v-model="prompt" rows="3" :maxlength="MAX_PROMPT" placeholder="What to ask" aria-label="What to ask" />
      <div class="tools">
        <PickerMenu label="Folder" below :value="folder ?? ''" :options="folderOptions" :title="folder ?? 'No folder'" @pick="pickFolder" />
        <PickerMenu label="Agent" below :value="agent" :options="agentOptions" @pick="agent = $event as AgentId" />
        <PickerMenu label="Mode" below :value="mode" :options="modeOptions" title="Bypass can't be scheduled" @pick="mode = $event as ScheduleMode" />
        <PickerMenu label="Model" below :value="model" :options="modelOptions" @pick="model = $event" />
      </div>
    </div>
    <div class="when">
      <PickerMenu label="When" below :value="kind" :options="KINDS" @pick="kind = $event as Kind" />
      <PickerMenu v-if="kind === 'weekly'" label="Day" below :value="String(day)" :options="dayOptions" @pick="day = Number($event)" />
      <input v-if="kind !== 'hours'" v-model="at" type="time" class="tk-input time" aria-label="Time" required />
      <label v-else class="every">
        <input v-model.number="every" type="number" class="tk-input hours" min="1" :max="MAX_HOURS" aria-label="Hours" />
        hours
      </label>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="tk-confirm">
      <button type="button" class="tk-button" @click="emit('cancel')">Cancel</button>
      <button type="submit" class="tk-button primary" data-action="save-schedule">Save</button>
    </div>
  </form>
</template>

<style scoped>
.form { display: flex; flex-direction: column; gap: 8px; padding: 10px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-card); background: var(--tk-surface); }
.name { box-sizing: border-box; width: 100%; padding: 0 10px; border-radius: var(--tk-radius-sm); font-weight: 600; }
.box { display: flex; flex-direction: column; gap: 4px; padding: 4px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-bg); }
.box:focus-within { border-color: var(--tk-accent); }
textarea { box-sizing: border-box; width: 100%; min-height: 60px; max-height: 240px; field-sizing: content; padding: 4px 6px; border: 0; outline: none; background: none; color: var(--tk-text); font: inherit; resize: none; }
.tools, .when { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; }
.when { gap: 8px; }
.when :deep(.picker) { border: 1px solid var(--tk-border); padding: 0 10px; color: var(--tk-text); }
.time, .hours { box-sizing: border-box; min-height: 0; height: 28px; padding: 0 8px; border-radius: var(--tk-radius-sm); font-size: 12.5px; }
.every { display: flex; align-items: center; gap: 6px; color: var(--tk-text-muted); }
.hours { width: 64px; }
.error { margin: 0; color: var(--tk-danger); font-size: 12px; }
.tk-confirm { gap: 8px; }
.tk-confirm .tk-button { min-width: 72px; }
</style>
