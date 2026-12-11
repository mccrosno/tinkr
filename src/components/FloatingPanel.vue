<script setup lang="ts">
// A floating panel's window: a slim title bar (drag it to move), the panel under it, and
// edges to drag for its size. DockLayout.vue places it and handles the dragging; what the
// buttons do is the layout store's.
import { computed, ref } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import type { Edges } from '../layout/floats'
import { useLayout, type ActiveFloat } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { useRail } from '../stores/rail'
import AppIcon from './AppIcon.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import PanelHost from './PanelHost.vue'

const props = defineProps<{ float: ActiveFloat; dragging: boolean }>()
const emit = defineEmits<{ move: [event: PointerEvent]; resize: [event: PointerEvent, edges: Edges] }>()
const layout = useLayout()
const plugins = usePlugins()
const rail = useRail()

const entry = computed(() => plugins.panels.get(props.float.panel))
const title = computed(() => entry.value?.title ?? props.float.panel)
const everywhere = computed(() => props.float.scope === 'window')
const scopeTip = computed(() => (everywhere.value ? 'Showing in every chat. Click to keep it in this chat only' : 'Showing in this chat only. Click to keep it over every chat'))
const toggleScope = () => layout.float(props.float.panel, everywhere.value ? 'chat' : 'window')

const EDGES: [string, Edges][] = [
  ['top', { top: true }],
  ['bottom', { bottom: true }],
  ['left', { left: true }],
  ['right', { right: true }],
  ['top-left', { top: true, left: true }],
  ['top-right', { top: true, right: true }],
  ['bottom-left', { bottom: true, left: true }],
  ['bottom-right', { bottom: true, right: true }],
]

const menu = ref<{ x: number; y: number; title: string; items: MenuItem[] } | null>(null)
function openMenu(e: MouseEvent) {
  const id = props.float.panel
  menu.value = {
    x: e.clientX,
    y: e.clientY,
    title: title.value,
    items: [
      { label: 'Dock it', run: () => layout.dock(id) },
      { label: everywhere.value ? 'Keep it in this chat only' : 'Float it everywhere', run: toggleScope },
      { label: props.float.collapsed ? 'Unroll' : 'Roll up', run: () => layout.toggleCollapsed(id) },
      { label: `${rail.isPinned(id) ? 'Unpin from' : 'Pin to'} the side bar`, separator: true, run: () => rail.togglePin(id) },
      { label: 'Close panel', separator: true, run: () => layout.close(id) },
    ],
  }
}

function pressHeader(e: PointerEvent) {
  if (e.button !== 0 || (e.target as Element).closest('button')) return
  emit('move', e)
}
</script>

<template>
  <section
    class="tk-float"
    :class="{ collapsed: float.collapsed }"
    data-tk-part="float"
    :data-tk-panel="float.panel"
    :data-tk-state="dragging ? 'dragging' : float.collapsed ? 'collapsed' : undefined"
    :data-tk-scope="float.scope"
    :data-tk-floating="dragging ? 'all' : ''"
    :data-tk-z="float.z"
    role="dialog"
    :aria-label="`${title} (floating)`"
    @pointerdown.capture="layout.raise(float.panel)"
    @focusin="layout.raise(float.panel)"
  >
    <header class="tk-float-header" data-tk-part="float.header" @pointerdown="pressHeader" @dblclick="layout.toggleCollapsed(float.panel)" @contextmenu.prevent="openMenu">
      <AppIcon v-if="entry?.icon" :icon="entry.icon" :title="title" :size="14" />
      <span class="title">{{ title }}</span>
      <div class="buttons" @dblclick.stop>
        <button
          v-for="(b, i) in entry?.buttons ?? []"
          :key="i"
          type="button"
          class="tk-icon-button own"
          :title="b.title"
          :aria-label="b.title"
          @click="plugins.pressPanelButton(float.panel, i)"
        >
          <AppIcon :icon="{ path: b.icon }" :size="14" />
        </button>
        <button type="button" class="tk-icon-button" :title="scopeTip" :aria-label="scopeTip" :aria-pressed="everywhere" data-testid="float-scope" @click="toggleScope">
          <AppIcon :icon="{ path: UI_ICONS.pin }" :size="14" />
        </button>
        <button
          type="button"
          class="tk-icon-button"
          :title="float.collapsed ? 'Unroll' : 'Roll up'"
          :aria-label="float.collapsed ? 'Unroll' : 'Roll up'"
          :aria-expanded="!float.collapsed"
          data-testid="float-collapse"
          @click="layout.toggleCollapsed(float.panel)"
        >
          <AppIcon :icon="{ path: float.collapsed ? UI_ICONS.unroll : UI_ICONS.rollUp }" :size="14" />
        </button>
        <button type="button" class="tk-icon-button" title="Dock it" aria-label="Dock it" data-testid="float-dock" @click="layout.dock(float.panel)">
          <AppIcon :icon="{ path: UI_ICONS.dock }" :size="14" />
        </button>
        <button type="button" class="tk-icon-button" title="Close panel" aria-label="Close panel" data-testid="float-close" @click="layout.close(float.panel)">
          <AppIcon :icon="{ path: UI_ICONS.close }" :size="14" />
        </button>
      </div>
    </header>
    <div v-show="!float.collapsed" class="tk-float-body">
      <PanelHost :panel="float.panel" />
    </div>
    <template v-if="!float.collapsed">
      <div v-for="[name, edges] in EDGES" :key="name" :class="['tk-float-edge', name]" aria-hidden="true" @pointerdown="emit('resize', $event, edges)" />
    </template>
    <ContextMenu v-if="menu" v-bind="menu" @close="menu = null" />
  </section>
</template>
