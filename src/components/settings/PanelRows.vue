<script setup lang="ts">
// The settings of one panel's page, drawn from app/panelSettings.ts.
import type { PanelRow } from '../../app/panelSettings'
import SettingRow from './SettingRow.vue'

defineProps<{ rows: PanelRow[] }>()
const input = (e: Event) => e.target as HTMLInputElement

function setFlag(row: PanelRow & { type: 'flag' }, value: boolean) {
  if (row.set) row.set(value)
  else row.pref.set(value)
}
function reset(row: PanelRow) {
  if (row.type === 'flag' && row.set) row.set(row.pref.fallback)
  else row.pref.reset()
}
/** What was kept is shown again: out of range is clamped, and what can't be used falls back. */
function commit(row: PanelRow, e: Event) {
  const box = input(e)
  if (row.type === 'number') {
    if (box.value.trim() !== '') row.pref.set(Number(box.value))
  } else if (row.type !== 'flag') row.pref.set(box.value)
  box.value = String(row.pref.get())
}
</script>

<template>
  <SettingRow v-for="row in rows" :key="row.pref.key" v-slot="{ bind }" :label="row.label" :description="row.tip" :changed="!row.pref.isDefault()" @reset="reset(row)">
    <input v-if="row.type === 'flag'" v-bind="bind" type="checkbox" class="tk-switch" :data-setting="row.pref.key" :checked="row.pref.get()" @change="setFlag(row, input($event).checked)" />
    <input v-else-if="row.type === 'number'" v-bind="bind" type="number" :data-setting="row.pref.key" :min="row.pref.min" :max="row.pref.max" :step="row.pref.step" :value="row.pref.get()" @change="commit(row, $event)" />
    <select v-else-if="row.type === 'choice'" v-bind="bind" :data-setting="row.pref.key" :value="row.pref.get()" @change="commit(row, $event)">
      <option v-for="o in row.options" :key="o.value" :value="o.value">{{ o.label }}</option>
    </select>
    <input v-else v-bind="bind" type="text" spellcheck="false" :data-setting="row.pref.key" :value="row.pref.get()" @change="commit(row, $event)" />
  </SettingRow>
</template>
