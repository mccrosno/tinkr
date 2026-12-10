<script setup lang="ts">
// Settings > Chat: where `map` cards load their tiles from, and whether they do so without a
// press. "Always" is only ever turned on from a map's own button; here it can be taken back.
// Changing the address asks again, since a new site would see where the user looks.
import { computed, ref } from 'vue'
import { mapTiles } from '../../app/mapTiles'
import { DEFAULT_TILE_ADDRESS, tileSite } from '../../chat/blocks/mapModel'
import { useSettings } from '../../stores/settings'

const settings = useSettings()
/** Read through the settings, so these follow a change. */
const address = computed(() => {
  void settings.data
  return mapTiles.address()
})
const always = computed(() => {
  void settings.data
  return mapTiles.always()
})
const problem = ref('')

function save(event: Event) {
  const input = event.target as HTMLInputElement
  try {
    mapTiles.setAddress(input.value)
    problem.value = ''
  } catch (e) {
    problem.value = e instanceof Error ? e.message : String(e)
  }
}

function reset() {
  mapTiles.setAddress(undefined)
  problem.value = ''
}
</script>

<template>
  <h3>Maps</h3>
  <div class="group">
    <label class="row">
      <span title="Where map cards load their tiles from: an https address with {z}, {x} and {y}. Tiles are fetched by Tinkr, never from this computer or the local network.">Tile address</span>
      <input class="tk-input" type="url" spellcheck="false" autocapitalize="off" data-testid="map-tile-address" :value="address" @change="save" />
      <button v-if="address !== DEFAULT_TILE_ADDRESS" type="button" class="tk-button" @click="reset">Reset</button>
    </label>
    <p v-if="problem" class="note problem" role="alert">{{ problem }}</p>
    <p v-if="always" class="note row">
      <span>Maps load tiles from {{ tileSite(address) }} without asking.</span>
      <button type="button" class="tk-button" data-testid="map-tiles-stop" @click="mapTiles.stopAlways()">Ask first</button>
    </p>
    <p v-else class="note">Maps ask before loading tiles, because the site sees the area shown.</p>
  </div>
</template>

<style scoped>
h3 { margin: 18px 0 8px; font-size: calc(13px * var(--tk-text-scale)); font-weight: 600; }
.group { max-width: 640px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; overflow-wrap: anywhere; }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; padding: 8px 12px; font-size: calc(12px * var(--tk-text-scale)); }
.row .tk-input { flex: 1 1 220px; min-width: 0; }
.note { margin: 0; padding: 10px 12px; border-top: 1px solid var(--tk-border); color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.note.row { justify-content: space-between; }
.problem { color: var(--tk-danger); }
</style>
