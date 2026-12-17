<script setup lang="ts">
// What you grab a group of cards by (layout/dock.ts, `GroupView`), in one of two looks
// (Settings > Appearance, `appearance.groupStyle`):
// - frame: a title strip with the group's name, which a double-click renames, and a ⋯ button.
// - compact: no strip, just the group's border. Its four edges are the handle, so the cards
//   keep the room; a double-click on one renames, a right-click opens the menu, and hovering
//   shows the name.
// Either way, pressing the handle starts dragging the whole group (DockLayout.vue handles
// that), and the menu is the same: rename, keep the size, hide, ungroup, close all.
import { nextTick, ref, watch } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import type { GroupView } from '../layout/dock'
import { GROUP_INSETS } from '../layout/geometry'
import { useLayout } from '../stores/layout'
import AppIcon from './AppIcon.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'

const props = defineProps<{ group: GroupView; compact?: boolean }>()
const emit = defineEmits<{ press: [event: PointerEvent] }>()
const layout = useLayout()

const button = ref<HTMLButtonElement>()
const field = ref<HTMLInputElement>()
const menu = ref<{ x: number; y: number; items: MenuItem[] } | null>(null)
/** The name being typed, while renaming. */
const draft = ref<string | null>(null)

async function rename() {
  draft.value = props.group.name
  await nextTick()
  field.value?.select()
}

// A card's menu can ask for the box too.
watch(
  () => layout.renamingGroup,
  (id) => {
    if (id !== props.group.id) return
    layout.renamingGroup = null
    void rename()
  },
  { immediate: true },
)

function finish(save: boolean) {
  if (draft.value === null) return
  if (save) layout.renameGroup(props.group.id, draft.value)
  draft.value = null
}

function open(x: number, y: number) {
  const { keep, id, name } = props.group
  const items: MenuItem[] = [{ label: 'Rename…', action: 'group-rename', run: rename }]
  if (keep) items.push({ label: keep.on ? `Let the ${keep.axis} adjust` : `Keep this ${keep.axis}`, run: () => layout.toggleKeepGroup(id) })
  items.push({ label: 'Hide group', separator: true, run: () => layout.hideGroup(id) })
  items.push({ label: 'Ungroup', action: 'group-ungroup', title: `Take "${name}" apart; its cards stay where they are`, run: () => layout.ungroup(id) })
  items.push({ label: 'Close all panels', separator: true, danger: true, run: () => layout.closeGroup(id) })
  menu.value = { x, y, items }
}

function toggle() {
  if (menu.value) return void (menu.value = null)
  const r = button.value!.getBoundingClientRect()
  open(r.right - 200, r.bottom + 4)
}

function press(e: PointerEvent) {
  // The menu button and the name box are for clicking, not dragging.
  if ((e.target as Element).closest('button, input')) return
  emit('press', e)
}

const hint = () => `${props.group.name}: drag to move the group, double-click to rename, right-click for its menu`
</script>

<template>
  <!-- Compact: the four edges of the border are the handle. -->
  <template v-if="compact">
    <div
      v-for="edge in ['top', 'right', 'bottom', 'left']"
      :key="edge"
      class="tk-group-edge"
      :class="edge"
      data-tk-part="group.edge"
      :title="hint()"
      @pointerdown="press"
      @dblclick="rename"
      @contextmenu.prevent="open($event.clientX, $event.clientY)"
    />
    <input
      v-if="draft !== null"
      ref="field"
      v-model="draft"
      class="tk-group-rename floating"
      type="text"
      maxlength="60"
      aria-label="Group name"
      @keydown.enter.prevent="finish(true)"
      @keydown.escape.prevent.stop="finish(false)"
      @blur="finish(true)"
    />
    <ContextMenu v-if="menu" v-bind="menu" :title="group.name" @close="menu = null" />
  </template>
  <!-- Frame: a title strip with the name and a menu button. -->
  <header v-else class="tk-group-header" data-tk-part="group.header" :style="{ height: `${GROUP_INSETS.frame.top}px` }" @pointerdown="press" @contextmenu.prevent="open($event.clientX, $event.clientY)">
    <input
      v-if="draft !== null"
      ref="field"
      v-model="draft"
      class="tk-group-rename"
      type="text"
      maxlength="60"
      aria-label="Group name"
      @keydown.enter.prevent="finish(true)"
      @keydown.escape.prevent.stop="finish(false)"
      @blur="finish(true)"
    />
    <span v-else class="tk-group-name" data-tk-part="group.name" :title="hint()" @dblclick="rename">{{ group.name }}</span>
    <button ref="button" type="button" class="tk-icon-button more" aria-label="Group options" title="Group options" aria-haspopup="menu" :aria-expanded="!!menu" data-testid="group-menu" @click="toggle">
      <AppIcon :icon="{ path: UI_ICONS.more }" :size="16" />
    </button>
    <ContextMenu v-if="menu" v-bind="menu" :title="group.name" :anchor="button" @close="menu = null" />
  </header>
</template>
