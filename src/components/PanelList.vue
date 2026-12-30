<script setup lang="ts">
// "All panels": every registered panel (plugins' too), where it is now, and whether
// it's pinned to the rail. Opened from the rail's "+" and from the empty dock.
import { isHidden } from '../plugins/hidden'
import { computed, ref } from 'vue'
import { matchesQuery } from '../app/paletteSearch'
import { openAnother } from '../app/panelInstances'
import { UI_ICONS } from '../builtins/icons'
import type { PanelId } from '../layout/dock'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { useRail } from '../stores/rail'
import AppIcon from './AppIcon.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import PopupBox from './PopupBox.vue'

defineProps<{ x: number; y: number; anchor?: HTMLElement | null }>()
const emit = defineEmits<{ close: [] }>()
const layout = useLayout()
const plugins = usePlugins()
const rail = useRail()

/** What's typed in the search box: the list starts searching as soon as you type. */
const query = ref('')

// The headings say open or not, so a row only says what they don't.
const STATE_LABELS = { open: '', hidden: 'Hidden', closed: '' }
// Copies of a panel (Pixel Studio 2...) are not listed: the panel's own row stands for them.
const rows = computed(() =>
  [...plugins.panels.values()]
    .filter((p) => !p.base && !isHidden(p.plugin) && (!query.value.trim() || matchesQuery(p.title, query.value)))
    .map((p) => {
      const enabled = plugins.panelEnabled(p.id)
      const ids = [p.id, ...plugins.instancesOf(p.id)]
      const open = ids.filter((id) => layout.state(id) === 'open').length
      const state = layout.state(p.id)
      const label = !enabled ? 'Nothing to show' : ids.length > 1 ? `${open} of ${ids.length} open` : STATE_LABELS[state]
      return { ...p, enabled, state, label }
    }),
)

/** The open ones first, under their own heading; each group keeps the registry's order. */
const groups = computed(() =>
  [
    { name: 'Open', rows: rows.value.filter((p) => p.state === 'open') },
    { name: 'Not open', rows: rows.value.filter((p) => p.state !== 'open') },
  ].filter((g) => g.rows.length),
)

/** Show the panel; if it is already in the layout and allows copies, open another one. */
function open(p: { id: PanelId; multiple?: boolean; state: 'open' | 'hidden' | 'closed' }) {
  emit('close')
  if (p.multiple && p.state !== 'closed') void openAnother(p.id)
  else layout.show(p.id)
}

const box = ref<HTMLElement>()
function onSearchKey(e: KeyboardEvent) {
  if (e.key === 'Enter') {
    const first = groups.value.flatMap((g) => g.rows).find((p) => p.enabled)
    if (first) open(first)
  } else if (e.key === 'ArrowDown') {
    box.value?.querySelector<HTMLButtonElement>('.open:not(:disabled)')?.focus()
  } else return
  e.preventDefault()
}

const menu = ref<{ x: number; y: number; title: string; items: MenuItem[] } | null>(null)
function openMenu(e: MouseEvent, p: (typeof rows.value)[number]) {
  const items: MenuItem[] = []
  items.push({ label: p.state === 'closed' ? 'Open' : 'Show', disabled: !p.enabled, run: () => layout.show(p.id) })
  if (p.multiple) items.push({ label: 'Open another', disabled: !p.enabled, run: () => void openAnother(p.id) })
  if (p.state === 'open') items.push({ label: 'Hide', run: () => layout.hide(p.id) })
  if (p.state !== 'closed') items.push({ label: 'Close', run: () => layout.close(p.id) })
  items.push({ label: `${rail.isPinned(p.id) ? 'Unpin from' : 'Pin to'} the side bar`, separator: true, run: () => rail.togglePin(p.id) })
  // Choosing something also puts the list away, as pressing a row does.
  menu.value = { x: e.clientX, y: e.clientY, title: p.title, items: items.map((item) => ({ ...item, run: () => (emit('close'), item.run()) })) }
}

/** The list closes on a press outside it; the menu is outside it, so it must not count. */
function closeList() {
  if (!menu.value) emit('close')
}

function openFloating(id: PanelId) {
  emit('close')
  layout.float(id, 'chat')
}
</script>

<template>
  <PopupBox class="panel-list" style="width: 300px; max-height: min(340px, 60vh)" role="dialog" label="All panels" :x="x" :y="y" :anchor="anchor" @close="closeList">
    <div ref="box" class="head">
      <div class="tk-menu-title">All panels</div>
      <input v-model="query" class="search" data-autofocus="true" data-tk-part="palette.input" type="search" placeholder="Search panels" aria-label="Search panels" autocomplete="off" @keydown="onSearchKey" />
    </div>
    <template v-for="g in groups" :key="g.name">
    <div class="group">{{ g.name }}</div>
    <div v-for="p in g.rows" :key="p.id" class="row" :data-panel-item="p.id" @contextmenu.prevent="openMenu($event, p)">
      <button type="button" class="tk-menu-item open" data-tk-part="menu.item" :disabled="!p.enabled" :title="p.multiple && p.state !== 'closed' ? `Open another ${p.title}` : undefined" @click="open(p)">
        <AppIcon :icon="p.icon" :title="p.title" :size="16" />
        <span class="title">{{ p.title }}</span>
        <span class="state">{{ p.label }}</span>
      </button>
      <button
        v-if="p.id !== 'chat'"
        type="button"
        class="tk-icon-button float"
        :disabled="!p.enabled"
        :title="`Open ${p.title} floating in this chat`"
        :aria-label="`Open ${p.title} floating in this chat`"
        @click="openFloating(p.id)"
      >
        <AppIcon :icon="{ path: UI_ICONS.float }" :size="15" />
      </button>
      <span v-else class="float" />
      <button
        type="button"
        class="tk-icon-button pin"
        :aria-pressed="rail.isPinned(p.id)"
        :title="`${rail.isPinned(p.id) ? 'Unpin' : 'Pin'} ${p.title}`"
        :aria-label="`${rail.isPinned(p.id) ? 'Unpin' : 'Pin'} ${p.title}`"
        @click="rail.togglePin(p.id)"
      >
        <AppIcon :icon="{ path: UI_ICONS.pin }" :size="15" />
      </button>
    </div>
    </template>
    <div v-if="!rows.length" class="none">No panel matches "{{ query }}"</div>
  </PopupBox>
  <ContextMenu v-if="menu" v-bind="menu" @close="menu = null" />
</template>

<style scoped>
/* A little shorter than the window; it scrolls, and the title and search stay in view. */
/* The popup has 5px of padding; the header reaches up over it so rows don't show above it. */
.head { position: sticky; top: -5px; margin-top: -5px; padding-top: 5px; z-index: 1; background: var(--tk-popup); padding-bottom: 4px; }
.search { width: 100%; box-sizing: border-box; padding: 6px 10px; border: 0; border-bottom: 1px solid var(--tk-border); background: var(--tk-bg); outline: none; font-size: calc(13px * var(--tk-text-scale)); }
.none { padding: 8px 10px; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.row { display: flex; align-items: center; gap: 4px; }
.open { flex: 1; min-width: 0; justify-content: flex-start; gap: 10px; padding-block: 5px; }
.title { flex: 1; overflow: hidden; text-overflow: ellipsis; }
.state { font-size: calc(11px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.float { flex: none; width: 24px; height: 24px; color: var(--tk-text-muted); }
.float:hover:not(:disabled) { color: var(--tk-text); }
.group { padding: 8px 10px 2px; color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); font-weight: 600; text-transform: uppercase; }
.pin { flex: none; width: 24px; height: 24px; color: var(--tk-text-muted); }
.pin:hover { color: var(--tk-text); }
.pin[aria-pressed='true'] { background: var(--tk-surface-2); color: var(--tk-text); }
</style>
