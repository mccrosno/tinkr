<script setup lang="ts">
// One plugin's element in a slot. The plugin fills it; Vue leaves its inside alone.
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { SlotContext } from '../plugins/api'
import type { SlotEntry } from '../stores/uiSlots'

const props = defineProps<{ entry: SlotEntry; message?: NonNullable<SlotContext['message']> }>()
const el = ref<HTMLElement>()
let cleanup: (() => void) | undefined

// A copy of the message's facts, so the plugin holds nothing of Tinkr's.
onMounted(() => (cleanup = props.entry.mount(el.value!, props.message ? { message: { key: props.message.key, role: props.message.role } } : {})))
onBeforeUnmount(() => cleanup?.())
</script>

<template>
  <div ref="el" data-tk-part="slot" :data-tk-slot="entry.plugin" :data-tk-place="entry.slot" />
</template>
