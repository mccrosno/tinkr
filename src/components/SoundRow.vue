<script setup lang="ts">
// One sound: play, name, seek bar and time, drawn from the theme's colors. Used alone, as a
// playlist row, and inside a mixed gallery.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { Artifact } from '../agent/types'
import { clock, onlyThis, useCardVolume } from '../chat/cardSound'
import { UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ sound: Extract<Artifact, { kind: 'audio' }> }>()

const audio = ref<HTMLAudioElement>()
const volume = useCardVolume()
const playing = ref(false)
const time = ref(0)
const length = ref(0)

// A blob URL rather than a data URL: a long base64 string is slow to seek in.
const src = ref('')
const release = () => src.value && URL.revokeObjectURL(src.value)
watch(
  () => props.sound.data,
  (data) => {
    release()
    src.value = data ? URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: props.sound.mediaType })) : ''
  },
  { immediate: true },
)
onBeforeUnmount(release)
watch([volume, audio], () => audio.value && (audio.value.volume = volume.value / 100))

const waiting = computed(() => (props.sound.later?.failed ? "Couldn't load" : props.sound.later ? 'Loading…' : ''))
const started = computed(() => playing.value || time.value > 0)

function toggle() {
  const a = audio.value
  if (!a || waiting.value) return
  if (!a.paused) return a.pause()
  onlyThis(a)
  void a.play().catch(() => {})
}
function seek(e: Event) {
  if (audio.value) audio.value.currentTime = time.value = Number((e.target as HTMLInputElement).value)
}
</script>

<template>
  <div class="sound-row" :class="{ started }">
    <button type="button" class="tk-icon-button play" :disabled="!!waiting" :title="playing ? 'Pause' : 'Play'" :aria-label="`${playing ? 'Pause' : 'Play'} ${sound.title}`" @click="toggle">
      <AppIcon :icon="{ path: playing ? UI_ICONS.pause : UI_ICONS.play }" :size="15" />
    </button>
    <span class="name" :title="sound.savedTo ?? sound.title">{{ sound.title }}</span>
    <input class="seek" type="range" min="0" step="any" :max="length || 1" :value="time" aria-label="Position" :style="{ '--filled': `${length ? (time / length) * 100 : 0}%` }" @input="seek" />
    <span class="time">{{ waiting || clock(started ? length - time : length) }}</span>
    <audio
      ref="audio"
      preload="metadata"
      :src="src || undefined"
      @loadedmetadata="length = audio!.duration"
      @timeupdate="time = audio!.currentTime"
      @play="playing = true"
      @pause="playing = false"
      @ended="time = 0"
    />
  </div>
</template>

<style scoped>
.sound-row { display: flex; flex: 1; align-items: center; gap: 8px; min-width: 0; padding: 3px 6px; font-size: calc(12.5px * var(--tk-text-scale)); color: var(--tk-text); }
.sound-row.started { background: var(--tk-surface-2); }
.play { min-width: 26px; height: 26px; }
.started .play { color: var(--tk-accent); }
.name { flex: 0 1 160px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.time { flex: none; font-size: calc(12px * var(--tk-text-scale)); font-variant-numeric: tabular-nums; color: var(--tk-text-muted); }
.seek { appearance: none; flex: 1; min-width: 30px; height: 14px; margin: 0; background: none; cursor: pointer; }
.seek::-webkit-slider-runnable-track { height: 3px; border-radius: min(2px, var(--tk-radius-control)); background: linear-gradient(to right, var(--tk-accent) var(--filled), var(--tk-border) var(--filled)); }
.seek::-webkit-slider-thumb { appearance: none; width: 9px; height: 9px; margin-top: -3px; border: 0; border-radius: 50%; background: var(--tk-accent); opacity: 0; }
.seek:hover::-webkit-slider-thumb, .seek:focus-visible::-webkit-slider-thumb { opacity: 1; }
.seek:focus-visible { outline: 2px solid var(--tk-focus); border-radius: var(--tk-radius-sm); }
audio { display: none; }
/* In a narrow chat the name matters more than the seek bar, then more than the time. */
@container (max-width: 300px) {
  .seek { display: none; }
  .name { flex: 1 1 0; }
}
@container (max-width: 170px) {
  .time { display: none; }
}
</style>
