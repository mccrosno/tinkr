<script setup lang="ts">
// The controls for one plugin's settings, as listed in its plugin.json. Values live in
// settings.json under "plugin"; the plugin is told when one changes.
import { open } from '@tauri-apps/plugin-dialog'
import { computed } from 'vue'
import type { PluginSetting } from '../../plugins/api'
import { browseOptions, choicesOf, settingValue, usableValue } from '../../plugins/settingsSchema'
import { usePlugins } from '../../stores/plugins'
import { useSettingOptions } from '../../stores/settingOptions'
import { useSettings } from '../../stores/settings'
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
const changed = (s: PluginSetting) => valueOf(s) !== s.default
const anyChanged = computed(() => shown.value.some(changed))

/** As with Tinkr's own settings, the default isn't written down. */
function set(s: PluginSetting, value: unknown) {
  const usable = usableValue(s, value) ?? s.default
  store.setPluginValue(props.plugin, s.key, usable === s.default ? undefined : usable)
}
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
      </SettingRow>
    </div>
    <button type="button" class="quiet" data-testid="reset-plugin-settings" :disabled="!anyChanged" @click="resetAll">Reset all</button>
  </div>
</template>

<style scoped>
.form { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; }
.quiet { padding: 0; border: 0; background: none; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.quiet:hover:enabled { color: var(--tk-text); }
.group { align-self: stretch; max-width: 640px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; overflow-wrap: anywhere; }
</style>
