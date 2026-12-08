<script setup lang="ts">
// The keyboard shortcuts in Settings, by area: search them by name or by pressing the keys,
// click one and press new keys. A binding that's already used is only moved after the user
// says so.
import { computed, nextTick, ref } from 'vue'
import { groupShortcuts } from '../../app/shortcutGroups'
import { usePlugins } from '../../stores/plugins'
import { bindingProblem, formatKeybinding, isModifierOnly, keybindingOf } from '../../app/keys'
import { useKeybindings, type Shortcut } from '../../stores/keybindings'
import { UI_ICONS } from '../../builtins/icons'
import AppIcon from '../AppIcon.vue'

const keys = useKeybindings()
const query = ref('')
const plugins = usePlugins()
/** Searching by keystroke: the box shows what was pressed, and lists what it runs. */
const byKey = ref(false)
const pressed = ref('')
const box = ref<HTMLInputElement>()
async function toggleByKey() {
  byKey.value = !byKey.value
  pressed.value = query.value = ''
  await nextTick()
  box.value?.focus()
}
function onSearchKey(e: KeyboardEvent) {
  if (!byKey.value || (e.key === 'Tab' && !e.ctrlKey && !e.altKey)) return
  e.preventDefault()
  e.stopPropagation()
  if (isModifierOnly(e)) return
  if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) return void toggleByKey()
  pressed.value = keybindingOf(e)
}
/** The shortcut waiting for a key press. */
const recording = ref<string | null>(null)
/** Why the last key press couldn't be used, under the row it was for. */
const problem = ref<{ id: string; text: string } | null>(null)
/** A key press that belongs to something else, waiting for "use it here". */
const taking = ref<{ id: string; binding: string; from: string } | null>(null)

const matches = computed(() => {
  const words = query.value.toLowerCase().split(/\s+/).filter(Boolean)
  if (byKey.value) return pressed.value ? keys.shortcuts.filter((s) => s.binding === pressed.value) : keys.shortcuts
  return keys.shortcuts.filter((s) => words.every((w) => `${s.title} ${s.id} ${keys.label(s.id)}`.toLowerCase().includes(w)))
})
const groups = computed(() =>
  groupShortcuts(matches.value, (name) => {
    const record = plugins.record(name)
    return record?.dir ? (record.manifest?.displayName ?? name) : undefined
  }),
)

/** Others on the same key (only possible by editing settings.json, or two plugins). */
function clashes(s: Shortcut) {
  return s.binding ? keys.usersOf(s.binding, s.id).map((o) => o.title) : []
}

function start(id: string) {
  recording.value = id
  problem.value = null
  taking.value = null
}

function stop() {
  recording.value = null
}

function onKeydown(e: KeyboardEvent, id: string) {
  if (recording.value !== id) return
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey
  // Tab still moves around the panel.
  if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) return stop()
  // Everything else is the new shortcut: keep it from the app and the browser.
  e.preventDefault()
  e.stopPropagation()
  if (isModifierOnly(e)) return
  if (plain && e.key === 'Escape') return stop()
  if (plain && (e.key === 'Backspace' || e.key === 'Delete')) {
    keys.assign(id, null)
    return stop()
  }
  const binding = keybindingOf(e)
  const why = bindingProblem(binding)
  if (why) return void (problem.value = { id, text: why })
  problem.value = null
  const others = keys.usersOf(binding, id)
  if (others.length) taking.value = { id, binding, from: others.map((o) => `“${o.title}”`).join(' and ') }
  else keys.assign(id, binding)
  stop()
}

function take() {
  if (taking.value) keys.assign(taking.value.id, taking.value.binding)
  taking.value = null
}
</script>

<template>
  <div class="shortcuts" data-testid="shortcuts">
    <div class="tools">
      <input
        ref="box"
        :type="byKey ? 'text' : 'search'"
        :value="byKey ? (pressed ? formatKeybinding(pressed) : '') : query"
        :readonly="byKey"
        :placeholder="byKey ? 'Press the keys to look up (Esc to stop)' : 'Search shortcuts'"
        aria-label="Search shortcuts"
        @input="query = ($event.target as HTMLInputElement).value"
        @keydown="onSearchKey"
      />
      <button type="button" class="tk-button by-key" :aria-pressed="byKey" title="Find what a key press does" @click="toggleByKey">By keys</button>
      <button type="button" class="tk-button" :disabled="!keys.changed" @click="keys.resetAll()">Reset all</button>
    </div>
    <p class="hint" title="Esc cancels, Backspace removes it. In the terminal, most Ctrl+letter keys go to the shell instead.">
      Click a shortcut, then press the new keys.
    </p>
    <section v-for="g in groups" :key="g.name" class="area" :aria-label="g.name">
    <h3>{{ g.name }}</h3>
    <ul>
      <li v-for="s in g.rows" :key="s.id" :data-shortcut="s.id">
        <div class="line">
          <span class="title" :title="`${s.title}\n${s.id}`">{{ s.short }}</span>
          <button
            v-if="s.custom"
            type="button"
            class="tk-icon-button"
            title="Reset to the default"
            :aria-label="`Reset the shortcut for ${s.title}`"
            @click="keys.reset(s.id)"
          ><AppIcon :icon="{ path: UI_ICONS.rewind }" :size="14" /></button>
          <button
            type="button"
            class="binding"
            :class="{ recording: recording === s.id, none: !s.binding, custom: s.custom }"
            :aria-label="`Shortcut for ${s.title}: ${keys.label(s.id) || 'none'}. Press to change.`"
            @click="start(s.id)"
            @keydown="onKeydown($event, s.id)"
            @keyup.prevent
            @blur="recording === s.id && stop()"
          >
            {{ recording === s.id ? 'Press keys…' : keys.label(s.id) || 'None' }}
          </button>
        </div>
        <p v-if="problem?.id === s.id && recording === s.id" class="note warn" role="alert">{{ problem.text }}</p>
        <p v-if="taking?.id === s.id" class="note" role="alert">
          <span>{{ formatKeybinding(taking.binding) }} is used by {{ taking.from }}.</span>
          <span class="tk-confirm">
            <button type="button" class="tk-button" @click="taking = null">Cancel</button>
            <button type="button" class="tk-button primary" title="Use it here" @click="take">Use</button>
          </span>
        </p>
        <p v-if="clashes(s).length" class="note warn">Also used by {{ clashes(s).join(', ') }}.</p>
      </li>
    </ul>
    </section>
    <p v-if="!groups.length" class="empty">{{ byKey && pressed ? `${formatKeybinding(pressed)} isn't used.` : 'No matching shortcut' }}</p>
  </div>
</template>

<style scoped>
.tools { display: flex; gap: 8px; padding: 9px 12px 0; }
/* The search box gives up room, not the button. */
.tools .tk-button { flex: none; }
.tools input { flex: 1; min-width: 0; height: 28px; padding: 0 8px; background: var(--tk-bg); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
.hint { margin: 6px 12px 8px; color: var(--tk-text-muted); font-size: 12px; }
ul { list-style: none; margin: 0; padding: 0; }
li { padding: 3px 12px; border-top: 1px solid var(--tk-border); }
/* In a narrow panel the keys go under the name instead of squeezing it. */
.line { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 4px 8px; min-height: 30px; }
.title { flex: 1 1 130px; min-width: 0; }
.binding { flex: none; min-width: min(110px, 100%); height: 26px; padding: 0 8px; background: var(--tk-bg); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); font-family: var(--tk-font-mono); font-size: 11.5px; }
.binding:hover { border-color: var(--tk-text-muted); }
.binding.none { color: var(--tk-text-muted); }
.binding.custom { border-color: var(--tk-accent); }
.binding.recording { border-color: var(--tk-accent); box-shadow: 0 0 0 1px var(--tk-accent); color: var(--tk-accent); }
.note { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; margin: 2px 0 6px; font-size: 12px; }
.warn { color: var(--tk-warn); }
/* A heading with nothing left under it (the Settings search hides rows) goes too. */
.area:not(:has(li:not([hidden]))) { display: none; }
h3 { margin: 0; padding: 12px 12px 4px; border-top: 1px solid var(--tk-border); font-size: 12px; font-weight: 600; }
.by-key[aria-pressed='true'] { border-color: var(--tk-accent); color: var(--tk-accent); }
.empty { margin: 0; border-top: 1px solid var(--tk-border); padding: 8px 12px; color: var(--tk-text-muted); }
</style>
