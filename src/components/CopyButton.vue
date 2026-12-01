<script setup lang="ts">
// A small button that copies a text, showing a check mark for a moment when it worked.
import { onBeforeUnmount, ref } from 'vue'
import { UI_ICONS } from '../builtins/icons'
import { COPIED_MS, copyText } from '../chat/copy'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ text: string; label: string }>()
const copied = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

async function copy() {
  if (!(await copyText(props.text))) return
  copied.value = true
  clearTimeout(timer)
  timer = setTimeout(() => (copied.value = false), COPIED_MS)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <button type="button" class="copy" :aria-label="copied ? 'Copied' : label" :title="copied ? 'Copied' : label" @click="copy">
    <AppIcon :icon="{ path: copied ? UI_ICONS.check : UI_ICONS.copy }" :size="14" />
  </button>
</template>

<style scoped>
.copy { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); cursor: pointer; }
.copy:hover { background: var(--tk-surface-2); color: var(--tk-text); }
</style>
