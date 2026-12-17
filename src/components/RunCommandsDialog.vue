<script setup lang="ts">
// "Edit commands…": the open project's run commands, saved only on Save.
import { nextTick, onMounted, ref } from 'vue'
import { projectCommands, saveProjectCommands } from '../app/runCommands'
import { defaultFileCommands, saveFileCommands, userFileCommands } from '../app/runFile'
import { UI_ICONS } from '../builtins/icons'
import { parseOverride } from '../debug/launchConfig'
import { launchOverrides, saveLaunchOverrides } from '../stores/debug'
import { useDebugAdapters } from '../stores/debugAdapters'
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

// How each kind of file is run by the editor's Run button: Tinkr's table with the user's changes on top. An empty command hides the button.
let nextEnding = 0
const endings = ref(
  Object.entries({ ...defaultFileCommands(), ...userFileCommands() })
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([ending, command]) => ({ id: nextEnding++, ending, command })),
)
const addEnding = () => endings.value.push({ id: nextEnding++, ending: '', command: '' })

// What each language's debugger is started with, on top of Tinkr's own choice: arguments, environment variables, another working folder.
const adapters = useDebugAdapters()
const savedLaunch = launchOverrides()
const launch = ref(adapters.adapters.map((a) => ({ id: a.id, name: a.name, text: savedLaunch[a.id] ? JSON.stringify(savedLaunch[a.id], null, 2) : '' })))
const launchError = ref('')

function save() {
  // An adapter that isn't loaded right now (its plugin is off) keeps what was saved for it.
  const overrides = { ...savedLaunch }
  for (const entry of launch.value) {
    const parsed = parseOverride(entry.text)
    if (parsed instanceof Error) {
      launchError.value = `${entry.name}: ${parsed.message}`
      return
    }
    if (Object.keys(parsed).length) overrides[entry.id] = parsed
    else delete overrides[entry.id]
  }
  saveLaunchOverrides(overrides)
  saveProjectCommands(props.folder, { setup: setup.value, commands: rows.value.map(({ name, command }) => ({ name, command })) })
  saveFileCommands(Object.fromEntries(endings.value.map((e) => [e.ending, e.command])))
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
        <details class="files" data-testid="run-file-commands">
          <summary title="What the Run button in the editor runs, by the file's ending">Running a file</summary>
          <p class="note">{file} is the file, {dir} its folder and {name} its name without the ending; Tinkr quotes them for your shell. A file with an empty command has no Run button.</p>
          <div class="list tk-thin-scrollbar ends">
            <div v-for="(e, i) in endings" :key="e.id" class="end">
              <input v-model="e.ending" class="tk-input field ending" placeholder="py" aria-label="File ending" spellcheck="false" autocapitalize="off" />
              <input v-model="e.command" class="tk-input field command" placeholder="python {file}" aria-label="Command" spellcheck="false" autocapitalize="off" />
              <button type="button" class="tk-icon-button" title="Remove" aria-label="Remove" @click="endings.splice(i, 1)">
                <AppIcon :icon="{ path: UI_ICONS.close }" :size="16" />
              </button>
            </div>
          </div>
          <button type="button" class="add" @click="addEnding"><AppIcon :icon="{ path: UI_ICONS.plus }" :size="14" />Add a file ending</button>
        </details>
        <details v-if="launch.length" class="files" data-testid="debug-launch-settings">
          <summary title="Added to what Tinkr starts each debugger with">Debugging a file</summary>
          <p class="note">Fields added to the launch request of each language, as a JSON object: <code>{ "args": ["--verbose"], "env": { "DEBUG": "1" }, "cwd": "src" }</code>. An <code>env</code> joins the debugger's own; <code>null</code> takes one of its fields away. They are kept here, not in the project.</p>
          <label v-for="entry in launch" :key="entry.id" class="launch">
            <span class="label">{{ entry.name }}</span>
            <textarea v-model="entry.text" class="tk-input field command" rows="2" placeholder="{ }" spellcheck="false" autocapitalize="off" @input="launchError = ''" />
          </label>
          <p v-if="launchError" class="problem" role="alert">{{ launchError }}</p>
        </details>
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
.files { margin-top: 8px; }
.files summary { cursor: pointer; color: var(--tk-text-muted); padding: 2px 0; }
.note { margin: 6px 0; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); line-height: 1.4; }
.ends { max-height: 180px; }
.launch { display: flex; flex-direction: column; gap: 3px; margin-bottom: 6px; }
.launch .label { padding-left: 0; }
.problem { margin: 4px 0 0; color: var(--tk-danger); }
.end { display: grid; grid-template-columns: 70px minmax(0, 1fr) 28px; column-gap: 8px; align-items: center; }
.foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
.foot .tk-button { min-height: 0; height: 28px; min-width: 72px; }
</style>
