<script setup lang="ts">
// The title bar's ▷: the open project's run commands (`app/runCommands.ts`).
import { computed, ref, watch } from 'vue'
import { commandLines, projectCommands, runEntry } from '../app/runCommands'
import { UI_ICONS } from '../builtins/icons'
import { usePlugins } from '../stores/plugins'
import { useWorkspace } from '../stores/workspace'
import AppIcon from './AppIcon.vue'
import ContextMenu, { type MenuItem } from './ContextMenu.vue'
import RunCommandsDialog from './RunCommandsDialog.vue'

const ws = useWorkspace()
const button = ref<HTMLButtonElement>()
const at = ref<{ x: number; y: number } | null>(null)
/** The folder being edited, so the dialog can't save into another one. */
const editing = ref<string | null>(null)
watch(
  () => ws.root,
  () => {
    at.value = null
    editing.value = null
  },
)

const short = (text: string) => (text.length > 40 ? `${text.slice(0, 39)}…` : text)

function item(root: string, name: string, command: string): MenuItem {
  const run = () =>
    void runEntry(root, { name, command }).catch((e: unknown) => usePlugins().addLog('tinkr', 'error', `couldn't run "${name}": ${String(e)}`))
  const lines = commandLines(command)
  return { label: name, hint: lines.length > 1 ? `${lines.length} commands` : short(command), title: command, run }
}

const items = computed<MenuItem[]>(() => {
  const root = ws.root
  if (!root) return []
  const { setup, commands } = projectCommands(root)
  const list = commands.map((c) => item(root, c.name, c.command))
  if (setup) list.push({ ...item(root, 'Setup', setup), separator: list.length > 0 })
  list.push({ label: 'Edit commands…', separator: list.length > 0, action: 'edit-run-commands', run: () => void (editing.value = root) })
  return list
})

function toggle() {
  if (at.value) return void (at.value = null)
  const r = button.value!.getBoundingClientRect()
  at.value = { x: r.left, y: r.bottom + 4 }
}
</script>

<template>
  <template v-if="ws.root">
    <button ref="button" type="button" class="tk-icon-button" title="Run a command" aria-label="Run a command" aria-haspopup="menu" :aria-expanded="!!at" data-testid="run-menu" @click="toggle">
      <AppIcon :icon="{ path: UI_ICONS.play }" :size="16" />
    </button>
    <ContextMenu v-if="at" v-bind="at" title="Run" :items="items" :anchor="button" @close="at = null" />
    <RunCommandsDialog v-if="editing" :folder="editing" @close="editing = null" />
  </template>
</template>
