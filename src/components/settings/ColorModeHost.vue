<script setup lang="ts">
// A plugin's tab in the color picker. ColorPicker.vue keys it by registration, so
// switching tabs or reloading the plugin builds it again.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { parseHex } from '../../app/color'
import type { ColorModeEntry } from '../../stores/colorExtras'

const props = defineProps<{ mode: ColorModeEntry; value: string }>()
const emit = defineEmits<{ set: [color: string, dragging: boolean] }>()
const el = ref<HTMLElement>()
const listeners = new Set<(color: string) => void>()
/** The color as the mode knows it, so its own changes aren't told back to it. */
let known = props.value
let cleanup: (() => void) | undefined

watch(
  () => props.value,
  (color) => {
    if (color === known) return
    known = color
    listeners.forEach((listener) => listener(color))
  },
)

onMounted(() => {
  cleanup = props.mode.mount(el.value!, {
    value: () => known,
    set(color, options) {
      const hex = typeof color === 'string' ? parseHex(color) : null
      if (!hex) throw new Error(`not a color like "#3366cc": ${String(color)}`)
      known = hex
      emit('set', hex, options?.dragging === true)
    },
    onDidChange(listener) {
      listeners.add(listener)
      return { dispose: () => void listeners.delete(listener) }
    },
  })
})
onBeforeUnmount(() => {
  listeners.clear()
  cleanup?.()
})
</script>

<template>
  <div ref="el" class="color-mode" :data-tk-slot="mode.plugin" />
</template>

<style scoped>
.color-mode { min-width: 0; max-height: 220px; overflow: auto; }
</style>
