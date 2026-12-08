<script setup lang="ts">
// The buttons registered for one slot (titlebar, statusbar, chat-toolbar), in order, as
// icon buttons. Their `isActive` / `isEnabled` / `isVisible` are read on every redraw,
// so buttons follow Tinkr's state (they read reactive stores).
import type { ActionSlot } from '../plugins/api'
import { checkAction as check, runAction as run } from '../plugins/actions'
import { usePlugins } from '../stores/plugins'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ slotName: ActionSlot }>()
const plugins = usePlugins()
</script>

<template>
  <template v-for="a in plugins.actionsIn(props.slotName)" :key="a.key">
    <button
      v-if="check(a, 'isVisible', true)"
      type="button"
      class="tk-icon-button action"
      :title="a.def.tooltip ?? a.def.title"
      :aria-label="a.def.title"
      :aria-pressed="a.def.isActive ? check(a, 'isActive', false) : undefined"
      :disabled="!check(a, 'isEnabled', true)"
      :data-action="a.key"
      @click="run(a)"
    >
      <AppIcon :icon="a.icon" :title="a.def.title" />
    </button>
  </template>
</template>
