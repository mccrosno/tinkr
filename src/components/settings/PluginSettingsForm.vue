<script setup lang="ts">
// The controls for one plugin's settings, as listed in its plugin.json. Values live in
// settings.json under "plugin"; the plugin is told when one changes.
import { open } from '@tauri-apps/plugin-dialog'
import { computed } from 'vue'
import { UI_ICONS } from '../../builtins/icons'
import type { PluginSetting, TableRow } from '../../plugins/api'
import { browseOptions, choicesOf, maxRowsOf, newRow, sameValue, settingValue, usableValue, type TableSetting } from '../../plugins/settingsSchema'
import { usePlugins } from '../../stores/plugins'
import { useSettingOptions } from '../../stores/settingOptions'
import { useSettings } from '../../stores/settings'
import AppIcon from '../AppIcon.vue'
import ColorPicker from './ColorPicker.vue'
import SettingRow from './SettingRow.vue'

const props = defineProps<{ plugin: string; settings: PluginSetting[] }>()
const store = useSettings()

/** With the options the plugin replaced while running. */
const shown = computed(() => useSettingOptions().apply(props.plugin, props.settings))
/** A select's choices. A value that isn't among them (the default may not be) is listed too. */
function choices(s: Extract<PluginSetting, { type: 'select' }>) {
  const listed = choicesOf(s)
  const value = String(valueOf(s))
  return listed.some((c) => c.value === value) ? listed : [{ value, label: value }, ...listed]
}

async function browse(s: Extract<PluginSetting, { type: 'file' | 'folder' }>) {
  try {
    const chosen = await open(browseOptions(s))
    if (typeof chosen === 'string') set(s, chosen)
  } catch (e) {
    usePlugins().addLog(props.plugin, 'error', `couldn't choose a ${s.type} for "${s.key}": ${String(e)}`)
  }
}

const valueOf = (s: PluginSetting) => settingValue(s, store.pluginValue<unknown>(props.plugin, s.key, undefined))
const changed = (s: PluginSetting) => !sameValue(valueOf(s), s.default)
const anyChanged = computed(() => shown.value.some(changed))

/** As with Tinkr's own settings, the default isn't written down. */
function set(s: PluginSetting, value: unknown) {
  const usable = usableValue(s, value) ?? s.default
  store.setPluginValue(props.plugin, s.key, sameValue(usable, s.default) ? undefined : usable)
}

// A table setting: rows the user adds, edits and removes. Each edit saves the whole table, which is checked as a whole.
const rowsOf = (s: TableSetting) => valueOf(s) as TableRow[]
const setCell = (s: TableSetting, r: number, key: string, value: unknown) => set(s, rowsOf(s).map((row, i) => (i === r ? { ...row, [key]: value } : row)))
const addRow = (s: TableSetting) => set(s, [...rowsOf(s), newRow(s)])
const removeRow = (s: TableSetting, r: number) => set(s, rowsOf(s).filter((_, i) => i !== r))
const reset = (s: PluginSetting) => store.setPluginValue(props.plugin, s.key, undefined)
const resetAll = () => shown.value.filter(changed).forEach(reset)

const input = (e: Event) => e.target as HTMLInputElement

function setNumber(s: PluginSetting, e: Event) {
  const box = input(e)
  if (box.value.trim() !== '') set(s, Number(box.value))
  box.value = String(valueOf(s)) // what was kept (out of range is clamped, empty ignored)
}
</script>

<template>
  <div class="form">
    <div class="group">
      <SettingRow v-for="s in shown" :key="s.key" v-slot="{ bind }" :label="s.label" :description="s.description" :changed="changed(s)" @reset="reset(s)">
        <input v-if="s.type === 'boolean'" v-bind="bind" type="checkbox" class="tk-switch" :data-setting="s.key" :checked="valueOf(s) === true" @change="set(s, input($event).checked)" />
        <input v-else-if="s.type === 'text'" v-bind="bind" type="text" spellcheck="false" :data-setting="s.key" :placeholder="s.placeholder" :value="valueOf(s)" @change="set(s, input($event).value)" />
        <input v-else-if="s.type === 'number'" v-bind="bind" type="number" :data-setting="s.key" :min="s.min" :max="s.max" :step="s.step" :value="valueOf(s)" @change="setNumber(s, $event)" />
        <ColorPicker v-else-if="s.type === 'color'" v-bind="bind" :data-setting="s.key" :label="s.label" :value="String(valueOf(s))" @pick="set(s, $event)" />
        <template v-else-if="s.type === 'file' || s.type === 'folder'">
          <input v-bind="bind" type="text" spellcheck="false" :data-setting="s.key" placeholder="None" :title="String(valueOf(s))" :value="valueOf(s)" @change="set(s, input($event).value)" />
          <button type="button" class="tk-button" :aria-label="`Browse for ${s.label}`" @click="browse(s)">Browse…</button>
        </template>
        <select v-else-if="s.type === 'select'" v-bind="bind" :data-setting="s.key" :value="valueOf(s)" @change="set(s, input($event).value)">
          <option v-for="c in choices(s)" :key="c.value" :value="c.value">{{ c.label }}</option>
        </select>
        <div v-else-if="s.type === 'table'" class="table" role="group" :aria-label="s.label" :data-setting="s.key">
          <div v-for="(row, r) in rowsOf(s)" :key="r" class="table-row" data-testid="table-row">
            <template v-for="c in s.columns" :key="c.key">
              <input v-if="c.type === 'text'" type="text" class="cell" spellcheck="false" :aria-label="`${c.label}, row ${r + 1}`" :placeholder="c.placeholder ?? c.label" :value="row[c.key]" @change="setCell(s, r, c.key, input($event).value)" />
              <input v-else-if="c.type === 'number'" type="number" class="cell" :aria-label="`${c.label}, row ${r + 1}`" :min="c.min" :max="c.max" :value="row[c.key]" @change="setCell(s, r, c.key, Number(input($event).value))" />
              <ColorPicker v-else-if="c.type === 'color'" :label="`${c.label}, row ${r + 1}`" :value="String(row[c.key])" @pick="setCell(s, r, c.key, $event)" />
              <input v-else-if="c.type === 'boolean'" type="checkbox" class="tk-switch" :aria-label="`${c.label}, row ${r + 1}`" :title="c.label" :checked="row[c.key] === true" @change="setCell(s, r, c.key, input($event).checked)" />
              <select v-else class="cell" :aria-label="`${c.label}, row ${r + 1}`" :value="row[c.key]" @change="setCell(s, r, c.key, input($event).value)">
                <option v-for="o in c.options" :key="o" :value="o">{{ o }}</option>
              </select>
            </template>
            <button type="button" class="tk-icon-button" :title="`Remove row ${r + 1}`" :aria-label="`Remove row ${r + 1}`" @click="removeRow(s, r)">
              <AppIcon :icon="{ path: UI_ICONS.close }" :size="14" />
            </button>
          </div>
          <button type="button" class="tk-button add" :disabled="rowsOf(s).length >= maxRowsOf(s)" @click="addRow(s)">Add row</button>
        </div>
      </SettingRow>
    </div>
    <button type="button" class="quiet" data-testid="reset-plugin-settings" :disabled="!anyChanged" @click="resetAll">Reset all</button>
  </div>
</template>

<style scoped>
.form { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; }
.quiet { padding: 0; border: 0; background: none; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.quiet:hover:enabled { color: var(--tk-text); }
/* A table is its own line below the name; its rows wrap in a narrow panel. */
.table { flex: 1 1 100%; display: flex; flex-direction: column; align-items: stretch; gap: 6px; min-width: 0; }
/* Boxed, so a row that wraps in a narrow panel still reads as one row. */
.table-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; padding: 6px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); }
.table-row > .cell.cell { flex: 1 1 110px; width: auto; min-width: 0; }
.add { align-self: flex-start; }
.group { align-self: stretch; max-width: 640px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; overflow-wrap: anywhere; }
</style>
