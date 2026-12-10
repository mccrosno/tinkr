<script lang="ts">
/** Whether the system shows times with AM and PM. */
export const HOUR12 = !!new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12
</script>

<script setup lang="ts">
// A time of day in Tinkr's own style: a button showing the time, and a popup with a
// column each for hour, minute and AM/PM. Not <input type="time">: the system draws that.
import { computed, nextTick, ref } from 'vue'
import { clockLabel, parseTime } from '../app/schedule'
import PopupBox from './PopupBox.vue'

/** "8:00" or "17:30" (24-hour). */
const model = defineModel<string>({ required: true })
const button = ref<HTMLButtonElement>()
const at = ref<{ x: number; y: number } | null>(null)
const columns = ref<HTMLElement>()

const time = computed(() => parseTime(model.value) ?? { h: 8, m: 0 })
const pm = computed(() => time.value.h >= 12)
const hours = HOUR12 ? [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : Array.from({ length: 24 }, (_, i) => i)
/** Every five minutes, and the saved minute if it is between two of them. */
const minutes = computed(() => [...new Set([...Array.from({ length: 12 }, (_, i) => i * 5), time.value.m])].sort((a, b) => a - b))
const shownHour = computed(() => (HOUR12 ? time.value.h % 12 || 12 : time.value.h))
const two = (n: number) => String(n).padStart(2, '0')

function set(h: number, m: number) {
  model.value = `${h}:${two(m)}`
}
const setHour = (h: number) => set(HOUR12 ? (h % 12) + (pm.value ? 12 : 0) : h, time.value.m)
const setPm = (on: boolean) => set((time.value.h % 12) + (on ? 12 : 0), time.value.m)

async function open() {
  const r = button.value!.getBoundingClientRect()
  at.value = { x: r.left, y: r.bottom + 4 }
  await nextTick()
  await nextTick()
  for (const list of columns.value?.querySelectorAll<HTMLElement>('.column') ?? []) {
    const picked = list.querySelector<HTMLElement>('[aria-checked="true"]')
    if (picked) list.scrollTop = picked.offsetTop - (list.clientHeight - picked.offsetHeight) / 2
  }
}
const close = () => (at.value = null)
</script>

<template>
  <button ref="button" type="button" class="time" data-tk-part="schedule.time" :aria-label="`Time: ${clockLabel(model, HOUR12)}`" aria-haspopup="dialog" :aria-expanded="!!at" @click="at ? close() : open()">
    {{ clockLabel(model, HOUR12) }}
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
  </button>
  <PopupBox v-if="at" v-bind="at" class="time-popup" label="Time" role="dialog" :anchor="button" @close="close">
    <div ref="columns" class="columns" data-tk-part="schedule.time.list">
      <div class="column" role="radiogroup" aria-label="Hour">
        <button v-for="h in hours" :key="h" type="button" class="tk-menu-item cell" data-tk-part="menu.item" role="radio" :aria-checked="h === shownHour" :data-autofocus="h === shownHour" @click="setHour(h)">{{ HOUR12 ? h : two(h) }}</button>
      </div>
      <div class="column" role="radiogroup" aria-label="Minute">
        <button v-for="m in minutes" :key="m" type="button" class="tk-menu-item cell" data-tk-part="menu.item" role="radio" :aria-checked="m === time.m" @click="set(time.h, m)">{{ two(m) }}</button>
      </div>
      <div v-if="HOUR12" class="column" role="radiogroup" aria-label="AM or PM">
        <button v-for="on in [false, true]" :key="String(on)" type="button" class="tk-menu-item cell" data-tk-part="menu.item" role="radio" :aria-checked="on === pm" @click="setPm(on)">{{ on ? 'PM' : 'AM' }}</button>
      </div>
    </div>
  </PopupBox>
</template>

<style scoped>
.time { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 8px 0 10px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-control); background: transparent; color: var(--tk-text); font-size: calc(12.5px * var(--tk-text-scale)); font-variant-numeric: tabular-nums; white-space: nowrap; }
.time:hover, .time[aria-expanded='true'] { background: var(--tk-surface-2); }
svg { width: 11px; height: 11px; fill: none; stroke: currentColor; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
.columns { display: flex; gap: 4px; }
.column { position: relative; display: flex; flex-direction: column; gap: 1px; width: 48px; height: 196px; overflow-y: auto; scrollbar-width: none; }
.column + .column { padding-left: 4px; border-left: 1px solid var(--tk-border); width: 53px; }
.cell { flex: none; justify-content: center; font-variant-numeric: tabular-nums; }
.cell[aria-checked='true'], .cell[aria-checked='true']:hover { background: var(--tk-accent); color: var(--tk-on-accent); font-weight: 600; }
.cell[aria-checked='true']:focus-visible { outline: 2px solid var(--tk-focus); outline-offset: -3px; }
</style>
<style>
.tk-menu.time-popup { min-width: 0; }
</style>
