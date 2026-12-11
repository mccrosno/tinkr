<script setup lang="ts">
// The window's shell: the title bar, the rail of pinned panels and the docking area.
// Everything inside comes from plugins (SPEC.md "Plugin system"): the panels (Chat, Chats, Files, Editor,
// Terminal, Console, Plugins) and the titlebar/statusbar buttons are registered by
// Tinkr's built-in plugins (src/builtins) through the same API as plugins on disk.
// Keyboard shortcuts are command keybindings, so plugins can add their own; the user
// can change any of them in Settings (stores/keybindings.ts).
import { onBeforeUnmount, onMounted } from 'vue'
import BackgroundLayer from './components/BackgroundLayer.vue'
import CommandPalette from './components/CommandPalette.vue'
import DockLayout from './components/DockLayout.vue'
import PanelRail from './components/PanelRail.vue'
import SafeModeBar from './components/SafeModeBar.vue'
import TitleBar from './components/TitleBar.vue'
import Alerts from './components/Alerts.vue'
import ViewerOverlay from './components/ViewerOverlay.vue'
import TourOverlay from './components/TourOverlay.vue'
import WhatsNew from './components/WhatsNew.vue'
import { ui } from './app/ui'
import { navBox } from './layout/nav'
import { useKeybindings } from './stores/keybindings'
import { useLayout } from './stores/layout'
import { usePlugins } from './stores/plugins'
import { useRail } from './stores/rail'
import { useSettings } from './stores/settings'

const layout = useLayout()
const plugins = usePlugins()
const keys = useKeybindings()
const rail = useRail()
const settings = useSettings()

// App shortcuts, from anywhere in the window: whatever command is bound to the key.
// (The editor's own shortcuts, like saving, are handled inside it first.)
function onKeydown(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing) return
  const command = keys.commandForKey(e)
  if (!command) return
  e.preventDefault()
  plugins.executeCommand(command.id).catch(() => {}) // failures are logged to the Console
}

// "Show only the background": the panels are made see-through, so the layout itself never
// changes. While they are, a key brings them back and does nothing else, so no shortcut
// acts on a panel that can't be seen.
const MODIFIERS = ['Control', 'Shift', 'Alt', 'AltGraph', 'Meta']
function onKeyWhileHidden(e: KeyboardEvent) {
  // The system's own keys (screenshots, closing the window) are left alone.
  if (!ui.backgroundOnly || MODIFIERS.includes(e.key) || e.metaKey || e.key === 'PrintScreen' || (e.altKey && e.key === 'F4')) return
  e.preventDefault()
  e.stopImmediatePropagation()
  if (!e.repeat) ui.backgroundOnly = false
}
// A title bar button opens something in the panels, so they come back for it. Dragging or
// resizing the window doesn't.
function onClickWhileHidden(e: MouseEvent) {
  if (ui.backgroundOnly && (e.target as Element).closest('button')) ui.backgroundOnly = false
}

// Layout and settings changes still waiting to be saved (saving waits for a pause) are
// written when the window closes.
function saveNow() {
  layout.flush()
  void settings.flushPending()
}

onMounted(() => {
  window.addEventListener('keydown', onKeyWhileHidden, true)
  window.addEventListener('click', onClickWhileHidden, true)
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('beforeunload', saveNow)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyWhileHidden, true)
  window.removeEventListener('click', onClickWhileHidden, true)
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('beforeunload', saveNow)
})
</script>

<template>
  <div class="app" data-tk-part="window">
    <BackgroundLayer />
    <TitleBar />
    <SafeModeBar />

    <main class="main" :class="{ collapsed: rail.collapsed || navBox, 'background-only': ui.backgroundOnly }">
      <PanelRail v-if="!rail.collapsed" />
      <DockLayout class="dock-area" />
      <!-- Over the panels only, so the title bar and its window buttons stay usable. -->
      <ViewerOverlay />
      <div v-if="ui.backgroundOnly" class="show-panels" title="Click or press a key to bring the panels back" @click="ui.backgroundOnly = false" />
    </main>

    <!-- Panel content waits here (hidden) while its panel isn't in the layout. -->
    <div id="tk-parking" class="parking" aria-hidden="true" />
    <CommandPalette />
    <WhatsNew />
    <TourOverlay />
    <Alerts />
  </div>
</template>

<style scoped>
.app { display: flex; flex-direction: column; height: 100%; }
/* `isolation`: the layers of the side bar and the dock stay under the title bar and popups.
   In here: the side bar 6, floating panels 11 and up, the viewer 1002. */
.main { position: relative; isolation: isolate; flex: 1; min-height: 0; display: flex; padding: 0 var(--tk-gap) var(--tk-gap) 0; }
.main.collapsed { padding-left: var(--tk-gap); }
.dock-area { flex: 1; min-width: 0; }
/* Opacity, not `visibility`: nothing inside a panel can undo it, and the Browser panel's
   native view still hides (ui/visible.ts). */
.background-only > :not(.show-panels) { opacity: 0; }
.show-panels { position: absolute; inset: 0; z-index: 1003; }
.parking { display: none; }
</style>
