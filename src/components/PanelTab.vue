<script setup lang="ts">
// A panel's tab, drawn as a pill in its card's header (styled in dock.css), with a
// button that closes the panel: always there on the front tab, on the others while the
// pointer is over them.
import { computed } from 'vue'
import { useKeybindings } from '../stores/keybindings'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'

const props = defineProps<{ panel: string; fallback?: string }>()
const plugins = usePlugins()
const layout = useLayout()
const keys = useKeybindings()
const title = computed(() => plugins.panels.get(props.panel)?.title ?? props.fallback ?? props.panel)
/** The shortcut does something else in the editor and the terminal, so it isn't offered there. */
const hint = computed(() => (props.panel === 'editor' || props.panel === 'terminal' ? 'Close panel' : keys.hint('Close panel', 'panel.close')))
</script>

<template>
  <div class="tk-tab" :data-tk-tab="panel">
    <span class="title" :title="title">{{ title }}</span>
    <!-- `.prevent` on both: the dock then doesn't take the press as picking or dragging the tab. -->
    <button type="button" class="tk-tab-close" tabindex="-1" :aria-label="`Close ${title}`" :title="hint" @pointerdown.prevent @click.prevent="layout.close(panel)">
      <svg viewBox="0 0 10 10" aria-hidden="true"><path d="m2 2 6 6m0-6-6 6" /></svg>
    </button>
  </div>
</template>

<style scoped>
.tk-tab { display: flex; align-items: center; gap: 4px; }
.title { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tk-tab-close { display: flex; flex: none; align-items: center; justify-content: center; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 5px; background: none; color: var(--tk-text-muted); cursor: pointer; }
.tk-tab-close:hover { background: var(--tk-border); color: var(--tk-text); }
svg { width: 10px; height: 10px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; }
</style>
