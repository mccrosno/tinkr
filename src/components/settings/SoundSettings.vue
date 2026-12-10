<script setup lang="ts">
// Settings > Sound: the switch and volume for all sounds, then each event's own switch
// and sound. The events and sounds are listed from stores/sounds.ts, plugins' included.
import { computed } from 'vue'
import { prefs, type NumberPreference } from '../../app/preferences'
import { oldChimesRunning } from '../../sound/events'
import { playPreview } from '../../sound/preview'
import { DEFAULT_SOUND, useSounds } from '../../stores/sounds'
import { UI_ICONS } from '../../builtins/icons'
import AppIcon from '../AppIcon.vue'
import SettingRow from './SettingRow.vue'

const store = useSounds()
const input = (e: Event) => e.target as HTMLInputElement
const select = (e: Event) => e.target as HTMLSelectElement

function setNumber(pref: NumberPreference, e: Event) {
  const box = input(e)
  if (box.value.trim() !== '') pref.set(Number(box.value))
  box.value = String(pref.get())
}

/** One row per event, with what its controls show. */
const rows = computed(() =>
  store.events.map(({ id, title, from, description }) => {
    const { enabled, sound } = store.prefsFor(id)
    const chosen = sound.get()
    return {
      id,
      description,
      enabled,
      sound,
      chosen,
      /** Chosen, but its plugin isn't running. */
      missing: chosen !== DEFAULT_SOUND && !store.sound(chosen),
      label: from ? `${title} (${from})` : title,
      changed: !enabled.isDefault() || !sound.isDefault(),
    }
  }),
)

function reset(id: string) {
  const { enabled, sound } = store.prefsFor(id)
  enabled.reset()
  sound.reset()
}

function test(id: string) {
  const clip = store.clipFor(id)
  if (clip) playPreview(clip)
}
</script>

<template>
  <div class="group">
    <SettingRow v-slot="{ bind }" label="Play sounds" tip="All of them: the ones below and plugins’ own. Volume is also beside the agent dot.":changed="!prefs.soundEnabled.isDefault()" @reset="prefs.soundEnabled.reset()">
      <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="sound-enabled" :checked="prefs.soundEnabled.get()" @change="prefs.soundEnabled.set(input($event).checked)" />
    </SettingRow>
    <SettingRow v-slot="{ bind }" label="Volume" description="In percent.":changed="!prefs.soundVolume.isDefault()" @reset="prefs.soundVolume.reset()">
      <input v-bind="bind" type="number" :min="prefs.soundVolume.min" :max="prefs.soundVolume.max" :step="prefs.soundVolume.step" :value="prefs.soundVolume.get()" @change="setNumber(prefs.soundVolume, $event)" />
      <button type="button" class="tk-icon-button" title="Play a test sound" aria-label="Play a test sound" :disabled="!prefs.soundEnabled.get()" @click="playPreview('done')"><AppIcon :icon="{ path: UI_ICONS.play }" :size="14" /></button>
    </SettingRow>
    <SettingRow
      v-slot="{ bind }"
      label="Only when I’m not looking"
      tip="Stay quiet while Tinkr is in front and the chat in question is on screen."
      :changed="!prefs.soundOnlyWhenAway.isDefault()"
      @reset="prefs.soundOnlyWhenAway.reset()"
    >
      <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="sound-only-away" :checked="prefs.soundOnlyWhenAway.get()" @change="prefs.soundOnlyWhenAway.set(input($event).checked)" />
    </SettingRow>
  </div>

  <p v-if="oldChimesRunning()" class="note" title="It plays its own sounds for the first three events below, so Tinkr’s stay quiet. Replace it with Chimes 2 (examples/plugins/chimes) or turn it off.">
    Your Chimes plugin replaces the first three sounds below.
  </p>

  <div class="group events">
    <SettingRow v-for="row in rows" :key="row.id" v-slot="{ bind }" :label="row.label" :description="row.description" :changed="row.changed" @reset="reset(row.id)">
      <input v-bind="bind" type="checkbox" class="tk-switch" :data-testid="`sound-event-${row.id}`" :checked="row.enabled.get()" @change="row.enabled.set(input($event).checked)" />
      <select :aria-label="`Sound for “${row.label}”`" :value="row.chosen" @change="row.sound.set(select($event).value)">
        <option :value="DEFAULT_SOUND">{{ store.defaultLabel(row.id) }}</option>
        <option v-for="s in store.sounds" :key="s.id" :value="s.id">{{ s.from ? `${s.title} (${s.from})` : s.title }}</option>
        <option v-if="row.missing" :value="row.chosen">{{ row.chosen }} (not available)</option>
      </select>
      <button type="button" class="tk-icon-button" title="Play it" :aria-label="`Play the sound for “${row.label}”`" :disabled="!prefs.soundEnabled.get()" @click="test(row.id)"><AppIcon :icon="{ path: UI_ICONS.play }" :size="14" /></button>
    </SettingRow>
  </div>
</template>

<style scoped>
.group { max-width: 640px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; overflow-wrap: anywhere; }
.events { margin-top: 10px; }
.note { max-width: 640px; margin: 10px 0 0; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
</style>
