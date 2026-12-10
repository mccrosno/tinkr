<script setup lang="ts">
// A card's looks, tuned without a message to the agent: a skin, a slider for each amount its
// style lines mention, and Reset. A card template also has the settings it offers the user.
import { computed } from 'vue'
import { parseFence } from '../../shared/data/query'
import type { CardTemplate } from '../chat/templates/draw'
import { paramLines, paramValues, type ParamValue, type TemplateParam } from '../chat/templates/manifest'
import { choicesOf } from '../plugins/settingsSchema'
import { useSettings } from '../stores/settings'
import { slidersFor, type SavedLooks } from '../chat/blocks/looksMenu'
import { skinNames } from '../chat/blocks/skins'
import type { Styling } from '../chat/blocks/styling'
import PopupBox from './PopupBox.vue'

const props = defineProps<{ x: number; y: number; anchor: HTMLElement; styling: Styling; saved: SavedLooks | null; template?: CardTemplate }>()
const emit = defineEmits<{ close: []; change: [saved: SavedLooks | null] }>()

const skins = skinNames()
const sliders = computed(() => slidersFor(props.styling.rules, props.saved ?? {}))
const chosen = computed(() => props.saved?.skin ?? props.styling.skin)

const settings = useSettings()
const offered = computed<TemplateParam[]>(() => props.template?.manifest.params.filter((p) => p.user) ?? [])
const values = computed(() => {
  const manifest = props.template?.manifest
  if (!manifest) return {}
  try {
    const written = manifest.data ? parseFence(props.styling.source, manifest.params.map((p) => p.key)).options : paramLines(props.styling.source, manifest)
    return paramValues(manifest, written, settings.cardDefaults(manifest.name), props.saved?.params)
  } catch {
    // The card is showing what's wrong with its lines.
    return {}
  }
})
function set(key: string, value: ParamValue) {
  emit('change', { ...props.saved, params: { ...props.saved?.params, [key]: value } })
}
const field = (event: Event) => event.target as HTMLInputElement
/** Use what is chosen here for every card of this template that doesn't say otherwise. */
function keep() {
  settings.setCardDefaults(props.template!.manifest.name, Object.fromEntries(offered.value.map((p) => [p.key, values.value[p.key]])))
}
const hasDefaults = computed(() => !!props.template && !!settings.cardDefaults(props.template.manifest.name))

const title = (name: string) => `${name.charAt(0).toUpperCase()}${name.slice(1)}`

function pick(event: Event) {
  emit('change', { ...props.saved, skin: (event.target as HTMLSelectElement).value })
}
function slide(id: string, event: Event) {
  emit('change', { ...props.saved, amounts: { ...props.saved?.amounts, [id]: Number((event.target as HTMLInputElement).value) } })
}
</script>

<template>
  <PopupBox class="card-looks" :x="x" :y="y" role="dialog" label="Card looks" :anchor="anchor" @close="emit('close')">
    <label class="row">
      <span>Skin</span>
      <select class="tk-input" :value="chosen" @change="pick">
        <option value="">Theme</option>
        <option v-for="name in skins" :key="name" :value="name">{{ title(name) }}</option>
      </select>
    </label>
    <label v-for="slider in sliders" :key="slider.id" class="slider">
      <span class="row">
        <span class="name" :title="slider.label">{{ slider.label }}</span>
        <output>{{ slider.words ? slider.words[slider.value] : slider.value }}</output>
      </span>
      <input type="range" :min="slider.min" :max="slider.max" :step="slider.step" :value="slider.value" @input="slide(slider.id, $event)" />
    </label>
    <template v-for="param in offered" :key="param.key">
      <label v-if="param.type === 'boolean'" class="row">
        <span class="name" :title="param.label">{{ param.label }}</span>
        <input type="checkbox" :checked="values[param.key] === true" @change="set(param.key, field($event).checked)" />
      </label>
      <label v-else-if="param.type === 'select'" class="row">
        <span class="name" :title="param.label">{{ param.label }}</span>
        <select class="tk-input" :value="values[param.key]" @change="set(param.key, field($event).value)">
          <option v-for="choice in choicesOf(param)" :key="choice.value" :value="choice.value">{{ choice.label }}</option>
        </select>
      </label>
      <label v-else-if="param.type === 'number' && param.min !== undefined && param.max !== undefined" class="slider">
        <span class="row">
          <span class="name" :title="param.label">{{ param.label }}</span>
          <output>{{ values[param.key] }}</output>
        </span>
        <input type="range" :min="param.min" :max="param.max" :step="param.step ?? 1" :value="values[param.key]" @input="set(param.key, Number(field($event).value))" />
      </label>
      <label v-else class="row">
        <span class="name" :title="param.label">{{ param.label }}</span>
        <input class="tk-input value" :type="param.type === 'number' ? 'number' : 'text'" :value="values[param.key]" @change="set(param.key, param.type === 'number' ? Number(field($event).value) : field($event).value)" />
      </label>
    </template>
    <div class="tk-menu-sep" role="separator" />
    <button v-if="offered.length" type="button" class="tk-menu-item" data-tk-part="menu.item" @click="keep">Use these by default</button>
    <button v-if="offered.length && hasDefaults" type="button" class="tk-menu-item" data-tk-part="menu.item" @click="settings.setCardDefaults(template!.manifest.name, undefined)">Forget my defaults</button>
    <button type="button" class="tk-menu-item" data-tk-part="menu.item" :disabled="!saved" @click="emit('change', null)">Reset</button>
  </PopupBox>
</template>

<style scoped>
.card-looks { width: 240px; }
.row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
label { padding: 4px 10px; }
.slider { display: block; font-size: calc(12px * var(--tk-text-scale)); }
.name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
output { color: var(--tk-text-muted); font-variant-numeric: tabular-nums; }
select, .value { flex: 1; min-width: 0; }
input[type='range'] { width: 100%; accent-color: var(--tk-accent); }
input[type='checkbox'] { accent-color: var(--tk-accent); }
</style>
