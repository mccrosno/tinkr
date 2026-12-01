<script setup lang="ts">
// The docking area (dockview): every panel is a tab you can drag to split or stack it,
// and every group of tabs is a rounded card. This component provides the dock itself:
// a PanelHost per panel (where the panel's content is moved in), the tab pills, the
// header menu, Tinkr's colors, and the message shown when nothing is on screen.
// Panels come from the plugin registry; presets from the layout store.
import { computed, watch } from 'vue'
import { DockviewVue, type DockviewApi, type DockviewReadyEvent, type DockviewTheme } from 'dockview-vue'
import 'dockview-vue/dist/styles/dockview.css'
import { BUILT_IN_PANELS, Dock } from '../layout/dock'
import { paintPanels } from '../layout/panelColors'
import { stampCard } from '../layout/cardParts'
import { askAboutNewPlugins, pluginsReady } from '../plugins/boot'
import { useAppearance } from '../stores/appearance'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import EmptyDock from './EmptyDock.vue'
import PanelHost from './PanelHost.vue'
import PanelMenu from './PanelMenu.vue'
import PanelTab from './PanelTab.vue'

const layout = useLayout()
const plugins = usePlugins()
const appearance = useAppearance()

/** Dockview's colors come from CSS variables; `dockview-theme-tinkr` maps them to Tinkr's tokens (dock.css). */
const theme = computed<DockviewTheme>(() => ({
  name: 'tinkr',
  className: 'dockview-theme-tinkr',
  gap: appearance.gap,
  // The drop preview covers the whole card, header included.
  dndOverlayMounting: 'absolute',
  dndPanelOverlay: 'group',
}))

async function onReady(e: DockviewReadyEvent) {
  // Dev only: the e2e scripts inspect the layout.
  if (import.meta.env.DEV) Object.assign(window, { __tinkrDock: e.api })
  // Lay out the saved arrangement once the panels it mentions are registered.
  await pluginsReady()
  layout.attach(
    new Dock(
      e.api,
      (id) => {
        const p = plugins.panels.get(id)
        return p && { title: p.title, location: p.location }
      },
      () => appearance.gap,
    ),
  )
  // Dockview takes a new gap from the theme but only uses it at its next layout.
  // `post`: after the new theme has reached it and the room around it has changed.
  watch(() => appearance.gap, () => e.api.layout(e.api.width, e.api.height, true), { flush: 'post' })
  keepTitles(e.api)
  keepColors(e.api)
  keepParts(e.api)
  await askAboutNewPlugins()
}

/** Dockview builds the cards, headers and tabs, so their part names are put on here. */
function keepParts(api: DockviewApi) {
  let waiting = false
  const stamp = () => {
    waiting = false
    for (const g of api.groups) stampCard(g.element, g.activePanel?.id)
  }
  // After dockview and the tab components have drawn what changed.
  const soon = () => {
    if (waiting) return
    waiting = true
    requestAnimationFrame(stamp)
  }
  api.onDidLayoutChange(soon)
  api.onDidActivePanelChange(soon)
  api.onDidAddPanel(soon)
  soon()
}

/** Panels with their own amount of see-through keep their colors as they move (layout/panelColors.ts). */
function keepColors(api: DockviewApi) {
  const paint = () =>
    paintPanels(
      appearance.panelColors,
      plugins.panels.values(),
      api.groups.map((g) => ({ front: g.activePanel?.id, el: g.element })),
    )
  api.onDidLayoutChange(paint)
  api.onDidActivePanelChange(paint)
  // `sync`: colors are on before anything that copies them (the terminal) hears of a change.
  watch([() => appearance.panelColors, () => [...plugins.panels.keys()].join()], paint, { immediate: true, flush: 'sync' })
}

/** A panel's `ctx.setTitle` renames its tab (dockview keeps the title for its saved layouts). */
function keepTitles(api: DockviewApi) {
  watch(
    () => [...plugins.panels.values()].map((p) => [p.id, p.title] as const),
    (titles) => {
      for (const [id, title] of titles) {
        const panel = api.getPanel(id)
        if (panel && panel.title !== title) panel.api.setTitle(title)
      }
    },
    { immediate: true },
  )
}
</script>

<template>
  <!-- The wrapper carries the size: DockviewVue doesn't pass `class` through to its element. -->
  <div class="dock" data-tk-part="dock">
    <DockviewVue class="dock-inner" :theme="theme" @ready="onReady">
      <!-- Every panel is a "host" component; its id is in params. -->
      <template #panel-host="props">
        <PanelHost :panel="props.params?.params?.panel ?? props.params?.panel ?? props.api?.id" />
      </template>
      <!-- Layouts saved before Milestone 7 named the component after the panel. -->
      <template v-for="id in BUILT_IN_PANELS" :key="id" #[`panel-${id}`]>
        <PanelHost :panel="id" />
      </template>
      <template #defaultTab="props">
        <PanelTab :panel="props.api.id" :fallback="props.api.title" />
      </template>
      <template #rightHeaderActions="props">
        <PanelMenu :group="props.group" />
      </template>
    </DockviewVue>
    <EmptyDock v-if="layout.empty" />
  </div>
</template>

<style scoped>
.dock { position: relative; height: 100%; }
.dock > :deep(*) { height: 100%; }
</style>
