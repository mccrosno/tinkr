<script setup lang="ts">
// The Scheduled panel: chats Tinkr starts on a schedule while it is open (SPEC.md
// "Scheduled chats"). The tab is the title; each entry is a row with a ⋯ menu.
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { AGENT_LABELS } from '@shared/agents'
import { SCHEDULE_MODE_LABELS, describeRepeat, describeWhen, nextSlot, type ScheduleDraft, type ScheduleEntry } from '../app/schedule'
import { UI_ICONS } from '../builtins/icons'
import { HOUR12 } from './TimeField.vue'
import { useSchedules } from '../stores/schedules'
import { baseName } from '../workspace/fs'
import AppIcon from './AppIcon.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import ScheduleForm from './ScheduleForm.vue'

const schedules = useSchedules()
/** The entry being edited; 'new' for a new one. */
const { editing } = storeToRefs(schedules)
const deleting = ref<string | null>(null)
const menu = ref<{ id: string; x: number; y: number; anchor: HTMLElement } | null>(null)
/** Why "Run now" didn't start, by entry. */
const notes = ref<Record<string, string>>({})

const editingEntry = computed(() => schedules.entries.find((e) => e.id === editing.value) ?? null)

const about = (e: ScheduleEntry) => `${describeRepeat(e.repeat, HOUR12)} · ${e.folder ? baseName(e.folder) : 'No folder'}`
const details = (e: ScheduleEntry) => [e.name, e.folder ?? 'No folder', `${AGENT_LABELS[e.agent]}, ${SCHEDULE_MODE_LABELS[e.mode]} mode`, '', e.prompt].join('\n')
/** Said beside the row; a problem gets a line of its own under it. */
const isShort = (state: State) => state.kind === 'next' || state.kind === 'paused' || state.kind === 'running'

type State = { text: string; kind: 'running' | 'paused' | 'problem' | 'next' | 'check' }
function stateOf(e: ScheduleEntry): State {
  if (!schedules.isTrusted(e)) return { kind: 'check', text: 'Changed outside this window: check it, then Allow' }
  if (schedules.running(e.id)) return { kind: 'running', text: 'Running' }
  const note = notes.value[e.id]
  if (note) return { kind: 'problem', text: note }
  const last = schedules.results[e.id]
  if (last && last.kind !== 'started' && !e.paused) return { kind: 'problem', text: last.text }
  if (e.paused) return { kind: 'paused', text: 'Paused' }
  return { kind: 'next', text: describeWhen(nextSlot(e.repeat, e.since, schedules.now), schedules.now, HOUR12) }
}

function toggleMenu(id: string, event: MouseEvent) {
  const anchor = event.currentTarget as HTMLElement
  const r = anchor.getBoundingClientRect()
  menu.value = menu.value?.id === id ? null : { id, x: r.left, y: r.bottom + 4, anchor }
}

async function runNow(id: string) {
  const { [id]: _old, ...rest } = notes.value
  notes.value = rest
  const why = await schedules.runNow(id)
  if (why) notes.value = { ...notes.value, [id]: why }
}

const menuItems = computed<MenuItem[]>(() => {
  const e = schedules.entries.find((x) => x.id === menu.value?.id)
  if (!e) return []
  const trusted = schedules.isTrusted(e)
  const started = schedules.results[e.id]?.kind === 'started'
  return [
    ...(trusted ? [] : [{ label: 'Allow', action: 'allow', title: 'Let this window run it as it is now', run: () => schedules.allow(e.id) }]),
    { label: 'Edit', action: 'edit', run: () => (editing.value = e.id) },
    { label: 'Run now', action: 'run-now', disabled: !trusted || schedules.running(e.id), run: () => void runNow(e.id) },
    { label: 'Open last run', action: 'open-last', disabled: !started, run: () => void schedules.openLast(e.id) },
    { label: e.paused ? 'Resume' : 'Pause', action: 'pause', run: () => schedules.setPaused(e.id, !e.paused) },
    { label: 'Delete', action: 'delete', danger: true, separator: true, run: () => (deleting.value = e.id) },
  ]
})

function save(draft: ScheduleDraft) {
  const done = editing.value === 'new' ? schedules.add(draft) : schedules.update(editing.value!, draft)
  if (done) editing.value = null
}

function remove(id: string) {
  schedules.remove(id)
  deleting.value = null
}
</script>

<template>
  <section class="scheduled" data-tk-part="schedule" data-testid="schedule-panel">
    <div class="scroll">
      <p v-if="schedules.problem" class="problem">{{ schedules.problem }}</p>
      <ScheduleForm v-if="editing === 'new'" :entry="null" @save="save" @cancel="editing = null" />
      <div v-if="!schedules.entries.length && editing !== 'new'" class="tk-empty">
        <strong>No scheduled chats</strong>
        <span>Each run starts a new chat behind the one on screen, while Tinkr is open.</span>
      </div>
      <ul v-else-if="schedules.entries.length">
        <li v-for="e in schedules.entries" :key="e.id" :data-schedule="e.id" :class="{ off: e.paused }" data-tk-part="schedule.row" :data-tk-state="e.paused ? 'paused' : undefined">
          <ScheduleForm v-if="editing === e.id && editingEntry" :entry="editingEntry" @save="save" @cancel="editing = null" />
          <template v-else>
            <div class="row">
              <span class="tk-status-dot" :data-status="schedules.running(e.id) ? 'running' : 'idle'" />
              <span class="text" :title="details(e)">
                <span class="name">{{ e.name }}</span>
                <span class="meta">{{ about(e) }}</span>
              </span>
              <span v-if="isShort(stateOf(e))" class="state" :data-state="stateOf(e).kind" :title="stateOf(e).kind === 'next' ? 'Next run' : undefined">{{ stateOf(e).text }}</span>
              <span v-else />
              <button type="button" class="tk-icon-button" data-action="menu" aria-haspopup="menu" :aria-expanded="menu?.id === e.id" :aria-label="`More for ${e.name}`" title="More" @click="toggleMenu(e.id, $event)">
                <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
              </button>
            </div>
            <div v-if="!isShort(stateOf(e))" class="why" :data-state="stateOf(e).kind">{{ stateOf(e).text }}</div>
            <div v-if="deleting === e.id" class="tk-confirm">
              <button type="button" class="tk-button" data-action="cancel-delete" @click="deleting = null">Cancel</button>
              <button type="button" class="tk-button danger" data-action="confirm-delete" @click="remove(e.id)">Delete</button>
            </div>
          </template>
        </li>
      </ul>
    </div>
    <ContextMenu v-if="menu && menuItems.length" :key="menu.id" :x="menu.x" :y="menu.y" :anchor="menu.anchor" :items="menuItems" @close="menu = null" />
  </section>
</template>

<style scoped>
.scheduled { flex: 1; min-height: 0; display: flex; flex-direction: column; font-size: calc(13px * var(--tk-text-scale)); container-type: inline-size; }
.scroll { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 4px; overflow: auto; padding: 6px 8px 8px; }
.scroll > * { flex: none; }
.scroll > .tk-empty { flex: 1 0 auto; }
ul { display: flex; flex-direction: column; gap: 2px; list-style: none; margin: 0; padding: 0; }
.row { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto 28px; align-items: center; column-gap: 10px; padding: 5px 4px 5px 11px; border-radius: var(--tk-radius-sm); }
.row:hover { background: var(--tk-surface-2); }
.text { display: flex; flex-direction: column; min-width: 0; }
.name, .meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.meta, .state { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); white-space: nowrap; }
.state[data-state='running'] { color: var(--tk-status-running); }
.off .name, .off .row > .tk-status-dot { opacity: 0.5; }
.why { padding: 0 8px 4px 31px; color: var(--tk-danger); font-size: calc(12px * var(--tk-text-scale)); overflow-wrap: anywhere; }
.problem { margin: 0; padding: 0 10px; color: var(--tk-danger); font-size: calc(12px * var(--tk-text-scale)); }
.tk-confirm { padding: 4px; }
@container (max-width: 240px) {
  .state { display: none; }
}
</style>
