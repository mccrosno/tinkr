<script setup lang="ts">
// The narrow strip left of the dock: icons of the pinned panels (click to show one, or
// to hide the card it's on), "+" for every panel, plugins' "statusbar" buttons, the
// button that collapses the rail, volume, Settings and the agent status dot. Drag a panel's tab onto it
// to pin the panel; drag an icon to reorder the pins, or out into the dock to put the panel there.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import type { PanelId } from '../layout/dock'
import { overPinTarget, pinDropBefore, startPanelDrag } from '../layout/drag'
import { navBox, navHeight } from '../layout/nav'
import { redrawn } from '../kit/icons'
import { railVM, type RailActions, type RailVM } from '../kit/skin/targets/rail'
import { pinInputs, railHeight } from '../views/rail/input'
import { useAppearance } from '../stores/appearance'
import { useKeybindings } from '../stores/keybindings'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { useRail } from '../stores/rail'
import ActionSlot from './ActionSlot.vue'
import AgentButton from './AgentButton.vue'
import IconButton from './IconButton.vue'
import PanelList from './PanelList.vue'
import SkinnedView from './SkinnedView'
import { iconRevision } from './iconRevision'
import { isHidden } from '../plugins/hidden'
import { useSkinned } from './skinned'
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
    if (!p || isHidden(p.plugin)) return []
    const enabled = plugins.panelEnabled(id)
    return [{ id, title: p.title, icon: p.icon, enabled, shown: !!layout.shown[id], badge: plugins.panelBadge(id) }]
  }),
)

/** Show the panel where it is; if it's already on screen, hide its card (it keeps its place). */
function press(p: { id: PanelId; enabled: boolean; shown: boolean }) {
  if (p.shown) layout.hide(p.id)
  else if (p.enabled) layout.show(p.id)
}

/** A press on an icon that may become a drag: the dock follows it (DockLayout.vue). A click still presses the icon. */
function grab(e: PointerEvent, id: PanelId) {
  if (e.button !== 0) return
  const p = pinned.value.find((q) => q.id === id)
  if (p) startPanelDrag.value?.(e, id, p.title)
}

// --- The labelled form --------------------------------------------------------------

const stacked = computed(() => !!navBox.value)
// The dock's own corner: it starts one gap in from the window's left (App.vue).
const position = computed(() => {
  const box = navBox.value
  return box ? { left: 'var(--tk-gap)', top: '0px', width: `${box.width}px`, height: `${box.height}px` } : undefined
})

// How tall the labelled form wants to be: views/rail/input.ts `railHeight`, from its rows
// and the buttons at the foot.
// The foot is one line of buttons (45px) until a narrow column wraps it, so it's measured.
const foot = ref<HTMLElement>()
const footHeight = ref(45)
const footWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
  // In the icon form the foot has no box of its own (0): keep the last real height.
  const el = watched as HTMLElement | null
  if (stacked.value && el?.offsetHeight) footHeight.value = el.offsetHeight
}) : null
// The foot to measure: ours, or the one a skin drew (the bundle "foot").
let watched: Element | null = null
function watchFoot() {
  const el = skinned.value ? (skin.value?.host()?.el.querySelector('[data-tk-key="foot"]') ?? null) : (foot.value ?? null)
  if (el === watched) return
  if (watched) footWatch?.unobserve(watched)
  watched = el
  if (el) footWatch?.observe(el)
}
onMounted(watchFoot)
const measure = () => (navHeight.value = railHeight(appearance.nav, pinned.value.length, footHeight.value))
const stop = watch([() => pinned.value.length, () => appearance.nav, footHeight], measure, { immediate: true })
onBeforeUnmount(() => {
  footWatch?.disconnect()
  stop()
  navHeight.value = 0
  navBox.value = null
})

// --- "+" ---------------------------------------------------------------------------
const addButton = ref<InstanceType<typeof IconButton> | null>(null)
/** The list's anchor: the "+" button's element (ours, or the one a skin drew), which it is placed beside. */
const addAnchor = ref<HTMLElement | null>(null)
/** The "+" button's element: the list is placed beside it and treats it as its anchor. */
const addEl = computed(() => addAnchor.value ?? addButton.value?.button() ?? null)
const list = ref<{ x: number; y: number } | null>(null)
function toggleList(given?: unknown) {
  if (list.value) return void (list.value = null)
  // Only a skin's own button element is an anchor. A click handler that passes its event
  // here by accident (`@click="toggleList"`) must not be mistaken for one.
  const anchor = given instanceof HTMLElement ? given : undefined
  addAnchor.value = anchor ?? null
  const r = (anchor ?? addEl.value!).getBoundingClientRect()
  list.value = { x: r.right + 8, y: r.top }
}

// --- Drawn by a skin (only once one is chosen for view:rail) --------------------------
// The same state and actions as the markup below, as a view-model (kit/skin/targets/rail.ts).
const skinned = useSkinned('view:rail')
const skin = ref<{ host(): { el: HTMLElement } | null } | null>(null)
// Made once: each reads the stores when called, so the VM's bundles can be kept.
const actions: RailActions = {
  press: (id) => {
    const p = pinned.value.find((q) => q.id === id)
    if (p) press(p)
  },
  toggleList: (el) => toggleList(el),
  collapse: () => rail.toggleCollapsed(),
  grab,
}
let last: RailVM | null = null
const railVm = computed<RailVM | null>(() => {
  if (!skinned.value) return (last = null)
  void iconRevision.value
  const box = navBox.value
  return (last = railVM(
    {
      box: box ? { width: box.width, height: box.height } : null,
      dropOver: overPinTarget.value,
      pins: pinInputs(pinned.value, redrawn),
      listOpen: !!list.value,
      collapseHint: keys.hint('Collapse the side bar', 'view.toggleRail'),
      labels: appearance.controlLabels,
    },
    actions,
    last,
  ))
})
// A skin draws its foot after mounting (and again when it changes), so measure once it's there.
watch([skinned, railVm], () => void nextTick(watchFoot))
</script>

<template>
  <!-- Drawn by a skin: the same parts, Tinkr's own pieces teleported into its ports. -->
  <SkinnedView v-if="skinned && railVm" ref="skin" target="view:rail" :vm="railVm">
    <template #default="{ ports }">
      <Teleport :to="ports.statusbar"><ActionSlot slot-name="statusbar" /></Teleport>
      <Teleport :to="ports.volume"><VolumeButton side="right" /></Teleport>
      <Teleport :to="ports.settings"><SettingsButton /></Teleport>
      <Teleport :to="ports.agent"><AgentButton side="right" /></Teleport>
      <PanelList v-if="list" v-bind="list" :anchor="addEl" @close="list = null" />
    </template>
  </SkinnedView>
  <!-- `data-pin-target`: the dock pins a tab dragged here (layout/drag.ts). -->
  <nav v-else class="rail" :class="{ over: overPinTarget, stacked }" :style="position" data-tk-part="rail" :data-tk-state="stacked ? 'stacked' : undefined" data-pin-target aria-label="Pinned panels">
    <div class="pins">
      <IconButton
        v-for="p in pinned"
        :key="p.id"
        class="pin"
        :class="{ 'drop-before': pinDropBefore === p.id }"
        :icon="p.icon"
        :size="stacked ? 17 : 19"
        :label="p.badge ? `${p.title}, needs attention` : p.title"
        :title="p.enabled ? p.title : `${p.title} (nothing to show)`"
        :pressed="p.shown"
        :aria-disabled="!p.enabled && !p.shown"
        :data-pin="p.id"
        data-tk-part="rail.button"
        :data-tk-panel="p.id"
        :data-tk-state="p.shown ? 'active' : undefined"
        @click="press(p)"
        @pointerdown="grab($event, p.id)"
      >
        <span v-if="stacked" class="label">{{ p.title }}</span>
        <span v-if="p.badge" class="badge" data-testid="rail-badge" />
      </IconButton>
      <div v-if="!stacked" class="divider" role="separator" />
      <IconButton ref="addButton" class="add" :class="{ 'drop-before': pinDropBefore === null }" :icon="{ path: UI_ICONS.plus }" :size="stacked ? 17 : 20" label="All panels" haspopup="dialog" :expanded="!!list" data-testid="all-panels" @click="toggleList()">
        <span v-if="stacked" class="label">All panels</span>
      </IconButton>
    </div>
    <PanelList v-if="list" v-bind="list" :anchor="addEl" @close="list = null" />
    <span class="spacer" />
    <div ref="foot" class="foot">
      <ActionSlot slot-name="statusbar" />
      <IconButton :icon="{ path: UI_ICONS.collapseLeft }" :size="16" label="Collapse the side bar" command="view.toggleRail" data-testid="rail-collapse" @click="rail.toggleCollapsed()" />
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
/* Where a dragged panel would be pinned: a line above the icon it would come before. */
.rail :deep(.drop-before) { box-shadow: 0 -3px 0 -1px var(--tk-accent); }
</style>
