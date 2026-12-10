<script setup lang="ts">
// Settings, Memory: which agents get shared memory and past-chat search, and the saved
// memories themselves, to read, correct and delete (stores/memory.ts).
import { computed, nextTick, ref, watch } from 'vue'
import { ask } from '@tauri-apps/plugin-dialog'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { AGENT_IDS, AGENT_LABELS, isAgentId } from '@shared/agents'
import { MEMORY_LIMITS } from '@shared/memory'
import { matchesQuery } from '../../app/paletteSearch'
import { prefs, type Preference } from '../../app/preferences'
import type { AgentId } from '../../agent/types'
import { useMemory, type MemoryEntry, type MemoryGroup } from '../../stores/memory'
import { useWorkspace } from '../../stores/workspace'
import { UI_ICONS } from '../../builtins/icons'
import AppIcon from '../AppIcon.vue'
import SettingRow from './SettingRow.vue'

/** Whether this section is the one on screen: the files are read again when it opens. */
const props = defineProps<{ shown: boolean }>()
const memory = useMemory()
const ws = useWorkspace()

const isOn = (pref: Preference<AgentId[]>, id: AgentId) => !pref.get().includes(id)
function setOn(pref: Preference<AgentId[]>, id: AgentId, on: boolean) {
  const others = pref.get().filter((a) => a !== id)
  pref.set(on ? others : [...others, id])
}
const SWITCHES = [
  { pref: prefs.memoryOffFor, label: 'Shared memory', testid: 'memory-on' },
  { pref: prefs.chatSearchOffFor, label: 'Past chats', testid: 'chat-search-on' },
]
const input = (e: Event) => e.target as HTMLInputElement

watch(
  () => [props.shown, memory.configDir] as const,
  ([shown]) => {
    if (shown) void memory.open()
  },
  { immediate: true },
)

const filter = ref('')
const agentName = (agent: string) => (isAgentId(agent) ? AGENT_LABELS[agent] : agent || 'Unknown agent')
const dateOf = (e: MemoryEntry) => {
  const date = new Date(e.updated || e.created)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString()
}
const shownGroups = computed(() => {
  const q = filter.value.trim()
  if (!q) return memory.groups
  return memory.groups
    .map((g) => ({ ...g, entries: g.entries.filter((e) => matchesQuery(`${e.title} ${e.description} ${agentName(e.agent)} ${g.label}`, q)) }))
    .filter((g) => g.entries.length)
})

/** The memory unfolded (its file's path), and the edit in progress, if any. */
const opened = ref<string | null>(null)
const editing = ref<{ entry: MemoryEntry; title: string; description: string; body: string } | null>(null)
const error = ref('')
const failed = (what: string) => (e: unknown) => (error.value = `Couldn't ${what}: ${e instanceof Error ? e.message : String(e)}`)

function toggle(entry: MemoryEntry) {
  error.value = ''
  opened.value = opened.value === entry.path ? null : entry.path
}
function edit(entry: MemoryEntry) {
  error.value = ''
  opened.value = entry.path
  editing.value = { entry, title: entry.title, description: entry.description, body: entry.body }
}
async function save() {
  const draft = editing.value
  if (!draft) return
  error.value = ''
  try {
    await memory.save(draft.entry, draft)
    editing.value = null
  } catch (e) {
    failed('save it')(e)
  }
}
async function remove(entry: MemoryEntry) {
  error.value = ''
  const sure = await ask(`Delete the memory “${entry.title}”?\n\nNo agent will see it again. This can’t be undone.`, { title: 'Delete memory', kind: 'warning' })
  if (!sure) return
  if (editing.value?.entry.path === entry.path) editing.value = null
  await memory.remove(entry).catch(failed('delete it'))
}
async function move(group: MemoryGroup) {
  error.value = ''
  if (!group.dir || !memory.project) return
  const count = group.entries.length === 1 ? '1 memory' : `${group.entries.length} memories`
  const sure = await ask(`Move ${count} from “${group.label}” to the open project, ${ws.name}?`, { title: 'Move memories' })
  if (!sure) return
  editing.value = null
  // The filter may have hidden some; the whole folder moves.
  await memory.moveToOpenProject(group.dir).catch(failed('move them'))
}

/** Show a group's folder in the file manager, or the nearest one that exists. */
async function openFolder(group: MemoryGroup) {
  error.value = ''
  // "Reveal" selects what it's given in the folder around it, so a file inside opens the folder itself.
  const inside = group.entries[0]?.path
  const candidates = [inside, group.dir, memory.memoryDir, memory.configDir].filter((p): p is string => !!p)
  let reason: unknown
  for (const path of candidates) {
    try {
      return await revealItemInDir(path)
    } catch (e) {
      reason = e
    }
  }
  failed('open the folder')(reason)
}

// "View" on a chat's memory line: unfold that memory and scroll to it.
const root = ref<HTMLElement>()
watch(
  () => [memory.focus, memory.loaded] as const,
  async ([wanted]) => {
    if (!wanted || !memory.loaded) return
    // It may have been saved just now: read the files before looking.
    await memory.refresh()
    if (memory.focus !== wanted) return
    memory.focus = null
    const candidates = memory.groups.filter((g) => (wanted.scope === 'global') === (g.kind === 'global'))
    // The open project comes before the others, which may have a memory of the same name.
    const entry = candidates.flatMap((g) => g.entries).find((e) => e.id === wanted.id)
    filter.value = ''
    if (!entry) {
      error.value = 'That memory isn’t there any more.'
      return
    }
    error.value = ''
    opened.value = entry.path
    await nextTick()
    // After the panel has switched to this section and scrolled to its top.
    setTimeout(() => root.value?.querySelector('[data-focused]')?.scrollIntoView({ block: 'nearest' }))
  },
  { immediate: true },
)
</script>

<template>
  <div ref="root" class="memory">
    <div class="group auto">
      <SettingRow
        v-slot="{ bind }"
        label="Save memories automatically"
        description="Agents save notes on their own."
        tip="Off: only when you ask, and Tinkr asks before each new one."
        :changed="!prefs.memoryAutoSave.isDefault()"
        @reset="prefs.memoryAutoSave.reset()"
      >
        <input
          v-bind="bind"
          type="checkbox"
          class="tk-switch"
          data-testid="memory-auto-save"
          :checked="prefs.memoryAutoSave.get()"
          @change="prefs.memoryAutoSave.set(input($event).checked)"
        />
      </SettingRow>
    </div>

    <div class="group">
      <SettingRow
        v-for="id in AGENT_IDS"
        :key="id"
        :label="AGENT_LABELS[id]"
        :changed="SWITCHES.some((s) => !isOn(s.pref, id))"
        @reset="SWITCHES.forEach((s) => setOn(s.pref, id, true))"
      >
        <label v-for="s in SWITCHES" :key="s.testid" class="switch">
          <span>{{ s.label }}</span>
          <input
            type="checkbox"
            class="tk-switch"
            :aria-label="`${s.label} for ${AGENT_LABELS[id]}`"
            :data-testid="`${s.testid}-${id}`"
            :checked="isOn(s.pref, id)"
            @change="setOn(s.pref, id, input($event).checked)"
          />
        </label>
      </SettingRow>
    </div>

    <!-- A "setting" so that the search above hides it unless something here matches. -->
    <div class="setting rest">
      <p class="hint" title="Shared memory is notes the agents save for later chats; Past chats lets an agent search your earlier ones. Off stops Tinkr offering them to that agent, which can still read files on this computer with its ordinary tools. OpenCode’s free models may keep what they’re sent and train on it.">
        While on, notes and search results are sent to that agent’s provider.
      </p>

      <p v-if="!memory.configDir" class="hint">Files on disk are off, so there is no saved memory. See the Console.</p>
      <template v-else>
        <input v-model="filter" type="search" class="tk-input filter" placeholder="Filter memories" aria-label="Filter memories" data-testid="memory-filter" />
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <p v-if="!memory.loaded" class="hint">Reading memories…</p>
        <p v-else-if="filter.trim() && !shownGroups.length" class="hint">No memory matches “{{ filter }}”.</p>

        <section v-for="g in memory.loaded ? shownGroups : []" :key="g.key" class="scope" :data-scope="g.kind">
          <header>
            <div class="heading">
              <h3>{{ g.label }}</h3>
              <small v-if="g.projectPath && g.kind === 'other'" :title="g.projectPath">{{ g.projectPath }}</small>
            </div>
            <span v-if="g.missing" class="tk-chip">Folder not found</span>
            <button v-if="g.kind === 'other' && memory.project" type="button" class="tk-icon-button" title="Move to the open project" aria-label="Move to the open project" data-testid="memory-move" @click="move(g)"><AppIcon :icon="{ path: UI_ICONS.doHere }" :size="16" /></button>
            <button type="button" class="tk-icon-button" title="Open folder" aria-label="Open folder" @click="openFolder(g)"><AppIcon :icon="{ path: UI_ICONS.folder }" :size="16" /></button>
          </header>
          <p v-if="!g.entries.length" class="none">Nothing saved yet.</p>
          <article v-for="e in g.entries" :key="e.path" :data-memory="e.id" :data-focused="opened === e.path || undefined">
            <button type="button" class="head" :aria-expanded="opened === e.path" @click="toggle(e)">
              <span class="chevron" aria-hidden="true">{{ opened === e.path ? '▾' : '▸' }}</span>
              <span class="summary">
                <span class="title">{{ e.title }}</span>
                <small v-if="e.description">{{ e.description }}</small>
                <small class="meta">
                  <span>{{ agentName(e.agent) }}</span>
                  <span v-if="dateOf(e)">{{ dateOf(e) }}</span>
                  <span v-if="e.outside" class="tk-chip" title="Written in a chat that had read content from outside the project (web pages, plugins or other chats). Check it before relying on it.">Outside content</span>
                </small>
              </span>
            </button>
            <div v-if="opened === e.path" class="detail">
              <form v-if="editing?.entry.path === e.path" @submit.prevent="save">
                <label>Title<input v-model="editing.title" type="text" class="tk-input" required :maxlength="MEMORY_LIMITS.title" /></label>
                <label>Description<input v-model="editing.description" type="text" class="tk-input" :maxlength="MEMORY_LIMITS.description" /></label>
                <label>
                  Text
                  <textarea v-model="editing.body" class="tk-input" rows="8" :maxlength="MEMORY_LIMITS.body" />
                  <small>{{ editing.body.length }} of {{ MEMORY_LIMITS.body }} characters</small>
                </label>
                <div class="tk-confirm">
                  <button type="button" class="tk-button" @click="editing = null; error = ''">Cancel</button>
                  <button type="submit" class="tk-button primary" data-testid="memory-save">Save</button>
                </div>
              </form>
              <template v-else>
                <pre>{{ e.body }}</pre>
                <div class="tk-actions">
                  <button type="button" class="tk-icon-button" title="Edit" aria-label="Edit" data-testid="memory-edit" @click="edit(e)"><AppIcon :icon="{ path: UI_ICONS.rename }" /></button>
                  <button type="button" class="tk-icon-button" title="Delete" aria-label="Delete" data-testid="memory-delete" @click="remove(e)"><AppIcon :icon="{ path: UI_ICONS.trash }" /></button>
                </div>
              </template>
            </div>
          </article>
        </section>
      </template>
    </div>
  </div>
</template>

<style scoped>
.group { border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; overflow-wrap: anywhere; }
.auto { margin-bottom: 12px; }
.switch { display: inline-flex; align-items: center; gap: 6px; font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.rest { min-width: 0; overflow-wrap: anywhere; }
.hint { margin: 8px 0; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.filter { width: 100%; min-width: 0; margin-top: 4px; }
.error { margin: 8px 0; padding: 6px 10px; border-radius: var(--tk-radius-sm); background: var(--tk-danger-bg); color: var(--tk-danger); }
.scope { margin-top: 12px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; }
header { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 6px; padding: 8px 10px; }
.heading { flex: 1 1 140px; min-width: 0; }
h3 { margin: 0; font-size: calc(13px * var(--tk-text-scale)); }
small { display: block; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.none { margin: 0; padding: 8px 10px; border-top: 1px solid var(--tk-border); color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
article { border-top: 1px solid var(--tk-border); }
.head { display: flex; gap: 6px; width: 100%; padding: var(--tk-row-padding) 10px; border: 0; background: none; color: inherit; text-align: left; cursor: pointer; }
.head:hover { background: var(--tk-surface-2); }
.chevron { flex: none; width: 10px; color: var(--tk-text-muted); }
.summary { flex: 1; min-width: 0; }
.title { display: block; }
.meta { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px; }
.detail { padding: 4px 10px 10px 26px; }
pre { max-height: 320px; overflow: auto; margin: 0 0 8px; padding: 8px; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); white-space: pre-wrap; overflow-wrap: anywhere; }
form { display: flex; flex-direction: column; gap: 8px; }
form label { display: flex; flex-direction: column; gap: 3px; min-width: 0; font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); }
form .tk-input { width: 100%; min-width: 0; }
/* A tall box can't be a pill: the corners would cut into the text. */
textarea.tk-input { resize: vertical; padding: 8px 10px; border-radius: var(--tk-radius-sm); font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); }</style>
