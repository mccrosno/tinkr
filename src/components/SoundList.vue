<script setup lang="ts">
// One sound as a card, or several as a playlist.
import type { Artifact } from '../agent/types'
import SoundRow from './SoundRow.vue'
import SoundVolume from './SoundVolume.vue'

defineProps<{ sounds: Extract<Artifact, { kind: 'audio' }>[] }>()
</script>

<template>
  <figure class="sounds" data-tk-part="chat.artifact" data-tk-kind="audio" data-testid="artifact">
    <div v-if="sounds.length === 1" class="single">
      <SoundRow :sound="sounds[0]!" />
      <SoundVolume />
    </div>
    <template v-else>
      <div class="list">
        <SoundRow v-for="s in sounds" :key="s.id" :sound="s" />
      </div>
      <figcaption>
        <span>{{ sounds.length }} sounds</span>
        <SoundVolume />
      </figcaption>
    </template>
  </figure>
</template>

<style scoped>
.sounds { width: min(100%, 520px); margin: 0 auto; min-width: 0; container-type: inline-size; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; }
.single { display: flex; align-items: center; padding-right: 4px; }
/* About six rows, then it scrolls. */
.list { max-height: 200px; overflow-y: auto; }
.list > * + * { border-top: 1px solid var(--tk-border); }
figcaption { display: flex; align-items: center; justify-content: space-between; padding: 2px 4px 2px 10px; border-top: 1px solid var(--tk-border); font-size: 12px; color: var(--tk-text-muted); }
</style>
