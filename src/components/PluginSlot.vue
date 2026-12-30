<script setup lang="ts">
// A place plugins can add content to (`api.ui.mount`). Nothing is drawn while there's none.
import { computed } from 'vue'
import type { SlotContext, SlotName } from '../plugins/api'
import { isHidden } from '../plugins/hidden'
import { useUiSlots } from '../stores/uiSlots'
import PluginSlotItem from './PluginSlotItem.vue'

const props = defineProps<{
  name: SlotName
  /** For "chat.belowMessage": which message this one is under. */
  message?: NonNullable<SlotContext['message']>
}>()
const slots = useUiSlots()
const entries = computed(() => slots.entries.filter((e) => e.slot === props.name && !isHidden(e.plugin)))
</script>

<template>
  <div v-if="entries.length" class="plugin-slot" :data-place="name">
    <PluginSlotItem v-for="e in entries" :key="e.id" :entry="e" :message="message" />
  </div>
</template>

<style scoped>
/* As wide as the message box. */
.plugin-slot { display: flex; flex-direction: column; gap: 6px; width: 100%; min-width: 0; max-width: 744px; margin: 0 auto; padding: 0 12px 6px; }
.plugin-slot[data-place='chat.belowComposer'] { flex: none; padding-bottom: 8px; }
.plugin-slot[data-place='chat.belowMessage'] { max-width: 100%; margin: 4px 0 0; padding: 0; }
/* Under the Chats list: takes at most part of the panel, so the list stays usable. */
.plugin-slot[data-place='chat.list.bottom'] { flex: none; max-width: none; max-height: 40%; overflow: auto; padding: 0 8px 8px; }
/* One line in the title bar, which gives up its room in a narrow window. */
.plugin-slot[data-place='titlebar.end'] { flex: 0 1 auto; flex-direction: row; align-items: center; width: auto; max-width: min(240px, 20vw); height: 28px; margin: 0; padding: 0; overflow: hidden; white-space: nowrap; }
.plugin-slot[data-place='titlebar.end'] > div { display: flex; align-items: center; min-width: 0; max-height: 100%; overflow: hidden; }
</style>
