<script setup lang="ts">
// One plugin's element in a slot. The plugin fills it; Vue leaves its inside alone.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { SlotEntry } from '../stores/uiSlots'

const props = defineProps<{ entry: SlotEntry }>()
const el = ref<HTMLElement>()
let cleanup: (() => void) | undefined

onMounted(() => (cleanup = props.entry.mount(el.value!)))
onBeforeUnmount(() => cleanup?.())
</script>

<template>
  <div ref="el" :data-tk-slot="entry.plugin" />
</template>
