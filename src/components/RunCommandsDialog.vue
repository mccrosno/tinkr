<script setup lang="ts">
// "Edit commands…": the open project's run commands, saved only on Save.
import { nextTick, onMounted, ref } from 'vue'
import { projectCommands, saveProjectCommands } from '../app/runCommands'
import { UI_ICONS } from '../builtins/icons'
import { baseName } from '../workspace/fs'
import AppIcon from './AppIcon.vue'

/** Six dots: the handle a row is dragged by. */
const GRIP = 'M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01'

const props = defineProps<{ folder: string }>()
const emit = defineEmits<{ close: [] }>()

const saved = projectCommands(props.folder)
const setup = ref(saved.setup)
let nextId = 0
const rows = ref(saved.commands.map((c) => ({ id: nextId++, ...c })))
const box = ref<HTMLFormElement>()
const add = () => rows.value.push({ id: nextId++, name: '', command: '' })
if (!rows.value.length) add()

async function addAndFocus() {
  add()
  await nextTick()
  const names = box.value?.querySelectorAll<HTMLInputElement>('input.name')
  names?.[names.length - 1]?.focus()
}

function move(i: number, to: number) {
  if (to < 0 || to >= rows.value.length || to === i) return
  const [row] = rows.value.splice(i, 1)
  rows.value.splice(to, 0, row!)
}

/** Alt+Up and Alt+Down move the row being typed in, as dragging its handle does. */
async function nudge(i: number, by: number, e: KeyboardEvent) {
  const field = e.target as HTMLElement
  move(i, i + by)
  await nextTick()
  field.focus()
}

const dragged = ref<number | null>(null)
function dragStart(i: number, e: DragEvent) {
  dragged.value = i
  const row = (e.target as HTMLElement).closest('.grid')
  if (row) e.dataTransfer?.setDragImage(row, 0, 0)
}
function dragOver(i: number) {
  if (dragged.value === null) return
  move(dragged.value, i)
  dragged.value = i
}

function save() {
  saveProjectCommands(props.folder, { setup: setup.value, commands: rows.value.map(({ name, command }) => ({ name, command })) })
  emit('close')
}

onMounted(() => box.value?.querySelector('input')?.focus())
</script>

<template>
  <Teleport to="body">
    <div class="veil" data-tk-floating @keydown.escape.stop="emit('close')">
      <form ref="box" class="box" data-tk-part="dialog" role="dialog" aria-modal="true" aria-label="Run commands" @submit.prevent="save">
        <b>Run commands for {{ baseName(folder) }}</b>
        <div class="grid cols" aria-hidden="true"><span /><span>Name</span><span title="Each line runs in a terminal tab of its own">Command</span></div>
        <div class="list tk-thin-scrollbar">
          <div
            v-for="(row, i) in rows"
            :key="row.id"
            class="grid row"
            @dragover.prevent="dragOver(i)"
            @drop.prevent
            @keydown.alt.up.prevent="nudge(i, -1, $event)"
            @keydown.alt.down.prevent="nudge(i, 1, $event)"
          >
            <span class="grip" draggable="true" title="Drag to reorder (Alt+Up, Alt+Down)" @dragstart="dragStart(i, $event)" @dragend="dragged = null">
              <AppIcon :icon="{ path: GRIP }" :size="14" />
            </span>
            <input v-model="row.name" class="tk-input field name" placeholder="Name" aria-label="Name" spellcheck="false" />
            <textarea v-model="row.command" class="tk-input field command" rows="1" placeholder="Command" aria-label="Command, one a line" spellcheck="false" autocapitalize="off" wrap="off" />
            <button type="button" class="tk-icon-button remove" title="Remove" aria-label="Remove" @click="rows.splice(i, 1)">
              <AppIcon :icon="{ path: UI_ICONS.close }" :size="16" />
            </button>
          </div>
        </div>
        <button type="button" class="add" @click="addAndFocus">
          <AppIcon :icon="{ path: UI_ICONS.plus }" :size="14" />Add command
        </button>
        <hr />
        <label class="grid setup">
          <span />
          <span class="label" title="For a fresh copy of the project, such as a new git worktree.">Setup</span>
          <input v-model="setup" class="tk-input field command" placeholder="e.g. bun install" spellcheck="false" autocapitalize="off" />
        </label>
        <div class="foot">
          <button type="button" class="tk-button" @click="emit('close')">Cancel</button>
          <button type="submit" class="tk-button primary" data-testid="run-commands-save">Save</button>
        </div>
      </form>
    </div>
  </Teleport>
</template>

<style scoped>
.veil { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; background: var(--tk-alert-backdrop); }
.box { display: flex; flex-direction: column; gap: 4px; width: min(520px, calc(100vw - 32px)); max-height: calc(100vh - 32px); padding: 12px; background: var(--tk-alert-bg); color: var(--tk-alert-text); border: 1px solid var(--tk-alert-border); border-radius: var(--tk-alert-radius); box-shadow: var(--tk-shadow); font-size: calc(13px * var(--tk-text-scale)); }
.box > b { margin-bottom: 4px; }
.grid { display: grid; grid-template-columns: 14px minmax(0, 130px) minmax(0, 1fr) 28px; column-gap: 8px; align-items: start; }
.cols { color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); }
/* A scrolling box clips what is drawn outside it: leave room for the focus ring. */
.list { display: flex; flex-direction: column; gap: 6px; min-height: 0; overflow-y: auto; padding: 3px; margin: -3px; }
.field { box-sizing: border-box; width: 100%; padding: 0 10px; height: 30px; border-radius: var(--tk-radius-sm); }
textarea.field { field-sizing: content; height: auto; max-height: 130px; padding-block: 5px; line-height: calc(18px * var(--tk-text-scale)); resize: none; }
.command { font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); }
.grip { display: flex; align-items: center; height: 30px; color: var(--tk-text-muted); cursor: grab; }
.remove { margin-top: 1px; }
.grip, .remove { opacity: 0; }
.row:hover > :is(.grip, .remove), .row:focus-within > .remove { opacity: 1; }
.add { display: flex; align-items: center; align-self: flex-start; gap: 6px; height: 28px; margin-left: 22px; padding: 0 6px; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); }
.add:hover { background: var(--tk-surface-2); color: var(--tk-text); }
hr { width: calc(100% + 24px); margin: 4px -12px 8px; border: 0; border-top: 1px solid var(--tk-border); }
.setup { align-items: center; }
.label { padding-left: 11px; color: var(--tk-text-muted); }
.foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
.foot .tk-button { min-height: 0; height: 28px; min-width: 72px; }
</style>
