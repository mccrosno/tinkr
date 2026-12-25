<script setup lang="ts">
// A panel's tab, a pill in its card's header (styled in dock.css), with a button that
// closes the panel: always there on the front tab, on the others while the pointer is
// over them. DockLayout.vue handles choosing and dragging it.
//
// This is plain Vue unless a skin other than Tinkr's draws `tk-dock-tab` (then it is the kit's
// tk-dock-tab, through <Tk>, which also shows the panel's icon). The listeners DockLayout puts
// on this component are forwarded to the kit's tab element, so choosing, dragging and
// the keys work the same; a press on the close button is not forwarded, as before.
import { computed, onBeforeUnmount, ref, useAttrs, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import Tk from './Tk'
import { useSkinned } from './skinned'
import { useKeybindings } from '../stores/keybindings'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'

const props = defineProps<{ panel: string; active: boolean }>()
const plugins = usePlugins()
const layout = useLayout()
const keys = useKeybindings()
const title = computed(() => plugins.panels.get(props.panel)?.title ?? props.panel)
/** The shortcut does something else in the editor and the terminal, so it isn't offered there. */
const hint = computed(() => (props.panel === 'editor' || props.panel === 'terminal' ? 'Close panel' : keys.hint('Close panel', 'panel.close')))

defineOptions({ inheritAttrs: false })
const attrs = useAttrs()
const skinned = useSkinned('tk-dock-tab')
const panelIcon = computed(() => plugins.panels.get(props.panel)?.icon)
/** The panel's icon, as path data: the kit draws that; a file icon ({ url }) isn't drawn. */
const icon = computed(() => {
  const found = plugins.panels.get(props.panel)?.icon
  return found && 'path' in found ? found.path : undefined
})

// The events the dock listens for on a tab, forwarded to the kit's tab element (see above).
const FORWARDED = ['pointerdown', 'keydown', 'keyup', 'click', 'dblclick', 'contextmenu']
const wrapper = ref<HTMLElement | null>(null)
let tab: Element | null = null
let observer: MutationObserver | null = null

function forward(e: Event) {
  if ((e.target as Element).closest('[data-tk-key="close"]')) return
  const handler = (attrs as Record<string, unknown>)[`on${e.type[0]!.toUpperCase()}${e.type.slice(1)}`]
  for (const fn of Array.isArray(handler) ? handler : [handler]) if (typeof fn === 'function') fn(e)
}
function detach() {
  if (tab) for (const type of FORWARDED) tab.removeEventListener(type, forward)
  tab = null
}
function attach() {
  const now = wrapper.value?.querySelector('[role="tab"]') ?? null
  if (now === tab) return
  detach()
  tab = now
  if (tab) for (const type of FORWARDED) tab.addEventListener(type, forward)
}
watch(wrapper, (box) => {
  observer?.disconnect()
  observer = null
  if (!box) return detach()
  // The kit puts its element in after this renders, and may draw it again (a skin that fell back).
  observer = new MutationObserver(attach)
  observer.observe(box, { childList: true, subtree: true })
  attach()
}, { flush: 'post' })
onBeforeUnmount(() => {
  observer?.disconnect()
  detach()
})
</script>

<template>
  <span v-if="skinned" ref="wrapper" class="tk-tab-host" style="display: contents">
    <Tk name="dock-tab" :title="title" :panel="panel" :active="active" :icon="icon" :close-hint="hint" :close-label="`Close ${title}`" @close="layout.close(panel)" />
  </span>
  <!-- `inheritAttrs` is off (the skinned branch forwards listeners by hand), so the dock's listeners are bound here. -->
  <div v-else v-bind="attrs" class="tk-tab" role="tab" tabindex="0" :aria-selected="active" data-tk-part="tab" :data-tk-panel="panel" :data-tk-state="active ? 'active' : undefined">
    <span v-if="panelIcon" class="tk-tab-icon" data-tk-part="tab.icon" :title="title" aria-hidden="true"><AppIcon :icon="panelIcon" :size="15" /></span>
    <span class="title" :title="title">{{ title }}</span>
    <!-- `.stop` on the press: it isn't picking or dragging the tab. -->
    <button type="button" class="tk-tab-close" tabindex="-1" :aria-label="`Close ${title}`" :title="hint" @pointerdown.stop.prevent @click.stop="layout.close(panel)">
      <svg viewBox="0 0 10 10" aria-hidden="true"><path d="m2 2 6 6m0-6-6 6" /></svg>
    </button>
  </div>
</template>

<style scoped>
.title { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tk-tab-close { display: flex; flex: none; align-items: center; justify-content: center; width: 18px; height: 18px; padding: 0; border: 0; border-radius: min(5px, var(--tk-radius-control)); background: none; color: var(--tk-text-muted); cursor: pointer; }
.tk-tab-close:hover { background: var(--tk-border); color: var(--tk-text); }
svg { width: 10px; height: 10px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; }
/* A header too narrow for every name (DockLayout marks it) shows the icons of the tabs behind.
   Their names are only hidden from sight, so each tab keeps its own. After the rules above, to win over them. */
.tk-tab-icon { display: none; flex: none; }
:global(.tk-tabs[data-tk-compact] .tk-tab:not([data-tk-state~='active'])) { padding: 0 8px; }
:global(.tk-tabs[data-tk-compact] .tk-tab:not([data-tk-state~='active']) .tk-tab-icon) { display: flex; }
:global(.tk-tabs[data-tk-compact] .tk-tab:not([data-tk-state~='active']) .tk-tab-icon + .title) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
:global(.tk-tabs[data-tk-compact] .tk-tab:not([data-tk-state~='active']) .tk-tab-icon ~ .tk-tab-close) { display: none !important; /* the kit's tab rules are in a later layer */ }
</style>
