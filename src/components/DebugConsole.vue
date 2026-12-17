<script setup lang="ts">
// The Debug console: what the program printed and the debugger said, with a line at the bottom to run an expression in the paused program's current frame
// (Up and Down bring back earlier ones). An answer that has parts can be opened, like a variable.
import { nextTick, ref, watch } from 'vue'
import { useDebug } from '../stores/debug'
import { UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'
import DebugVariable from './DebugVariable.vue'

const debug = useDebug()
const scroller = ref<HTMLElement | null>(null)
const text = ref('')
const history = ref<string[]>([])
let at = -1
const open = ref(new Set<string>())
const toggled = (path: string, on: boolean) => {
  const next = new Set(open.value)
  if (on) next.add(path)
  else next.delete(path)
  open.value = next
}

// Stays at the end while new lines arrive, unless the reader scrolled up to look at something.
let follow = true
function onScroll() {
  const el = scroller.value
  if (el) follow = el.scrollHeight - el.scrollTop - el.clientHeight < 40
}
watch(
  () => debug.lines.length,
  async () => {
    if (!follow) return
    await nextTick()
    const el = scroller.value
    if (el) el.scrollTop = el.scrollHeight
  },
)

function submit() {
  const line = text.value.trim()
  if (!line) return
  if (history.value[history.value.length - 1] !== line) history.value = [...history.value.slice(-99), line]
  at = -1
  text.value = ''
  follow = true
  void debug.evaluateInConsole(line)
}
function recall(e: KeyboardEvent, direction: -1 | 1) {
  if (!history.value.length) return
  e.preventDefault()
  const next = at === -1 ? (direction === -1 ? history.value.length - 1 : -1) : at + direction
  if (next < 0 || next >= history.value.length) {
    at = -1
    text.value = ''
    return
  }
  at = next
  text.value = history.value[next]!
}
</script>

<template>
  <section class="console" data-tk-part="debug.console" data-testid="debug-console">
    <div ref="scroller" class="lines" @scroll="onScroll">
      <p v-if="!debug.lines.length" class="empty">The program's output and the debugger's messages show here.</p>
      <template v-for="line in debug.lines" :key="line.id">
        <div v-if="line.reference && line.sessionOf" class="line result">
          <DebugVariable :session="line.sessionOf" :variable="{ name: 'result', value: line.text, variablesReference: line.reference }" :path="`console/${line.id}`" :depth="0" :open="open" @toggle="toggled" />
        </div>
        <div v-else class="line" :class="line.kind"><span v-if="line.kind === 'input'" class="prompt" aria-hidden="true">›</span><span v-if="line.session" class="tag">{{ line.session }}</span><span class="text">{{ line.text }}</span></div>
      </template>
    </div>
    <form class="input" @submit.prevent="submit">
      <span class="prompt" aria-hidden="true">›</span>
      <input v-model="text" type="text" :placeholder="debug.state === 'stopped' ? 'Run an expression in the paused program' : 'Run an expression (the program must be paused)'" aria-label="Expression to run" data-tk-part="debug.console.input" spellcheck="false" autocomplete="off" @keydown.up="recall($event, -1)" @keydown.down="recall($event, 1)" />
      <button type="button" class="tk-icon-button" title="Clear the console" aria-label="Clear the console" :disabled="!debug.lines.length" @click="debug.clearConsole()"><AppIcon :icon="{ path: UI_ICONS.trash }" :size="14" /></button>
    </form>
  </section>
</template>

<style scoped>
.console { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; font-size: calc(13px * var(--tk-text-scale)); }
.lines { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 10px; font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); }
.empty { margin: 6px 0; color: var(--tk-text-muted); font-family: var(--tk-font); }
.line { display: flex; gap: 6px; padding: 1px 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.line.error { color: var(--tk-danger); }
.line.info { color: var(--tk-text-muted); }
.line.input { color: var(--tk-accent); }
.line.result { color: inherit; }
.tag { flex: none; padding: 0 5px; border-radius: var(--tk-radius-sm); background: var(--tk-surface-2); color: var(--tk-text-muted); font-size: calc(11px * var(--tk-text-scale)); }
.prompt { flex: none; color: var(--tk-accent); font-family: var(--tk-font-mono); }
.input { flex: none; display: flex; align-items: center; gap: 6px; padding: 5px 10px; border-top: 1px solid var(--tk-border); }
.input input { flex: 1; min-width: 0; border: 0; background: none; color: inherit; font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); }
.input input:focus { outline: none; }
</style>
