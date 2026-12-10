<script setup lang="ts">
// The volume of the chat's sounds: a speaker button that opens a small slider.
import { computed, ref } from 'vue'
import { useCardVolume } from '../chat/cardSound'
import { UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'
import PopupBox from './PopupBox.vue'

const volume = useCardVolume()
const button = ref<HTMLButtonElement>()
const at = ref<{ x: number; y: number } | null>(null)
const icon = computed(() => (volume.value === 0 ? UI_ICONS.volumeOff : volume.value < 50 ? UI_ICONS.volumeLow : UI_ICONS.volumeHigh))
const label = computed(() => `Volume: ${volume.value}%`)

function toggle() {
  if (at.value) return void (at.value = null)
  const r = button.value!.getBoundingClientRect()
  at.value = { x: r.right - 190, y: r.bottom + 4 }
}
</script>

<template>
  <button ref="button" type="button" class="tk-icon-button volume" :title="label" :aria-label="label" aria-haspopup="dialog" :aria-expanded="!!at" @click="toggle">
    <AppIcon :icon="{ path: icon }" :size="15" />
  </button>
  <PopupBox v-if="at" v-bind="at" role="dialog" label="Volume" :anchor="button" @close="at = null">
    <div class="row">
      <input v-model.number="volume" type="range" min="0" max="100" step="5" aria-label="Volume" :style="{ '--filled': `${volume}%` }" />
      <span class="amount">{{ volume }}%</span>
    </div>
  </PopupBox>
</template>

<style scoped>
.volume { min-width: 24px; height: 24px; }
.row { display: flex; align-items: center; gap: 8px; padding: 2px 8px; }
.amount { min-width: 36px; text-align: right; font-size: calc(12px * var(--tk-text-scale)); font-variant-numeric: tabular-nums; color: var(--tk-text-muted); }
input { appearance: none; width: 130px; height: 16px; margin: 0; background: none; cursor: pointer; }
input::-webkit-slider-runnable-track { height: 4px; border-radius: min(2px, var(--tk-radius-control)); background: linear-gradient(to right, var(--tk-accent) var(--filled), var(--tk-border) var(--filled)); }
input::-webkit-slider-thumb { appearance: none; width: 12px; height: 12px; margin-top: -4px; border: 0; border-radius: 50%; background: var(--tk-text); box-shadow: 0 0 0 2px var(--tk-popup); }
input:focus-visible { outline: 2px solid var(--tk-focus); outline-offset: 2px; border-radius: var(--tk-radius-sm); }
</style>
