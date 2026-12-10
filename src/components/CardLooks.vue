<script setup lang="ts">
// A card's looks, tuned without a message to the agent: a skin, a slider for each amount its
// style lines mention, and Reset.
import { computed } from 'vue'
import { slidersFor, type SavedLooks } from '../chat/blocks/looksMenu'
import { skinNames } from '../chat/blocks/skins'
import type { Styling } from '../chat/blocks/styling'
import PopupBox from './PopupBox.vue'

const props = defineProps<{ x: number; y: number; anchor: HTMLElement; styling: Styling; saved: SavedLooks | null }>()
const emit = defineEmits<{ close: []; change: [saved: SavedLooks | null] }>()

const skins = skinNames()
const sliders = computed(() => slidersFor(props.styling.rules, props.saved ?? {}))
const chosen = computed(() => props.saved?.skin ?? props.styling.skin)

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
    <div class="tk-menu-sep" role="separator" />
    <button type="button" class="tk-menu-item" :disabled="!saved" @click="emit('change', null)">Reset</button>
  </PopupBox>
</template>

<style scoped>
.card-looks { width: 240px; }
.row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
label { padding: 4px 10px; }
.slider { display: block; font-size: 12px; }
.name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
output { color: var(--tk-text-muted); font-variant-numeric: tabular-nums; }
select { flex: 1; min-width: 0; }
input[type='range'] { width: 100%; accent-color: var(--tk-accent); }
</style>
