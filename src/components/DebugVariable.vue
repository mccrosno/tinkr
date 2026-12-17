<script setup lang="ts">
// One variable (or watch result) in the Debug panel. A value with parts has a caret that loads them when it is opened; the open ones are remembered
// by path in `open`, so stepping on keeps them open. Double-clicking a value changes it, when the adapter allows.
import { nextTick, onMounted, ref } from 'vue'
import type { DebugSession } from '../debug/session'
import type { DapVariable } from '../debug/types'
import { UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'

const props = defineProps<{
  session: DebugSession
  variable: DapVariable
  /** Where it is in the tree ("Locals/self/items"): the key of what is open. */
  path: string
  depth: number
  /** The names that are open, shared by the whole tree. */
  open: Set<string>
  /** The reference this value is a part of, when `setVariable` can change it (a watch result cannot). */
  parent?: number
}>()
const emit = defineEmits<{ toggle: [path: string, open: boolean] }>()

const children = ref<DapVariable[] | null>(null)
const failed = ref('')
const loading = ref(false)
const isOpen = () => props.open.has(props.path)
const expandable = () => props.variable.variablesReference > 0

async function load() {
  if (children.value || loading.value || !expandable()) return
  loading.value = true
  try {
    children.value = await props.session.variables(props.variable.variablesReference)
  } catch (e) {
    failed.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading.value = false
  }
}
function toggle() {
  if (!expandable()) return
  const next = !isOpen()
  emit('toggle', props.path, next)
  if (next) void load()
}
onMounted(() => {
  if (isOpen()) void load()
})

// --- changing a value ------------------------------------------------------------------------------------------------
const editing = ref(false)
const draft = ref('')
const field = ref<HTMLInputElement | null>(null)
const canEdit = () => props.parent !== undefined && !!props.session.capabilities.supportsSetVariable && props.session.state === 'stopped'
const shown = ref<string | null>(null)
async function edit() {
  if (!canEdit()) return
  draft.value = props.variable.value
  editing.value = true
  await nextTick()
  field.value?.select()
}
async function commit() {
  if (!editing.value) return
  editing.value = false
  if (draft.value === props.variable.value) return
  try {
    const out = await props.session.setVariable(props.parent!, props.variable.name, draft.value)
    shown.value = out.value
  } catch (e) {
    failed.value = e instanceof Error ? e.message : String(e)
  }
}
</script>

<template>
  <div class="var" data-tk-part="debug.variable">
    <div class="row" :style="{ paddingLeft: `${depth * 14 + 4}px` }" :title="`${variable.name}${variable.type ? ` (${variable.type})` : ''}${variable.value ? ` = ${shown ?? variable.value}` : ''}`" @click="toggle">
      <span class="caret" :class="{ open: isOpen(), none: !expandable() }" aria-hidden="true"><AppIcon :icon="{ path: UI_ICONS.chevronRight }" :size="12" /></span>
      <span class="name">{{ variable.name }}</span>
      <input v-if="editing" ref="field" v-model="draft" class="edit" aria-label="New value" @click.stop @keydown.enter.prevent="commit" @keydown.esc.prevent="editing = false" @blur="commit" />
      <span v-else class="value" :class="{ editable: canEdit() }" @dblclick.stop="edit">{{ shown ?? variable.value }}</span>
      <span v-if="variable.type && !editing" class="type">{{ variable.type }}</span>
    </div>
    <p v-if="failed" class="problem" :style="{ paddingLeft: `${depth * 14 + 22}px` }">{{ failed }}</p>
    <template v-if="isOpen() && children">
      <DebugVariable v-for="child in children" :key="child.name" :session="session" :variable="child" :path="`${path}/${child.name}`" :depth="depth + 1" :open="open" :parent="variable.variablesReference" @toggle="(p, o) => emit('toggle', p, o)" />
    </template>
    <p v-else-if="isOpen() && loading" class="problem" :style="{ paddingLeft: `${depth * 14 + 22}px` }">Loading…</p>
  </div>
</template>

<style scoped>
.row { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 1px 6px 1px 4px; border-radius: var(--tk-radius-sm); cursor: default; font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); }
.row:hover { background: var(--tk-surface-2); }
.caret { flex: none; display: flex; width: 12px; color: var(--tk-text-muted); transition: rotate calc(0.12s * var(--tk-motion)); }
.caret.open { rotate: 90deg; }
.caret.none { visibility: hidden; }
.name { flex: none; color: var(--tk-accent); }
.name::after { content: ':'; color: var(--tk-text-muted); }
.value { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.value.editable { cursor: text; }
.type { flex: none; max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); }
.edit { flex: 1; min-width: 0; padding: 0 4px; border: 1px solid var(--tk-accent); border-radius: var(--tk-radius-sm); background: var(--tk-surface); color: inherit; font: inherit; }
.problem { margin: 0; color: var(--tk-danger); font-size: calc(11.5px * var(--tk-text-scale)); }
</style>
