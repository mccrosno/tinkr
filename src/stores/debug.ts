// The debugger on screen: the breakpoints (kept per project in settings.json), the run in progress, the console's lines and the watch list.
// The protocol work is in src/debug (session.ts, run.ts); this is what the panels, the editor's margin and plugins (`api.debug`) read and ask.

import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { shellFamily } from '../app/runFile'
import { adapterFor } from '../debug/adapters'
import { moveBreakpoints, type BreakpointSource, type BreakpointSpec, type BreakpointState, type FunctionBreakpointSpec } from '../debug/breakpoints'
import { cleanOverrides, mergeLaunch } from '../debug/launchConfig'
import { DebugRun } from '../debug/run'
import type { DebugSession, DebugSessionEnv, EndInfo, RunInTerminalArguments, StopInfo } from '../debug/session'
import { terminalCommand } from '../debug/terminalLaunch'
import type { OutputEvent } from '../debug/types'
import { useDebugAdapters } from './debugAdapters'
import { useEditor } from './editor'
import { useLayout } from './layout'
import { useSettings } from './settings'
import { useTerminal } from './terminal'
import { useWorkspace } from './workspace'
import { baseName, samePath } from '../workspace/fs'

export type DebugState = 'idle' | 'starting' | 'running' | 'stopped'

export interface ConsoleLine {
  id: number
  /** `output` is the program's own, `error` its error output, `info` the debugger's, `input` what was typed, `result` its answer. */
  kind: 'output' | 'error' | 'info' | 'input' | 'result'
  text: string
  /** The session it came from, by name (shown when a run has several). */
  session?: string
  /** An answer that has parts (an object): its `variablesReference`, so it can be opened. */
  reference?: number
  /** Which session `reference` belongs to. */
  sessionOf?: DebugSession
}

const KEY = 'debug.projects'
const LAUNCH_KEY = 'debug.launch'

/** What the user added to each adapter's launch configuration (by adapter id), from settings. */
export const launchOverrides = () => cleanOverrides(useSettings().appValue<unknown>(LAUNCH_KEY, {}))
export function saveLaunchOverrides(value: Record<string, Record<string, unknown>>) {
  useSettings().setAppValue(LAUNCH_KEY, Object.keys(value).length ? value : undefined)
}
const MAX_CONSOLE = 4000
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

let serial = 0
const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(serial++).toString(36)}`

/** What was saved for a project, with anything unusable dropped. Pure, so it can be tested. */
export function cleanSaved(value: unknown): { breakpoints: BreakpointSpec[]; functions: FunctionBreakpointSpec[]; filters: string[] | null; watches: string[] } {
  const v = isRecord(value) ? value : {}
  const text = (x: unknown) => (typeof x === 'string' && x.trim() ? x : undefined)
  const breakpoints = (Array.isArray(v.breakpoints) ? v.breakpoints : []).flatMap((b: unknown): BreakpointSpec[] => {
    if (!isRecord(b) || typeof b.path !== 'string' || !b.path || !Number.isInteger(b.line) || (b.line as number) < 1) return []
    return [{ id: typeof b.id === 'string' && b.id ? b.id : newId('bp'), path: b.path, line: b.line as number, enabled: b.enabled !== false, ...(text(b.condition) ? { condition: text(b.condition)! } : {}), ...(text(b.hitCondition) ? { hitCondition: text(b.hitCondition)! } : {}), ...(typeof b.logMessage === 'string' && b.logMessage ? { logMessage: b.logMessage } : {}) }]
  })
  const functions = (Array.isArray(v.functions) ? v.functions : []).flatMap((f: unknown): FunctionBreakpointSpec[] => (isRecord(f) && text(f.name) ? [{ id: typeof f.id === 'string' && f.id ? f.id : newId('fn'), name: text(f.name)!, enabled: f.enabled !== false, ...(text(f.condition) ? { condition: text(f.condition)! } : {}) }] : []))
  const filters = Array.isArray(v.filters) ? v.filters.filter((x): x is string => typeof x === 'string') : null
  const watches = (Array.isArray(v.watches) ? v.watches : []).filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, 100)
  return { breakpoints, functions, filters, watches }
}

export const useDebug = defineStore('debug', () => {
  const settings = useSettings()
  const workspace = useWorkspace()
  const adapters = useDebugAdapters()

  const breakpoints = shallowRef<BreakpointSpec[]>([])
  const functionBreakpoints = shallowRef<FunctionBreakpointSpec[]>([])
  const exceptionFilters = ref<string[] | null>(null)
  const watches = ref<string[]>([])
  /** What the adapters said about each breakpoint, by id. */
  const breakpointStates = shallowRef<Record<string, BreakpointState>>({})
  const run = shallowRef<DebugRun | null>(null)
  /** Goes up whenever the run or a session in it changes: what computed values read, since sessions are not reactive. */
  const revision = ref(0)
  const lines = shallowRef<ConsoleLine[]>([])
  /** Starting a run (finding the adapter, launching): the buttons wait. */
  const starting = ref(false)
  /** The line the editor was last told to show, for the current-line mark. */
  const stoppedAt = shallowRef<{ path: string; line: number; reason: string } | null>(null)

  // --- hearing about it (plugins, panels) -------------------------------------------------------------------------
  type Emitter<T> = { on(l: (value: T) => void): () => void; emit(value: T): void }
  const emitter = <T>(): Emitter<T> => {
    const listeners = new Set<(value: T) => void>()
    return {
      on: (l) => (listeners.add(l), () => void listeners.delete(l)),
      emit: (value) => {
        for (const l of [...listeners]) {
          try {
            l(value)
          } catch (e) {
            console.error('a debugger listener failed', e)
          }
        }
      },
    }
  }
  const events = {
    state: emitter<DebugState>(),
    stop: emitter<StopInfo & { session: DebugSession }>(),
    start: emitter<DebugRun>(),
    end: emitter<EndInfo>(),
    output: emitter<ConsoleLine>(),
    breakpoints: emitter<void>(),
  }

  // --- what is kept -----------------------------------------------------------------------------------------------
  let loadedFor: string | null = null
  function load() {
    const root = workspace.root
    loadedFor = root
    const all = settings.appValue<unknown>(KEY, {})
    const key = root && isRecord(all) ? Object.keys(all).find((k) => samePath(k, root)) : undefined
    const saved = cleanSaved(key === undefined ? undefined : (all as Record<string, unknown>)[key])
    breakpoints.value = saved.breakpoints
    functionBreakpoints.value = saved.functions
    exceptionFilters.value = saved.filters
    watches.value = saved.watches
    breakpointStates.value = {}
  }

  function save() {
    const root = loadedFor
    if (!root) return
    const all = settings.appValue<unknown>(KEY, {})
    const next: Record<string, unknown> = isRecord(all) ? { ...all } : {}
    const old = Object.keys(next).find((k) => samePath(k, root))
    if (old !== undefined) delete next[old]
    const entry = { breakpoints: breakpoints.value, functions: functionBreakpoints.value, filters: exceptionFilters.value, watches: watches.value }
    const empty = !entry.breakpoints.length && !entry.functions.length && entry.filters === null && !entry.watches.length
    if (!empty) next[root] = entry
    settings.setAppValue(KEY, Object.keys(next).length ? next : undefined)
  }

  // --- breakpoints ------------------------------------------------------------------------------------------------
  /** For the debugger session: the breakpoints, as `BreakpointSource`. */
  const source: BreakpointSource = {
    files: () => [...new Set(breakpoints.value.map((b) => b.path))],
    forFile: (path) => breakpoints.value.filter((b) => samePath(b.path, path)).sort((a, b) => a.line - b.line),
    functions: () => functionBreakpoints.value,
    exceptionFilters: () => exceptionFilters.value,
    report(_path, specs, states) {
      const next = { ...breakpointStates.value }
      specs.forEach((spec, i) => {
        if (states[i]) next[spec.id] = states[i]!
      })
      breakpointStates.value = next
    },
    reportFunctions(specs, states) {
      const next = { ...breakpointStates.value }
      specs.forEach((spec, i) => {
        if (states[i]) next[spec.id] = states[i]!
      })
      breakpointStates.value = next
    },
  }

  const breakpointsIn = (path: string) => source.forFile(path)
  const breakpointAt = (path: string, line: number) => breakpoints.value.find((b) => samePath(b.path, path) && b.line === line) ?? null

  function changedBreakpoints(path?: string) {
    save()
    events.breakpoints.emit()
    revision.value++
    if (path) void run.value?.breakpointsChanged(path)
  }

  function addBreakpoint(path: string, line: number, extra: Partial<Pick<BreakpointSpec, 'condition' | 'hitCondition' | 'logMessage'>> = {}): BreakpointSpec {
    const existing = breakpointAt(path, line)
    if (existing) return existing
    const bp: BreakpointSpec = { id: newId('bp'), path, line, enabled: true, ...extra }
    breakpoints.value = [...breakpoints.value, bp]
    changedBreakpoints(path)
    return bp
  }

  function removeBreakpoint(id: string) {
    const bp = breakpoints.value.find((b) => b.id === id)
    if (!bp) return
    breakpoints.value = breakpoints.value.filter((b) => b !== bp)
    const { [id]: _gone, ...rest } = breakpointStates.value
    breakpointStates.value = rest
    changedBreakpoints(bp.path)
  }

  /** The margin's click: a breakpoint where there was none, none where there was one. */
  function toggleBreakpoint(path: string, line: number): BreakpointSpec | null {
    const at = breakpointAt(path, line)
    if (at) return void removeBreakpoint(at.id), null
    return addBreakpoint(path, line)
  }

  function updateBreakpoint(id: string, change: Partial<Pick<BreakpointSpec, 'enabled' | 'condition' | 'hitCondition' | 'logMessage'>>) {
    const bp = breakpoints.value.find((b) => b.id === id)
    if (!bp) return
    const next: BreakpointSpec = { ...bp }
    for (const [key, value] of Object.entries(change) as [keyof typeof change, unknown][]) {
      if (value === undefined || value === '') delete (next as unknown as Record<string, unknown>)[key]
      else (next as unknown as Record<string, unknown>)[key] = value
    }
    breakpoints.value = breakpoints.value.map((b) => (b === bp ? next : b))
    changedBreakpoints(bp.path)
  }

  function setAllEnabled(enabled: boolean) {
    const paths = new Set(breakpoints.value.map((b) => b.path))
    breakpoints.value = breakpoints.value.map((b) => (b.enabled === enabled ? b : { ...b, enabled }))
    functionBreakpoints.value = functionBreakpoints.value.map((f) => (f.enabled === enabled ? f : { ...f, enabled }))
    save()
    events.breakpoints.emit()
    revision.value++
    for (const p of paths) void run.value?.breakpointsChanged(p)
    void run.value?.functionBreakpointsChanged()
  }

  /** Removes every breakpoint, or those in one file. */
  function clearBreakpoints(path?: string) {
    const gone = breakpoints.value.filter((b) => !path || samePath(b.path, path))
    if (!gone.length) return
    const paths = new Set(gone.map((b) => b.path))
    breakpoints.value = breakpoints.value.filter((b) => !gone.includes(b))
    breakpointStates.value = {}
    save()
    events.breakpoints.emit()
    revision.value++
    for (const p of paths) void run.value?.breakpointsChanged(p)
  }

  /** The file's text changed: its breakpoints go to the lines their text is on now (`move` says where each old line went). */
  function followEdit(path: string, move: (line: number) => number) {
    const before = breakpoints.value
    const moved = moveBreakpoints(before, path, move)
    if (moved.length === before.length && moved.every((b, i) => b === before[i])) return
    breakpoints.value = moved
    changedBreakpoints(path)
  }

  function addFunctionBreakpoint(name: string, condition?: string) {
    const clean = name.trim()
    if (!clean || functionBreakpoints.value.some((f) => f.name === clean)) return
    functionBreakpoints.value = [...functionBreakpoints.value, { id: newId('fn'), name: clean, enabled: true, ...(condition?.trim() ? { condition: condition.trim() } : {}) }]
    save()
    events.breakpoints.emit()
    revision.value++
    void run.value?.functionBreakpointsChanged()
  }
  function removeFunctionBreakpoint(id: string) {
    functionBreakpoints.value = functionBreakpoints.value.filter((f) => f.id !== id)
    save()
    events.breakpoints.emit()
    revision.value++
    void run.value?.functionBreakpointsChanged()
  }
  function toggleFunctionBreakpoint(id: string) {
    functionBreakpoints.value = functionBreakpoints.value.map((f) => (f.id === id ? { ...f, enabled: !f.enabled } : f))
    save()
    events.breakpoints.emit()
    revision.value++
    void run.value?.functionBreakpointsChanged()
  }

  function setExceptionFilters(filters: string[] | null) {
    exceptionFilters.value = filters
    save()
    revision.value++
    void run.value?.exceptionFiltersChanged()
  }

  function addWatch(expression: string) {
    const clean = expression.trim()
    if (!clean || watches.value.includes(clean)) return
    watches.value = [...watches.value, clean]
    save()
  }
  function removeWatch(index: number) {
    watches.value = watches.value.filter((_, i) => i !== index)
    save()
  }

  // --- the run ----------------------------------------------------------------------------------------------------
  const session = computed<DebugSession | null>(() => (revision.value, run.value?.focus ?? null))
  const state = computed<DebugState>(() => {
    revision.value
    if (starting.value) return 'starting'
    const r = run.value
    if (!r || r.ended) return 'idle'
    const s = r.focus
    if (!s) return 'starting'
    // Any session stopped means there is something to look at.
    const stopped = r.sessions.find((x) => x.state === 'stopped')
    if (stopped) return 'stopped'
    return s.state === 'starting' ? 'starting' : 'running'
  })

  function say(kind: ConsoleLine['kind'], text: string, from?: DebugSession, reference?: number) {
    const line: ConsoleLine = { id: ++serial, kind, text, ...(from && run.value && run.value.sessions.length > 1 ? { session: from.name } : {}), ...(reference ? { reference, sessionOf: from } : {}) }
    lines.value = lines.value.length >= MAX_CONSOLE ? [...lines.value.slice(-MAX_CONSOLE + 200), line] : [...lines.value, line]
    events.output.emit(line)
  }

  function onOutput(from: DebugSession, e: OutputEvent) {
    const kind: ConsoleLine['kind'] = e.category === 'stderr' ? 'error' : e.category === 'stdout' ? 'output' : 'info'
    // An output event is often one line with its break at the end, or a piece of one: it is shown as it comes, each piece a line.
    const text = e.output.replace(/\r?\n$/, '')
    if (!text && !e.output.includes('\n')) return
    say(kind, text, from, e.variablesReference)
  }

  /** The program stopped (or the user picked another frame): the editor shows the line. */
  function reveal(stop: StopInfo) {
    const frame = stop.frame
    if (!frame?.path) {
      stoppedAt.value = null
      return
    }
    stoppedAt.value = { path: frame.path, line: frame.line, reason: stop.reason }
    void useEditor().open(frame.path, frame.line)
  }

  function sessionEnv(): DebugSessionEnv {
    return {
      runInTerminal: async (args: RunInTerminalArguments) => {
        const terminal = useTerminal()
        const key = terminal.create(args.cwd || workspace.root || '.', args.title || 'Debug')
        useLayout().show('terminal')
        const started = await terminal.whenStarted(key)
        const command = terminalCommand(shellFamily(started.shell), args)
        if (command instanceof Error) {
          terminal.close(key)
          throw command
        }
        terminal.write(key, `${command}\r`)
        return {}
      },
      startChild: () => {},
      log: (line) => console.debug('[debug]', line),
    }
  }

  /**
   * Debugs a file: finds its adapter, makes the launch configuration (or uses the one given), starts the adapter and the session.
   * A run already going is ended first. Rejects with a sentence for the user.
   */
  async function start(path: string, options: { configuration?: Record<string, unknown>; adapter?: string; name?: string } = {}): Promise<void> {
    if (starting.value) throw new Error('A debug session is already starting.')
    starting.value = true
    revision.value++
    try {
      if (run.value && !run.value.ended) await run.value.stop()
      const list = adapters.adapters
      const adapter = options.adapter ? list.find((a) => a.id === options.adapter || a.id.endsWith(`:${options.adapter}`)) ?? null : adapterFor(list, path)
      if (!adapter) throw new Error(`There is no debugger for ${baseName(path)} yet. A plugin can add one (api.debug.registerAdapter).`)
      const problem = await adapter.problem?.()
      if (problem) throw new Error(problem)
      const editor = useEditor()
      const tab = editor.tabs.find((t) => samePath(t.path, path))
      if (tab && editor.isDirty(tab)) await editor.save(path)
      let configuration = options.configuration
      if (!configuration) {
        const made = await adapter.launch({ path, root: workspace.root })
        if (!made) throw new Error(`${adapter.name} can't debug ${baseName(path)}.`)
        configuration = mergeLaunch(made, launchOverrides()[adapter.id])
      }
      lines.value = []
      breakpointStates.value = {}
      stoppedAt.value = null
      const connector = await adapter.start({ root: workspace.root })
      const env = sessionEnv()
      const next: DebugRun = new DebugRun({
        name: options.name ?? baseName(path),
        file: path,
        adapterId: adapter.id,
        connector,
        configuration,
        request: adapter.request,
        breakpoints: source,
        env: { ...env, log: (line) => say('info', line) },
      })
      run.value = next
      next.onDidStartSession((s) => s.onOutput((o) => onOutput(s, o)))
      next.onDidChange(() => {
        revision.value++
        events.state.emit(state.value)
      })
      next.onDidStop((from, stop) => {
        reveal(stop)
        events.stop.emit({ ...stop, session: from })
      })
      next.onDidEnd((info) => {
        stoppedAt.value = null
        breakpointStates.value = Object.fromEntries(Object.entries(breakpointStates.value).map(([id, s]) => [id, { ...s, verified: false }]))
        say('info', info.error ? `The debug session ended: ${info.error}` : `The program ended${info.exitCode !== null ? ` with exit code ${info.exitCode}` : ''}.`)
        revision.value++
        events.end.emit(info)
        events.state.emit('idle')
      })
      events.start.emit(next)
      starting.value = false
      revision.value++
      await next.start()
    } finally {
      starting.value = false
    }
  }

  async function stop() {
    await run.value?.stop()
  }

  /** Ends the run and starts it again with the same file and configuration. */
  async function restart() {
    const r = run.value
    if (!r) return
    const { file, configuration, adapterId, name } = r
    await r.stop()
    await start(file, { configuration, adapter: adapterId, name })
  }

  const need = () => {
    const s = run.value?.focus
    if (!s || !s.alive) throw new Error('No program is being debugged.')
    return s
  }
  const doContinue = () => need().continue()
  const stepOver = () => need().next()
  const stepIn = () => need().stepIn()
  const stepOut = () => need().stepOut()
  const pause = () => need().pause()

  /** Runs what was typed in the console in the frame on screen, and shows the answer. */
  async function evaluateInConsole(expression: string) {
    const text = expression.trim()
    if (!text) return
    say('input', text)
    const s = run.value?.focus
    if (!s || !s.alive) return say('error', 'No program is being debugged. Start one to run what you type here.')
    try {
      const out = await s.evaluate(text, 'repl')
      say('result', out.result, s, out.variablesReference)
    } catch (e) {
      say('error', e instanceof Error ? e.message : String(e), s)
    }
  }

  function clearConsole() {
    lines.value = []
  }

  // A new folder is a new project: its breakpoints, and nothing running from the old one.
  load()
  watch(
    () => workspace.root,
    () => {
      void run.value?.stop()
      run.value = null
      lines.value = []
      stoppedAt.value = null
      load()
      events.breakpoints.emit()
      revision.value++
    },
  )

  return {
    breakpoints, functionBreakpoints, exceptionFilters, watches, breakpointStates, run, revision, lines, starting, stoppedAt, session, state,
    source, events, load, breakpointsIn, breakpointAt,
    addBreakpoint, removeBreakpoint, toggleBreakpoint, updateBreakpoint, setAllEnabled, clearBreakpoints, followEdit,
    addFunctionBreakpoint, removeFunctionBreakpoint, toggleFunctionBreakpoint, setExceptionFilters, addWatch, removeWatch,
    start, stop, restart, continue: doContinue, stepOver, stepIn, stepOut, pause, evaluateInConsole, clearConsole, say, reveal,
  }
})

