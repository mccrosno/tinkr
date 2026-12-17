<script setup lang="ts">
// The Run and Debug panel: the controls, then what the program is doing (variables, watches, the call stack) and what it should stop at (breakpoints,
// exceptions). Everything here reads the debug store, so a plugin that starts or changes a run through `api.debug` shows up here too.
import { computed, ref, watch } from 'vue'
import { useDebug } from '../stores/debug'
import { useEditor } from '../stores/editor'
import { usePlugins } from '../stores/plugins'
import { baseName } from '../workspace/fs'
import type { BreakpointSpec } from '../debug/breakpoints'
import type { DapVariable } from '../debug/types'
import { UI_ICONS, PANEL_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'
import DebugVariable from './DebugVariable.vue'

const debug = useDebug()
const editor = useEditor()
const plugins = usePlugins()

const session = computed(() => debug.session)
/** The session's data, which is not reactive: anything reading it also reads these. */
const version = computed(() => (debug.revision, session.value?.dataVersion ?? 0))
const stopped = computed(() => debug.state === 'stopped')
const live = computed(() => debug.state !== 'idle')

const STATUS: Record<string, string> = { idle: 'Not running', starting: 'Starting…', running: 'Running', stopped: 'Paused' }
const status = computed(() => {
  const s = session.value
  if (debug.state === 'stopped' && s?.stopReason) return `Paused: ${s.stopReason.description || s.stopReason.reason}`
  return STATUS[debug.state]
})

const run = (id: string) => void plugins.executeCommand(id).catch(() => {})

// --- sections folded shut ----------------------------------------------------------------------------------------------
const shut = ref(new Set<string>())
function fold(id: string) {
  const next = new Set(shut.value)
  if (!next.delete(id)) next.add(id)
  shut.value = next
}

// --- variables ---------------------------------------------------------------------------------------------------------
const openPaths = ref(new Set<string>())
function toggled(path: string, open: boolean) {
  const next = new Set(openPaths.value)
  if (open) next.add(path)
  else next.delete(path)
  openPaths.value = next
}
const scopes = computed(() => (version.value, debug.revision, session.value?.scopes ?? []))
const scopeVariable = (s: { name: string; variablesReference: number }): DapVariable => ({ name: s.name, value: '', variablesReference: s.variablesReference })
// The first scope (the locals) opens by itself the first time there is one.
watch(
  scopes,
  (list) => {
    const first = list.find((s) => !s.expensive)
    if (first && ![...openPaths.value].some((p) => !p.includes('/') && list.some((s) => s.name === p))) toggled(first.name, true)
  },
  { immediate: true },
)

// --- watches -----------------------------------------------------------------------------------------------------------
const results = ref<Record<string, DapVariable>>({})
const newWatch = ref('')
let evaluating = 0
async function evaluateWatches() {
  const s = session.value
  const stamp = ++evaluating
  if (!s || !s.alive || s.state !== 'stopped') {
    results.value = {}
    return
  }
  const next: Record<string, DapVariable> = {}
  await Promise.all(
    debug.watches.map(async (expression) => {
      try {
        const out = await s.evaluate(expression, 'watch')
        next[expression] = { name: expression, value: out.result, type: out.type, variablesReference: out.variablesReference }
      } catch (e) {
        next[expression] = { name: expression, value: `⚠ ${e instanceof Error ? e.message : String(e)}`, variablesReference: 0 }
      }
    }),
  )
  if (stamp === evaluating) results.value = next
}
watch(() => [debug.watches, debug.state, version.value, session.value?.frameId] as const, () => void evaluateWatches(), { immediate: true })
function addWatch() {
  debug.addWatch(newWatch.value)
  newWatch.value = ''
}

// --- the call stack ----------------------------------------------------------------------------------------------------
const frames = computed(() => (debug.revision, session.value?.frames ?? []))
const threads = computed(() => (debug.revision, session.value?.threads ?? []))
async function pickFrame(id: number) {
  try {
    await session.value?.selectFrame(id)
  } catch {
    /* the program moved on */
  }
}
const pickThread = (e: Event) => void session.value?.selectThread(Number((e.target as HTMLSelectElement).value))

// --- breakpoints -------------------------------------------------------------------------------------------------------
const editing = ref<string | null>(null)
const where = (b: BreakpointSpec) => `${baseName(b.path)}:${b.line}`
function describe(b: BreakpointSpec) {
  return b.logMessage ? `Log: ${b.logMessage}` : [b.condition, b.hitCondition ? `hit ${b.hitCondition}` : ''].filter(Boolean).join(' · ')
}
function stateOf(b: BreakpointSpec) {
  const s = debug.breakpointStates[b.id]
  return live.value && b.enabled && s && !s.verified ? (s.message ?? "The debugger can't stop on this line") : ''
}
function change(b: BreakpointSpec, key: 'condition' | 'hitCondition' | 'logMessage', e: Event) {
  const value = (e.target as HTMLInputElement).value
  if ((b[key] ?? '') !== value) debug.updateBreakpoint(b.id, { [key]: value })
}
const newFunction = ref('')
function addFunction() {
  debug.addFunctionBreakpoint(newFunction.value)
  newFunction.value = ''
}
const count = computed(() => debug.breakpoints.length + debug.functionBreakpoints.length)

// Exception filters are the adapter's to offer, so they show while one is running.
const filters = computed(() => (debug.revision, session.value?.capabilities.exceptionBreakpointFilters ?? []))
const filterOn = (id: string, dflt?: boolean) => (debug.exceptionFilters ? debug.exceptionFilters.includes(id) : !!dflt)
function setFilter(id: string, on: boolean) {
  const now = filters.value.filter((f) => filterOn(f.filter, f.default)).map((f) => f.filter)
  debug.setExceptionFilters(on ? [...new Set([...now, id])] : now.filter((x) => x !== id))
}
const exception = computed(() => (debug.revision, session.value?.exception ?? null))
</script>

<template>
  <section class="debug" data-tk-part="debug" data-testid="debug-panel">
    <header class="bar" data-tk-part="debug.toolbar">
      <span class="dot" :class="debug.state" aria-hidden="true" />
      <span class="status" :title="status">{{ status }}</span>
      <div class="controls" role="toolbar" aria-label="Debug controls">
      <template v-if="live">
        <button v-if="stopped" type="button" class="tk-icon-button" title="Continue" aria-label="Continue" @click="run('debug.continue')"><AppIcon :icon="{ path: UI_ICONS.play }" :size="16" /></button>
        <button v-else type="button" class="tk-icon-button" title="Pause" aria-label="Pause" :disabled="debug.state !== 'running'" @click="run('debug.pause')"><AppIcon :icon="{ path: UI_ICONS.pause }" :size="16" /></button>
        <button type="button" class="tk-icon-button" title="Step over" aria-label="Step over" :disabled="!stopped" @click="run('debug.stepOver')"><AppIcon :icon="{ path: UI_ICONS.stepOver }" :size="16" /></button>
        <button type="button" class="tk-icon-button" title="Step into" aria-label="Step into" :disabled="!stopped" @click="run('debug.stepIn')"><AppIcon :icon="{ path: UI_ICONS.stepInto }" :size="16" /></button>
        <button type="button" class="tk-icon-button" title="Step out" aria-label="Step out" :disabled="!stopped" @click="run('debug.stepOut')"><AppIcon :icon="{ path: UI_ICONS.stepOut }" :size="16" /></button>
        <button type="button" class="tk-icon-button" title="Restart" aria-label="Restart" @click="run('debug.restart')"><AppIcon :icon="{ path: UI_ICONS.refresh }" :size="16" /></button>
        <button type="button" class="tk-icon-button stop" title="Stop" aria-label="Stop" @click="run('debug.stop')"><AppIcon :icon="{ path: UI_ICONS.stopSquare }" :size="16" /></button>
      </template>
      <button v-else type="button" class="tk-button primary start" :disabled="!editor.active" title="Debug the file in front" @click="run('debug.start')"><AppIcon :icon="{ path: PANEL_ICONS.debug }" :size="14" />Debug file</button>
      </div>
    </header>

    <div class="body">
      <p v-if="exception" class="exception" data-tk-part="debug.exception">
        <strong>{{ exception.details?.typeName || exception.exceptionId }}</strong>
        <span v-if="exception.description || exception.details?.message">{{ exception.description || exception.details?.message }}</span>
      </p>

      <section class="group" data-tk-part="debug.variables">
        <button type="button" class="head" :aria-expanded="!shut.has('variables')" @click="fold('variables')"><AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="13" :class="{ closed: shut.has('variables') }" />Variables</button>
        <div v-if="!shut.has('variables')" class="list">
          <template v-if="stopped && scopes.length">
            <DebugVariable v-for="s in scopes" :key="`${version}:${s.name}`" :session="session!" :variable="scopeVariable(s)" :path="s.name" :depth="0" :open="openPaths" @toggle="toggled" />
          </template>
          <p v-else class="empty">{{ live ? 'Variables show while the program is paused.' : 'Start debugging to see variables.' }}</p>
        </div>
      </section>

      <section class="group" data-tk-part="debug.watch">
        <button type="button" class="head" :aria-expanded="!shut.has('watch')" @click="fold('watch')"><AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="13" :class="{ closed: shut.has('watch') }" />Watch<span v-if="debug.watches.length" class="count">{{ debug.watches.length }}</span></button>
        <div v-if="!shut.has('watch')" class="list">
          <div v-for="(expression, i) in debug.watches" :key="expression" class="watch">
            <DebugVariable v-if="session && results[expression]" :key="`${version}:${expression}`" :session="session" :variable="results[expression]!" :path="`watch/${expression}`" :depth="0" :open="openPaths" @toggle="toggled" />
            <span v-else class="plain"><span class="name">{{ expression }}</span><span class="muted">not available</span></span>
            <button type="button" class="tk-icon-button small" :title="`Stop watching ${expression}`" :aria-label="`Stop watching ${expression}`" @click="debug.removeWatch(i)"><AppIcon :icon="{ path: UI_ICONS.close }" :size="12" /></button>
          </div>
          <form class="add" @submit.prevent="addWatch"><input v-model="newWatch" type="text" placeholder="Add an expression to watch" aria-label="Expression to watch" data-tk-part="debug.watch.input" /></form>
        </div>
      </section>

      <section class="group" data-tk-part="debug.stack">
        <button type="button" class="head" :aria-expanded="!shut.has('stack')" @click="fold('stack')"><AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="13" :class="{ closed: shut.has('stack') }" />Call stack</button>
        <div v-if="!shut.has('stack')" class="list">
          <select v-if="stopped && threads.length > 1" class="thread" aria-label="Thread" :value="session?.threadId ?? ''" @change="pickThread">
            <option v-for="t in threads" :key="t.id" :value="t.id">{{ t.name }}{{ t.stopped ? ' (paused)' : '' }}</option>
          </select>
          <template v-if="stopped && frames.length">
            <button v-for="f in frames" :key="f.id" type="button" class="frame" :class="{ current: f.id === session?.frameId, dim: !f.path }" :title="f.path ?? f.name" @click="pickFrame(f.id)">
              <span class="fn">{{ f.name }}</span>
              <span class="at">{{ f.path ? `${baseName(f.path)}:${f.line}` : (f.source?.name ?? '') }}</span>
            </button>
          </template>
          <p v-else class="empty">{{ live ? 'The call stack shows while the program is paused.' : 'Nothing is running.' }}</p>
        </div>
      </section>

      <section class="group" data-tk-part="debug.breakpoints">
        <div class="head-row">
          <button type="button" class="head" :aria-expanded="!shut.has('breakpoints')" @click="fold('breakpoints')"><AppIcon :icon="{ path: UI_ICONS.chevronDown }" :size="13" :class="{ closed: shut.has('breakpoints') }" />Breakpoints<span v-if="count" class="count">{{ count }}</span></button>
          <button v-if="count" type="button" class="tk-icon-button small" title="Remove all breakpoints" aria-label="Remove all breakpoints" @click="run('debug.removeAllBreakpoints')"><AppIcon :icon="{ path: UI_ICONS.trash }" :size="13" /></button>
        </div>
        <div v-if="!shut.has('breakpoints')" class="list">
          <div v-for="b in debug.breakpoints" :key="b.id" class="bp-wrap">
            <div class="bp" :class="{ off: !b.enabled, refused: !!stateOf(b) }">
              <input type="checkbox" :checked="b.enabled" :aria-label="`${where(b)} on or off`" @change="debug.updateBreakpoint(b.id, { enabled: !b.enabled })" />
              <button type="button" class="where" :title="stateOf(b) || b.path" @click="editor.open(b.path, b.line)">
                <span class="fn">{{ baseName(b.path) }}</span><span class="at">:{{ b.line }}</span>
                <span v-if="describe(b)" class="note">{{ describe(b) }}</span>
              </button>
              <button type="button" class="tk-icon-button small" :title="editing === b.id ? 'Done' : 'Add a condition, a hit count or a log message'" :aria-expanded="editing === b.id" aria-label="Edit breakpoint" @click="editing = editing === b.id ? null : b.id"><AppIcon :icon="{ path: UI_ICONS.pencil }" :size="12" /></button>
              <button type="button" class="tk-icon-button small" :title="`Remove ${where(b)}`" :aria-label="`Remove ${where(b)}`" @click="debug.removeBreakpoint(b.id)"><AppIcon :icon="{ path: UI_ICONS.close }" :size="12" /></button>
            </div>
            <div v-if="editing === b.id" class="bp-edit">
              <label>Stop only when<input type="text" :value="b.condition ?? ''" placeholder="x > 3" @change="change(b, 'condition', $event)" /></label>
              <label>Stop on hit number<input type="text" :value="b.hitCondition ?? ''" placeholder="5, or >= 10" @change="change(b, 'hitCondition', $event)" /></label>
              <label>Log instead of stopping<input type="text" :value="b.logMessage ?? ''" placeholder="x is {x}" @change="change(b, 'logMessage', $event)" /></label>
            </div>
          </div>
          <div v-for="f in debug.functionBreakpoints" :key="f.id" class="bp" :class="{ off: !f.enabled }">
            <input type="checkbox" :checked="f.enabled" :aria-label="`${f.name} on or off`" @change="debug.toggleFunctionBreakpoint(f.id)" />
            <span class="where"><span class="fn">{{ f.name }}</span><span class="note">function</span></span>
            <button type="button" class="tk-icon-button small" :title="`Remove ${f.name}`" :aria-label="`Remove ${f.name}`" @click="debug.removeFunctionBreakpoint(f.id)"><AppIcon :icon="{ path: UI_ICONS.close }" :size="12" /></button>
          </div>
          <p v-if="!count" class="empty">Click beside a line number, or press F9, to stop the program there.</p>
          <form class="add" @submit.prevent="addFunction"><input v-model="newFunction" type="text" placeholder="Stop when a function is called" aria-label="Function name" /></form>
          <div v-if="filters.length" class="filters" data-tk-part="debug.exceptions">
            <label v-for="f in filters" :key="f.filter" :title="f.description"><input type="checkbox" :checked="filterOn(f.filter, f.default)" @change="setFilter(f.filter, ($event.target as HTMLInputElement).checked)" />{{ f.label }}</label>
          </div>
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped>
.debug { flex: 1; min-height: 0; min-width: 0; display: flex; flex-direction: column; container-type: inline-size; font-size: calc(13px * var(--tk-text-scale)); }
.bar { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 8px 10px; border-bottom: 1px solid var(--tk-border); }
.controls { flex: 0 1 auto; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.status { flex: 1 1 calc(100% - 20px); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); }
.bar { row-gap: 6px; }
/* The controls sit in a strip of their own, and the one that carries the program on is the accent. */
.controls { padding: 2px; border-radius: var(--tk-radius-control); background: var(--tk-surface-2); }
.controls .tk-icon-button:first-child:not(:disabled) { color: var(--tk-accent); }
.dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--tk-text-muted); }
.dot.running, .dot.starting { background: var(--tk-ok); }
.dot.stopped { background: var(--tk-warn); }
.start { display: inline-flex; align-items: center; gap: 6px; }
.stop:hover:not(:disabled) { color: var(--tk-danger); }
/* Sections sit in one column when the panel is narrow and flow into more columns as it gets wider, so a row never stretches far from its buttons. */
.body { flex: 1; min-height: 0; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr)); align-content: start; column-gap: 16px; padding: 4px 0 12px; }
.group { display: flex; flex-direction: column; min-width: 0; align-self: start; }
.head-row { display: flex; align-items: center; padding-right: 8px; }
.head-row .head { flex: 1; }
.head { display: flex; align-items: center; gap: 4px; width: 100%; padding: 6px 10px; border: 0; background: none; color: var(--tk-text-muted); font: inherit; font-size: calc(11.5px * var(--tk-text-scale)); font-weight: 600; letter-spacing: 0.03em; text-transform: uppercase; text-align: left; cursor: pointer; }
.head:hover { color: var(--tk-text); }
.head :deep(.closed) { rotate: -90deg; }
.count { padding: 0 6px; border-radius: 999px; background: var(--tk-surface-2); font-size: calc(11px * var(--tk-text-scale)); letter-spacing: 0; }
/* Each section scrolls on its own, so a long list of variables can't push the call stack and breakpoints out of sight. */
.list { display: flex; flex-direction: column; padding: 0 6px; min-width: 0; max-height: 220px; overflow-y: auto; }
.list::-webkit-scrollbar { width: 6px; }
.empty { margin: 2px 6px 6px; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.exception { grid-column: 1 / -1; display: flex; flex-direction: column; gap: 2px; margin: 8px 10px 4px; padding: 6px 8px; border-radius: var(--tk-radius-sm); background: var(--tk-debug-error-line); color: var(--tk-danger); overflow-wrap: anywhere; }
.watch { display: flex; align-items: center; min-width: 0; }
.watch > :first-child { flex: 1; min-width: 0; }
.plain { display: flex; gap: 8px; padding: 1px 4px 1px 20px; font-family: var(--tk-font-mono); font-size: calc(12px * var(--tk-text-scale)); }
.plain .name { color: var(--tk-accent); }
.muted { color: var(--tk-text-muted); }
.add { margin: 4px 0 2px; }
.add input, .thread, .bp-edit input { width: 100%; min-width: 0; padding: 3px 6px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-surface); color: inherit; font: inherit; font-size: calc(12px * var(--tk-text-scale)); }
.add input:focus, .bp-edit input:focus { outline: none; border-color: var(--tk-accent); }
.thread { margin-bottom: 4px; }
.frame { display: flex; align-items: baseline; gap: 8px; min-width: 0; padding: 3px 6px; border: 0; border-radius: var(--tk-radius-sm); background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.frame:hover { background: var(--tk-surface-2); }
.frame.current { background: var(--tk-surface-2); box-shadow: inset 2px 0 var(--tk-accent); }
.frame.dim { color: var(--tk-text-muted); }
.fn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.at { flex: none; margin-left: auto; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.bp-wrap { display: flex; flex-direction: column; }
.bp { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 1px 2px; border-radius: var(--tk-radius-sm); }
.bp:hover { background: var(--tk-surface-2); }
.bp.off .where { opacity: 0.55; }
.bp.refused .where { color: var(--tk-text-muted); text-decoration: line-through; }
.where { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 0; padding: 2px 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; overflow: hidden; }
.where .at { margin-left: 0; flex: none; }
.note { margin-left: 8px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
.bp-edit { display: flex; flex-direction: column; gap: 4px; margin: 2px 0 6px 24px; }
.bp-edit label { display: flex; flex-direction: column; gap: 2px; color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); }
.filters { display: flex; flex-direction: column; gap: 2px; margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--tk-border); }
.filters label { display: flex; align-items: center; gap: 6px; }
.tk-icon-button.small { flex: none; padding: 2px; }
</style>
