<script setup lang="ts">
// A panel card's menu: full screen, what dragging the tab can do without dragging,
// keeping the card's size, pinning the panel to the rail, and closing it. The ⋯ button
// opens it for the card's front tab; DockLayout.vue opens it on a right-click (`open`).
import { ref } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import type { CardView } from '../layout/dock'
import { openAnother } from '../app/panelInstances'
import { pageOfPanel } from '../app/panelSettings'
import { useSettingsView } from '../stores/settingsView'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { useRail } from '../stores/rail'
import AppIcon from './AppIcon.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'

const props = defineProps<{ card: CardView }>()
const layout = useLayout()
const plugins = usePlugins()
const rail = useRail()
const button = ref<HTMLButtonElement>()
const menu = ref<{ x: number; y: number; title: string; items: MenuItem[] } | null>(null)

const run = (command: string, arg?: string) => void plugins.executeCommand(command, arg).catch(() => {}) // logged to the Console

/** What opens this panel's settings, if it has any: a built-in's page, or its plugin's own. */
function settingsOf(id: string): (() => void) | undefined {
  const page = pageOfPanel(id)
  if (page)
    return () => {
      useSettingsView().showSection(page)
      run('view.settings')
    }
  if (id === 'plugins') return () => run('view.pluginSettings')
  const owner = plugins.panels.get(id)?.plugin
  const record = owner ? plugins.record(owner) : undefined
  if (record?.dir && Object.keys(record.manifest?.settings ?? {}).length) return () => run('view.pluginSettings', owner)
}

/** Open the menu for one of the card's panels, with its top left corner at (x, y). */
function open(id: string, x: number, y: number) {
  const full = props.card.fullScreen
  const items: MenuItem[] = [{ label: full ? 'Exit full screen' : 'Full screen', run: () => layout.toggleFullScreen(id) }]
  // The chat can't float: it is what a chat's floating panels float in.
  if (id !== 'chat') {
    items.push({ label: 'Float in this chat', separator: true, run: () => void layout.float(id, 'chat') })
    items.push({ label: 'Float everywhere', run: () => void layout.float(id, 'window') })
  }
  // Moving and sizing are about the arrangement, which full screen covers up.
  if (!full) {
    const moves: MenuItem[] = []
    if (props.card.tabs.length > 1) {
      for (const [side, label] of [['left', 'left'], ['right', 'right'], ['top', 'up'], ['bottom', 'down']] as const) {
        moves.push({ label: `Split ${label}`, run: () => layout.split(id, side) })
      }
    }
    for (const [i, edge] of (['left', 'right', 'bottom'] as const).entries()) {
      moves.push({ label: `Move to the ${edge} edge`, separator: i === 0 && moves.length > 0, run: () => layout.toEdge(id, edge) })
    }
    moves[0].separator = true
    items.push(...moves)
    const { keep } = props.card
    if (keep) {
      // A card that keeps its size stays put as the window and the other cards change.
      items.push({ label: keep.on ? `Let the ${keep.axis} adjust` : `Keep this ${keep.axis}`, separator: true, run: () => layout.toggleKeepSize(id) })
    }
  }
  items.push({ label: `${rail.isPinned(id) ? 'Unpin from' : 'Pin to'} the side bar`, separator: true, run: () => rail.togglePin(id) })
  const entry = plugins.panels.get(id)
  const settings = settingsOf(entry?.base ?? id)
  if (settings) items.push({ label: `${plugins.panels.get(entry?.base ?? id)?.title ?? entry?.title ?? id} settings…`, run: settings })
  if (entry?.multiple) items.push({ label: `Open another ${plugins.panels.get(entry.base ?? id)?.title ?? entry.title}`, separator: true, run: () => void openAnother(id) })
  items.push({ label: 'Close panel', separator: !!entry?.multiple, run: () => layout.close(id) })
  menu.value = { x, y, title: plugins.panels.get(id)?.title ?? id, items }
}
defineExpose({ open })

function toggle() {
  if (menu.value) return void (menu.value = null)
  const r = button.value!.getBoundingClientRect()
  // Right-aligned under the button; the menu moves itself back on screen if needed.
  open(props.card.front, r.right - 200, r.bottom + 4)
}
</script>

<template>
  <button
    ref="button"
    type="button"
    class="tk-icon-button more"
    aria-label="Panel options"
    title="Panel options"
    aria-haspopup="menu"
    :aria-expanded="!!menu"
    data-testid="panel-menu"
    @click="toggle"
  >
    <AppIcon :icon="{ path: UI_ICONS.more }" :size="18" />
  </button>
  <ContextMenu v-if="menu" v-bind="menu" :anchor="button" @close="menu = null" />
</template>

<style scoped>
.more { align-self: center; margin-right: 6px; }
.more :deep(path) { stroke-width: 2.5; }
</style>
