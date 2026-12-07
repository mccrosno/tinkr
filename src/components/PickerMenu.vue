<script setup lang="ts">
// One of the choices in the message box (mode, model, effort): a button showing the
// current one, and a list that opens above it. A choice can hold others (a model family
// and its versions): picking it shows those in the same list. Not a <select>: the system draws a
// select's list and decides which way it opens, which could put it past the bottom of
// the window.
import { computed, nextTick, ref } from 'vue'
import PopupBox from './PopupBox.vue'

export interface PickerOption {
  value: string
  label: string
  description?: string
  disabled?: boolean
  /** A risky choice: marked and colored, with the description as its warning. */
  warning?: boolean
  /** A second step: these are what can be picked, and this one only shows them. */
  children?: PickerOption[]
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
  /** Open the list under the button, for a picker away from the bottom of the window. */
  below?: boolean
}>()
const emit = defineEmits<{ pick: [value: string] }>()

const button = ref<HTMLButtonElement>()
const at = ref<{ x: number; y: number } | null>(null)
const current = computed(() => props.options.flatMap((o) => o.children ?? [o]).find((o) => o.value === props.value)?.label ?? props.value)

/** The button warns too while a risky choice is the one picked. */
const warned = computed(() => props.options.find((o) => o.value === props.value && o.warning))

/** The choice whose children are showing; null = the first step. */
const openedValue = ref<string | null>(null)
const opened = computed(() => props.options.find((o) => o.value === openedValue.value && o.children) ?? null)
const shown = computed(() => opened.value?.children ?? props.options)
const holdsCurrent = (o: PickerOption) => (o.children ? o.children.some((c) => c.value === props.value) : o.value === props.value)

const list = ref<HTMLElement>()
/** Change step, and move the keyboard to `focus`, or else to the first choice. */
async function step(value: string | null, focus = props.value) {
  openedValue.value = value
  await nextTick() // the button that was pressed is gone: wait for the new ones
  const buttons = [...(list.value?.querySelectorAll<HTMLButtonElement>('button[data-value]:not(:disabled)') ?? [])]
  ;(buttons.find((b) => b.dataset.value === focus) ?? buttons[0])?.focus()
}
const back = () => step(null, openedValue.value ?? undefined)

function open() {
  openedValue.value = null
  const r = button.value!.getBoundingClientRect()
  at.value = { x: r.left, y: props.below ? r.bottom + 4 : r.top - 4 }
}
const close = () => (at.value = null)
const toggle = () => (at.value ? close() : open())

function pick(option: PickerOption) {
  if (option.children) return step(option.value)
  close()
  button.value?.focus()
  if (option.value !== props.value) emit('pick', option.value)
}
</script>

<template>
  <button
    ref="button"
    type="button"
    class="picker"
    :class="{ fixed, warning: warned }"
    :data-picker="label"
    data-tk-part="chat.picker"
    :data-tk-picker="label"
    :aria-label="`${label}: ${current}`"
    :title="warned?.description ?? title"
    aria-haspopup="menu"
    :aria-expanded="!!at"
    @click="toggle"
    @keydown.up.prevent="open"
    @keydown.down.prevent="open"
  >
    <span v-if="warned" aria-hidden="true">⚠</span>
    <span class="current">{{ current }}</span>
    <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path :d="below ? 'M6 9l6 6 6-6' : 'M6 15l6-6 6 6'" /></svg>
  </button>
  <PopupBox v-if="at" v-bind="at" :above="!below" class="picker-popup" :label="label" :anchor="button" @close="close">
    <div ref="list" class="list" @keydown.left="opened && back()">
      <button v-if="opened" type="button" class="tk-menu-item choice back" role="menuitem" :aria-label="`Back from ${opened.label}`" @click="back">
        <span class="check" aria-hidden="true">‹</span>
        <span class="name">{{ opened.label }}</span>
      </button>
      <button
        v-for="o in shown"
        :key="o.value"
        type="button"
        class="tk-menu-item choice"
        :class="{ warning: o.warning }"
        :role="o.children ? 'menuitem' : 'menuitemradio'"
        :aria-checked="o.children ? undefined : o.value === value"
        :aria-haspopup="o.children ? 'menu' : undefined"
        :data-autofocus="holdsCurrent(o)"
        :data-value="o.value"
        :title="o.description"
        :disabled="o.disabled"
        @click="pick(o)"
        @keydown.right="o.children && step(o.value)"
      >
        <span class="check" aria-hidden="true">{{ holdsCurrent(o) ? '✓' : '' }}</span>
        <span class="name">{{ o.label }}</span>
        <span v-if="o.warning" class="more" aria-hidden="true">⚠</span>
        <span v-if="o.children" class="more" aria-hidden="true">›</span>
      </button>
    </div>
  </PopupBox>
</template>

<style scoped>
.picker { display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: min(220px, 100%); height: 28px; padding: 0 6px; background: transparent; border: 0; border-radius: var(--tk-radius-sm); color: var(--tk-text-muted); font-size: 12.5px; }
/* In a narrow card the pickers wrap (ChatView.vue). Only a model name too long for a
   line of its own is cut short; the mode and effort stay readable. */
.picker.fixed { flex: none; }
.picker:hover, .picker[aria-expanded='true'] { background: var(--tk-surface-2); color: var(--tk-text); }
.picker.warning, .picker.warning:hover, .picker.warning[aria-expanded='true'], .choice.warning, .choice.warning .more { color: var(--tk-danger); }
.current { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chevron { flex: none; width: 11px; height: 11px; fill: none; stroke: currentColor; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
.list { display: flex; flex-direction: column; }
.choice { justify-content: flex-start; gap: 8px; }
.back { color: var(--tk-text-muted); border-bottom: 1px solid var(--tk-border); }
.more { margin-left: auto; padding-left: 12px; color: var(--tk-text-muted); }
.choice:disabled { opacity: 0.5; }
.check { flex: none; width: 12px; color: var(--tk-accent); }
</style>
