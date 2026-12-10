<script setup lang="ts">
// Settings > Chat: the sites web pictures in replies load from without a press. Sites are
// added from under a picture ("Always from …"), not here, so a site is only ever allowed
// by looking at a picture from it. Here they are only listed and taken away.
import { computed } from 'vue'
import { pictureSites } from '../../app/pictureSites'
import { useSettings } from '../../stores/settings'
import { UI_ICONS } from '../../builtins/icons'
import AppIcon from '../AppIcon.vue'

const settings = useSettings()
/** Read through the settings, so the list follows a change. */
const sites = computed(() => {
  void settings.data
  return pictureSites.get()
})
</script>

<template>
  <h3>Pictures from the web</h3>
  <div class="group">
    <p class="note" title="A picture from any other site waits until you press it, because its address can carry things out of the chat. A site is allowed from the button under one of its pictures.">Pictures from allowed sites show at once.</p>
    <ul v-if="sites.length" data-testid="picture-sites">
      <li v-for="site in sites" :key="site">
        <span>{{ site }}</span>
        <button type="button" class="tk-icon-button" title="Remove" :aria-label="`Stop allowing ${site}`" @click="pictureSites.remove(site)"><AppIcon :icon="{ path: UI_ICONS.close }" :size="14" /></button>
      </li>
    </ul>
    <p v-else class="note empty">No sites allowed yet.</p>
  </div>
</template>

<style scoped>
h3 { margin: 18px 0 8px; font-size: calc(13px * var(--tk-text-scale)); font-weight: 600; }
.group { max-width: 640px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; overflow-wrap: anywhere; }
.note { margin: 0; padding: 10px 12px; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.empty { border-top: 1px solid var(--tk-border); }
ul { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--tk-border); }
li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 12px; }
li + li { border-top: 1px solid var(--tk-border); }
</style>
