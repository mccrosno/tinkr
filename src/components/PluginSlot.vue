<script setup lang="ts">
// A place plugins can add content to (`api.ui.mount`). Nothing is drawn while there's none.
import { computed } from 'vue'
import type { SlotName } from '../plugins/api'
import { useUiSlots } from '../stores/uiSlots'
import PluginSlotItem from './PluginSlotItem.vue'

const props = defineProps<{ name: SlotName }>()
const slots = useUiSlots()
const entries = computed(() => slots.entries.filter((e) => e.slot === props.name))
</script>

<template>
  <div v-if="entries.length" class="plugin-slot">
    <PluginSlotItem v-for="e in entries" :key="e.id" :entry="e" />
  </div>
</template>

<style scoped>
/* As wide as the message box. */
.plugin-slot { display: flex; flex-direction: column; gap: 6px; width: 100%; max-width: 744px; margin: 0 auto; padding: 0 12px 6px; }
</style>
