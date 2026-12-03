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

// Layout and settings changes still waiting to be saved (saving waits for a pause) are
// written when the window closes.
function saveNow() {
  layout.flush()
  void settings.flushPending()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('beforeunload', saveNow)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('beforeunload', saveNow)
})
</script>

<template>
  <div class="app" data-tk-part="window">
    <BackgroundLayer />
    <TitleBar />
    <SafeModeBar />

    <main class="main" :class="{ collapsed: rail.collapsed || navBox }">
      <PanelRail v-if="!rail.collapsed" />
      <DockLayout class="dock-area" />
      <!-- Over the panels only, so the title bar and its window buttons stay usable. -->
      <ViewerOverlay />
    </main>

    <!-- Panel content waits here (hidden) while its panel isn't in the layout. -->
    <div id="tk-parking" class="parking" aria-hidden="true" />
    <CommandPalette />
    <Alerts />
  </div>
</template>

<style scoped>
.app { display: flex; flex-direction: column; height: 100%; }
.main { position: relative; flex: 1; min-height: 0; display: flex; padding: 0 var(--tk-gap) var(--tk-gap) 0; }
.main.collapsed { padding-left: var(--tk-gap); }
.dock-area { flex: 1; min-width: 0; }
.parking { display: none; }
</style>
