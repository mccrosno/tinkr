<script setup lang="ts">
// A scheduled chat's form: name, prompt, folder, agent and model, mode and schedule.
// Saved only on Save. Bypass is never offered.
import { prefs } from '../app/preferences'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { AGENT_IDS, AGENT_LABELS, agentFeatures, type AgentId } from '@shared/agents'
import { MAX_EVERY, MAX_NAME, MAX_PROMPT, SCHEDULE_MODES, SCHEDULE_MODE_LABELS, describeWhen, draftProblem, fromChoice, nextSlot, toChoice, type Repeat, type RepeatUnit, type ScheduleDraft, type ScheduleEntry, type ScheduleMode } from '../app/schedule'
import { modelLabel } from '../chat/models'
import { useChat } from '../stores/chat'
import { projectHost, useWorkspace } from '../stores/workspace'
import PickerMenu, { type PickerOption } from './PickerMenu.vue'
import TimeField, { HOUR12 } from './TimeField.vue'
import { baseName, samePath } from '../workspace/fs'

const props = defineProps<{ entry: ScheduleEntry | null }>()
const emit = defineEmits<{ save: [draft: ScheduleDraft]; cancel: [] }>()
const chat = useChat()
const ws = useWorkspace()

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const UNITS: RepeatUnit[] = ['hours', 'days', 'weeks']

const e = props.entry
const name = ref(e?.name ?? '')
const prompt = ref(e?.prompt ?? '')
const folder = ref<string | null>(e ? e.folder : ws.root)
const agent = ref<AgentId>(e?.agent ?? chat.defaultAgent)
const model = ref(e?.model ?? 'default')
// A new entry asks before changing anything: nobody is there when it runs.
const mode = ref<ScheduleMode>(e?.mode ?? prefs.scheduledMode.get())
const saved = toChoice(e?.repeat ?? { kind: prefs.scheduledDays.get(), at: prefs.scheduledTime.get() })
const when = reactive({ ...saved, days: [...saved.days] })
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

if (!modes.value.includes(mode.value)) mode.value = 'default'

watch(agent, (id) => {
  void chat.loadModels(id)
  if (!models.value.some((m) => m.value === model.value)) model.value = 'default'
  if (!modes.value.includes(mode.value)) mode.value = 'default'
})

async function chooseFolder() {
  const picked = await projectHost.pickFolder().catch(() => null)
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
const unitOptions = computed<PickerOption[]>(() => UNITS.map((u) => ({ value: u, label: Number(when.every) === 1 ? u.slice(0, -1) : u })))

function pickUnit(unit: RepeatUnit) {
  when.unit = unit
  when.every = Math.min(when.every || 1, MAX_EVERY[unit])
}
function step(by: number) {
  when.every = Math.max(1, Math.min(MAX_EVERY[when.unit], Math.round(Number(when.every) || 0) + by))
}
function toggleDay(day: number) {
  when.days = when.days.includes(day) ? when.days.filter((d) => d !== day) : [...when.days, day].sort()
}

/** The saved repeat while it is untouched, so the weeks or days it counts don't move. */
function repeat(): Repeat {
  if (e && JSON.stringify(when) === JSON.stringify(saved)) return e.repeat
  return fromChoice(when, Date.now())
}

/** "Next run: Mon 8:00", or nothing while the choice can't be saved. */
const next = computed(() => {
  const r = repeat()
  const probe = { name: 'x', prompt: 'x', folder: null, agent: agent.value, model: 'default', mode: mode.value, repeat: r }
  if (draftProblem(probe)) return ''
  const now = Date.now()
  const since = e && r === e.repeat ? e.since : now
  return `Next run ${describeWhen(nextSlot(r, since, now), now, HOUR12)}`
})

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
  <form class="form" data-testid="schedule-form" data-tk-part="schedule.form" @submit.prevent="save" @keydown.escape.stop="emit('cancel')">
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
    <div class="when" data-tk-part="schedule.repeat">
      <div class="line">
        <span class="word">Every</span>
        <span class="stepper">
          <button type="button" aria-label="Fewer" :disabled="when.every <= 1" @click="step(-1)">−</button>
          <input v-model.number="when.every" inputmode="numeric" aria-label="Repeat every" @change="step(0)" @keydown.up.prevent="step(1)" @keydown.down.prevent="step(-1)" />
          <button type="button" aria-label="More" :disabled="when.every >= MAX_EVERY[when.unit]" @click="step(1)">+</button>
        </span>
        <PickerMenu label="Unit" below :value="when.unit" :options="unitOptions" @pick="pickUnit($event as RepeatUnit)" />
        <template v-if="when.unit !== 'hours'">
          <span class="word">at</span>
          <TimeField v-model="when.at" />
        </template>
      </div>
      <div v-if="when.unit === 'weeks'" class="days" role="group" aria-label="Days">
        <button v-for="(d, i) in DAYS" :key="d" type="button" class="day" data-tk-part="schedule.day" :data-tk-day="i" :data-tk-state="when.days.includes(i) ? 'active' : undefined" :aria-pressed="when.days.includes(i)" :aria-label="d" :title="d" @click="toggleDay(i)">{{ d.slice(0, 2) }}</button>
      </div>
      <p v-if="next" class="next" aria-live="polite">{{ next }}</p>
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
.tools { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; }
.when { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.word { color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); }
.line :deep(.picker) { border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); padding: 0 8px 0 10px; color: var(--tk-text); }
.stepper { display: inline-flex; align-items: center; height: 28px; box-sizing: border-box; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); overflow: hidden; }
.stepper:focus-within { border-color: var(--tk-accent); }
.stepper button { width: 24px; height: 100%; padding: 0; border: 0; background: none; color: var(--tk-text-muted); }
.stepper button:hover:not(:disabled) { background: var(--tk-surface-2); color: var(--tk-text); }
.stepper button:disabled { opacity: 0.4; }
/* The stepper clips what is outside it, so its buttons' focus ring goes inside. */
.stepper button:focus-visible { outline-offset: -2px; }
.stepper input { width: 28px; padding: 0; border: 0; outline: none; background: none; color: var(--tk-text); font: inherit; font-size: calc(12.5px * var(--tk-text-scale)); text-align: center; }
.days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; max-width: 264px; }
.day { height: 28px; padding: 0; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: none; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.day:hover { border-color: var(--tk-text-muted); color: var(--tk-text); }
.day[aria-pressed='true'] { background: var(--tk-accent); border-color: var(--tk-accent); color: var(--tk-on-accent); font-weight: 600; }
.next { margin: 0; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.error { margin: 0; color: var(--tk-danger); font-size: calc(12px * var(--tk-text-scale)); }
.tk-confirm { gap: 8px; }
.tk-confirm .tk-button { min-width: 72px; }
</style>
