<script setup lang="ts">
// The volume of Tinkr's sounds, beside the agent dot: a button that opens a small slider
// with a mute switch. The same two settings as Settings > Sound.
import { computed, ref } from 'vue'
import { prefs } from '../app/preferences'
import { UI_ICONS } from '../builtins/icons'
import { playPreview } from '../sound/preview'
import AppIcon from './AppIcon.vue'
import PopupBox from './PopupBox.vue'

/** Which side of the button the slider opens on. */
const props = defineProps<{ side: 'right' | 'below' }>()
const button = ref<HTMLButtonElement>()
const at = ref<{ x: number; y: number } | null>(null)

const volume = computed(() => prefs.soundVolume.get())
const muted = computed(() => !prefs.soundEnabled.get() || volume.value === 0)
const label = computed(() => (muted.value ? 'Sound: off' : `Sound: ${volume.value}%`))
const icon = computed(() => (muted.value ? UI_ICONS.volumeOff : volume.value < 50 ? UI_ICONS.volumeLow : UI_ICONS.volumeHigh))

function toggle() {
  if (at.value) return void (at.value = null)
  const r = button.value!.getBoundingClientRect()
  // Beside the rail the popup would run off the bottom; PopupBox moves it up to fit.
  at.value = props.side === 'right' ? { x: r.right + 8, y: r.top } : { x: r.left, y: r.bottom + 4 }
}

function slide(event: Event) {
  prefs.soundVolume.set(Number((event.target as HTMLInputElement).value))
  // Moving the slider is asking to hear something.
  if (!prefs.soundEnabled.get()) prefs.soundEnabled.set(true)
}

function mute() {
  if (muted.value) {
    prefs.soundEnabled.set(true)
    if (volume.value === 0) prefs.soundVolume.reset()
    playPreview('info')
  } else prefs.soundEnabled.set(false)
}
</script>

<template>
  <button ref="button" type="button" class="tk-icon-button" :title="label" :aria-label="label" aria-haspopup="dialog" :aria-expanded="!!at" data-testid="volume-button" @click="toggle">
    <AppIcon :icon="{ path: icon }" />
  </button>
  <PopupBox v-if="at" v-bind="at" role="dialog" label="Sound volume" :anchor="button" class="volume-popup" @close="at = null">
    <div class="row">
      <button type="button" class="tk-icon-button" :title="muted ? 'Turn sound on' : 'Mute'" :aria-label="muted ? 'Turn sound on' : 'Mute'" :aria-pressed="muted" data-testid="mute" @click="mute">
        <AppIcon :icon="{ path: icon }" :size="16" />
      </button>
      <!-- `change` fires on release: one sample of the new loudness, not a stream of them. -->
      <input
        type="range"
        aria-label="Volume"
        data-testid="volume-slider"
        :class="{ muted }"
        :min="prefs.soundVolume.min"
        :max="prefs.soundVolume.max"
        :step="prefs.soundVolume.step"
        :value="volume"
        :style="{ '--filled': `${volume}%` }"
        @input="slide"
        @change="playPreview('info')"
      />
      <span class="amount">{{ muted ? 'Off' : `${volume}%` }}</span>
    </div>
  </PopupBox>
</template>

<style scoped>
.row { display: flex; align-items: center; gap: 8px; padding: 2px 8px 2px 2px; }
.amount { min-width: 36px; text-align: right; font-size: calc(12px * var(--tk-text-scale)); font-variant-numeric: tabular-nums; color: var(--tk-text-muted); }
/* Drawn from tokens, so every theme gets its own accent: filled up to the thumb. */
input { appearance: none; width: 130px; height: 16px; margin: 0; background: none; cursor: pointer; }
input::-webkit-slider-runnable-track { height: 4px; border-radius: min(2px, var(--tk-radius-control)); background: linear-gradient(to right, var(--tk-accent) var(--filled), var(--tk-border) var(--filled)); }
input::-webkit-slider-thumb { appearance: none; width: 12px; height: 12px; margin-top: -4px; border: 0; border-radius: 50%; background: var(--tk-text); box-shadow: 0 0 0 2px var(--tk-popup); }
input:focus-visible { outline: 2px solid var(--tk-focus); outline-offset: 2px; border-radius: var(--tk-radius-sm); }
input.muted { opacity: 0.5; }
</style>
