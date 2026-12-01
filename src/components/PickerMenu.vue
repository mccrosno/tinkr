<script setup lang="ts">
// One of the choices in the message box (mode, model, effort): a button showing the
// current one, and a list that opens above it. Not a <select>: the system draws a
// select's list and decides which way it opens, which could put it past the bottom of
// the window.
import { computed, ref } from 'vue'
import PopupBox from './PopupBox.vue'

export interface PickerOption {
  value: string
  label: string
  description?: string
  disabled?: boolean
}

const props = defineProps<{
  /** What is being picked ("Mode"). */
  label: string
  value: string
  options: PickerOption[]
  /** The button's tooltip. */
  title?: string
  /** Never cut its label short, however narrow the message box is. */
  fixed?: boolean
}>()
const emit = defineEmits<{ pick: [value: string] }>()

const button = ref<HTMLButtonElement>()
const at = ref<{ x: number; y: number } | null>(null)
const current = computed(() => props.options.find((o) => o.value === props.value)?.label ?? props.value)

function open() {
  const r = button.value!.getBoundingClientRect()
  at.value = { x: r.left, y: r.top - 4 }
}
const close = () => (at.value = null)
const toggle = () => (at.value ? close() : open())

function pick(value: string) {
  close()
  button.value?.focus()
  if (value !== props.value) emit('pick', value)
}
</script>

<template>
  <button
    ref="button"
    type="button"
    class="picker"
    :class="{ fixed }"
    :data-picker="label"
    data-tk-part="chat.picker"
    :data-tk-picker="label"
    :aria-label="`${label}: ${current}`"
    :title="title"
    aria-haspopup="menu"
    :aria-expanded="!!at"
    @click="toggle"
    @keydown.up.prevent="open"
    @keydown.down.prevent="open"
  >
    <span class="current">{{ current }}</span>
    <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
  </button>
  <PopupBox v-if="at" v-bind="at" above class="picker-popup" :label="label" :anchor="button" @close="close">
    <button
      v-for="o in options"
      :key="o.value"
      type="button"
      class="tk-menu-item choice"
      role="menuitemradio"
      :aria-checked="o.value === value"
      :data-autofocus="o.value === value"
      :data-value="o.value"
      :title="o.description"
      :disabled="o.disabled"
      @click="pick(o.value)"
    >
      <span class="check" aria-hidden="true">{{ o.value === value ? '✓' : '' }}</span>
      <span class="name">{{ o.label }}</span>
    </button>
  </PopupBox>
</template>

<style scoped>
.picker { display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: min(220px, 100%); height: 28px; padding: 0 6px; background: transparent; border: 0; border-radius: var(--tk-radius-sm); color: var(--tk-text-muted); font-size: 12.5px; }
/* In a narrow card the pickers wrap (ChatView.vue). Only a model name too long for a
   line of its own is cut short; the mode and effort stay readable. */
.picker.fixed { flex: none; }
.picker:hover, .picker[aria-expanded='true'] { background: var(--tk-surface-2); color: var(--tk-text); }
.current { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chevron { flex: none; width: 11px; height: 11px; fill: none; stroke: currentColor; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
.choice { justify-content: flex-start; gap: 8px; }
.choice:disabled { opacity: 0.5; }
.check { flex: none; width: 12px; color: var(--tk-accent); }
</style>
