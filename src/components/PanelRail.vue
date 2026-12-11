<script setup lang="ts">
// The narrow strip left of the dock: icons of the pinned panels (click to show one, or
// to hide the card it's on), "+" for every panel, plugins' "statusbar" buttons, the
// button that collapses the rail, volume, Settings and the agent status dot. Drag a panel's tab onto it
// to pin the panel.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import type { PanelId } from '../layout/dock'
import { overPinTarget } from '../layout/drag'
import { navBox, navHeight } from '../layout/nav'
import { useAppearance } from '../stores/appearance'
import { useKeybindings } from '../stores/keybindings'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { useRail } from '../stores/rail'
import ActionSlot from './ActionSlot.vue'
import AgentButton from './AgentButton.vue'
import AppIcon from './AppIcon.vue'
import PanelList from './PanelList.vue'
import SettingsButton from './SettingsButton.vue'
import VolumeButton from './VolumeButton.vue'

const layout = useLayout()
const plugins = usePlugins()
const rail = useRail()
const appearance = useAppearance()
const keys = useKeybindings()

const pinned = computed(() =>
  rail.pins.flatMap((id) => {
    const p = plugins.panels.get(id)
    if (!p) return []
    const enabled = plugins.panelEnabled(id)
    return [{ id, title: p.title, icon: p.icon, enabled, shown: !!layout.shown[id], badge: plugins.panelBadge(id) }]
  }),
)

/** Show the panel where it is; if it's already on screen, hide its card (it keeps its place). */
function press(p: { id: PanelId; enabled: boolean; shown: boolean }) {
  if (p.shown) layout.hide(p.id)
  else if (p.enabled) layout.show(p.id)
}

// --- The labelled form --------------------------------------------------------------

const stacked = computed(() => !!navBox.value)
// The dock's own corner: it starts one gap in from the window's left (App.vue).
const position = computed(() => {
  const box = navBox.value
  return box ? { left: 'var(--tk-gap)', top: '0px', width: `${box.width}px`, height: `${box.height}px` } : undefined
})

// How tall the labelled form wants to be, measured from its rows so it's right before
// the first time it's shown too: each row, plus the buttons at the foot.
const ROW = 34
/** What's around the rows besides the foot itself: padding and borders. */
const AROUND = 13
// The foot is one line of buttons (45px) until a narrow column wraps it, so it's measured.
const foot = ref<HTMLElement>()
const footHeight = ref(45)
const footWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
  // In the icon form the foot has no box of its own (0): keep the last real height.
  if (stacked.value && foot.value?.offsetHeight) footHeight.value = foot.value.offsetHeight
}) : null
onMounted(() => foot.value && footWatch?.observe(foot.value))
const measure = () => (navHeight.value = appearance.nav === 'stacked' ? (pinned.value.length + 1) * ROW + footHeight.value + AROUND : 0)
const stop = watch([() => pinned.value.length, () => appearance.nav, footHeight], measure, { immediate: true })
onBeforeUnmount(() => {
  footWatch?.disconnect()
  stop()
  navHeight.value = 0
  navBox.value = null
})

// --- "+" ---------------------------------------------------------------------------
const addButton = ref<HTMLButtonElement>()
const list = ref<{ x: number; y: number } | null>(null)
function toggleList() {
  if (list.value) return void (list.value = null)
  const r = addButton.value!.getBoundingClientRect()
  list.value = { x: r.right + 8, y: r.top }
}
</script>

<template>
  <!-- `data-pin-target`: the dock pins a tab dragged here (layout/drag.ts). -->
  <nav class="rail" :class="{ over: overPinTarget, stacked }" :style="position" data-tk-part="rail" :data-tk-state="stacked ? 'stacked' : undefined" data-pin-target aria-label="Pinned panels">
    <div class="pins">
      <button
        v-for="p in pinned"
        :key="p.id"
        type="button"
        class="tk-icon-button pin"
        :title="p.enabled ? p.title : `${p.title} (nothing to show)`"
        :aria-label="p.badge ? `${p.title}, needs attention` : p.title"
        :aria-pressed="p.shown"
        :aria-disabled="!p.enabled && !p.shown"
        :data-pin="p.id"
        data-tk-part="rail.button"
        :data-tk-panel="p.id"
        :data-tk-state="p.shown ? 'active' : undefined"
        @click="press(p)"
      >
        <AppIcon :icon="p.icon" :title="p.title" :size="stacked ? 17 : 19" />
        <span v-if="stacked" class="label">{{ p.title }}</span>
        <span v-if="p.badge" class="badge" data-testid="rail-badge" />
      </button>
      <div v-if="!stacked" class="divider" role="separator" />
      <button ref="addButton" type="button" class="tk-icon-button add" title="All panels" aria-label="All panels" aria-haspopup="dialog" :aria-expanded="!!list" data-testid="all-panels" @click="toggleList">
        <AppIcon :icon="{ path: UI_ICONS.plus }" :size="stacked ? 17 : 20" />
        <span v-if="stacked" class="label">All panels</span>
      </button>
    </div>
    <PanelList v-if="list" v-bind="list" :anchor="addButton" @close="list = null" />
    <span class="spacer" />
    <div ref="foot" class="foot">
      <ActionSlot slot-name="statusbar" />
      <button type="button" class="tk-icon-button" :title="keys.hint('Collapse the side bar', 'view.toggleRail')" aria-label="Collapse the side bar" data-testid="rail-collapse" @click="rail.toggleCollapsed()">
        <AppIcon :icon="{ path: UI_ICONS.collapseLeft }" :size="16" />
      </button>
      <VolumeButton side="right" />
      <SettingsButton />
      <AgentButton side="right" />
    </div>
  </nav>
</template>

<style scoped>
/* The transparent border is where the "drop here" outline appears, without moving anything. */
.rail { position: relative; z-index: 6; flex: none; width: 46px; margin: 0 var(--tk-gap) 0 0; margin-left: var(--tk-gap); display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 4px 0; overflow-y: auto; border: 1px dashed transparent; border-radius: var(--tk-radius-card); }
/* A background picture would make the icons hard to see: give the rail a panel color. */
:global(.tk-has-background .rail) { background: var(--tk-surface); }
.pins, .foot { display: contents; }
.spacer { flex: 1; }
.rail :deep(.tk-icon-button) { width: 34px; height: 34px; border-radius: var(--tk-radius-sm); }
.badge { position: absolute; top: 5px; right: 5px; width: 7px; height: 7px; border-radius: 50%; background: var(--tk-danger); }
.divider { flex: none; width: 20px; height: 1px; margin: 2px 0; background: var(--tk-border); }

/* Stacked: a labelled card of its own, placed over the room the dock made. */
.rail.stacked { position: absolute; margin: 0; align-items: stretch; gap: 0; padding: 0; overflow: hidden; border: 1px solid var(--tk-card-border); background: var(--tk-bg); }
.stacked .pins { display: flex; flex-direction: column; gap: 2px; flex: 1; min-height: 0; overflow-y: auto; padding: 5px 6px 0; }
.stacked .pins .tk-icon-button { flex: none; width: 100%; height: 32px; justify-content: flex-start; gap: 10px; padding: 0 10px; border-radius: var(--tk-radius); font-size: calc(13px * var(--tk-text-scale)); }
.stacked .pins .tk-icon-button[aria-pressed='true'] { background: var(--tk-selection); color: var(--tk-text); }
.label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.stacked .badge { top: 13px; right: 10px; }
.stacked .spacer { display: none; }
.stacked .foot { display: flex; flex: none; flex-wrap: wrap; gap: 2px; padding: 5px 6px; border-top: 1px solid var(--tk-border); }
.rail.over { border: 1px dashed var(--tk-accent); background: var(--tk-selection); }
</style>
