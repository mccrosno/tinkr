// `api.debug`: what a plugin may do with the debugger. It is the same store the Debug panel, the editor's margin and the Run and Debug
// buttons use (`stores/debug.ts`), so a plugin sees what they see and what it does shows there.
//
// A plugin's adapter is made safe to call here (`adapterOf`): what it throws becomes a sentence for the user, and its program is
// wrapped as the connector the debugger wants. The permission check is the caller's (`needs('debug', ...)` in host.ts).

import { jobTransport } from '../editor/lsp/transport'
import type { AdapterConnector, RegisteredAdapter } from '../debug/adapters'
import { useDebug } from '../stores/debug'
import { useDebugAdapters } from '../stores/debugAdapters'
import { useEditor } from '../stores/editor'
import type { DebugAdapterConnector, DebugAdapterDefinition, DebugBreakpoint, DebugState, DebugFrame, DebugOutput, DebugStop, DebugVariable, Disposable, ProgramJob } from './api'

export interface DebugApiContext {
  /** The plugin's name, for ids and messages. */
  plugin: string
  /** Absolute path inside the open folder, or throws. */
  projectPath(path: string): string
  register(make: () => Disposable): Disposable
  /** A subscription: `subscribe` returns the function that ends it. */
  listen(subscribe: () => () => void): Disposable
  /** A plugin's callback, errors logged under the plugin. */
  guard<A extends unknown[]>(what: string, fn: (...args: A) => unknown): (...args: A) => void
  log(level: 'warn' | 'error', ...parts: unknown[]): void
}

const isJob = (v: unknown): v is ProgramJob => !!v && typeof (v as ProgramJob).write === 'function' && typeof (v as ProgramJob).onOutput === 'function'
const isConnector = (v: unknown): v is DebugAdapterConnector => !!v && typeof (v as DebugAdapterConnector).connect === 'function' && typeof (v as DebugAdapterConnector).stop === 'function'
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Wraps what a plugin's `start` returned as the connector the debugger uses. */
export function connectorOf(name: string, started: unknown): AdapterConnector {
  if (isConnector(started)) {
    return {
      multiple: true,
      async connect() {
        const job = await started.connect()
        if (!isJob(job)) throw new Error(`${name}: connect() must return the program from api.programs.spawn`)
        return jobTransport(job)
      },
      stop: async () => void (await started.stop()),
    }
  }
  if (!isJob(started)) throw new Error(`${name}: start() must return the program from api.programs.spawn, or { connect, stop }`)
  let used = false
  return {
    multiple: false,
    async connect() {
      if (used) throw new Error(`${name} has only one connection`)
      used = true
      return jobTransport(started)
    },
    stop: () => started.cancel(),
  }
}

/** A plugin's adapter, checked, with its code made safe to call. Throws (to the plugin, at registration) for a definition that can't work. */
export function adapterOf(plugin: string, def: DebugAdapterDefinition, log: DebugApiContext['log']): RegisteredAdapter {
  const what = 'debug.registerAdapter'
  if (!def || typeof def.id !== 'string' || !def.id.trim()) throw new Error(`${what} needs an "id"`)
  if (typeof def.name !== 'string' || !def.name.trim()) throw new Error(`the debug adapter "${def.id}" needs a "name"`)
  const extensions = Array.isArray(def.extensions) ? def.extensions.map((x) => (typeof x === 'string' ? x.replace(/^\./, '').toLowerCase() : '')) : []
  if (!extensions.length || extensions.some((x) => !x || /[\\/\s]/.test(x))) throw new Error(`the debug adapter "${def.id}" needs "extensions", like ["py"]`)
  if (typeof def.start !== 'function') throw new Error(`the debug adapter "${def.id}" needs a "start" function that returns its program`)
  if (typeof def.launch !== 'function') throw new Error(`the debug adapter "${def.id}" needs a "launch" function that returns the launch configuration`)
  if (def.request !== undefined && def.request !== 'launch' && def.request !== 'attach') throw new Error(`the debug adapter "${def.id}": "request" is "launch" or "attach"`)
  if (def.problem !== undefined && typeof def.problem !== 'function') throw new Error(`the debug adapter "${def.id}": "problem" is a function`)
  return {
    id: `${plugin}:${def.id}`,
    plugin,
    name: def.name,
    extensions,
    request: def.request ?? 'launch',
    problem: def.problem
      ? async () => {
          try {
            const problem = await def.problem!()
            return typeof problem === 'string' && problem.trim() ? problem : null
          } catch (e) {
            return `Couldn't check whether ${def.name} is ready: ${message(e)}`
          }
        }
      : undefined,
    async start(context) {
      let started: unknown
      try {
        started = await def.start(context)
      } catch (e) {
        log('error', `debug adapter "${def.id}" start() failed:`, e)
        throw new Error(`${def.name} didn't start: ${message(e)}`)
      }
      return connectorOf(def.name, started)
    },
    async launch(file) {
      try {
        const config = await def.launch(file)
        return config && typeof config === 'object' && !Array.isArray(config) ? config : null
      } catch (e) {
        log('error', `debug adapter "${def.id}" launch() failed:`, e)
        throw new Error(`${def.name} couldn't set up ${file.path.split(/[\\/]/).pop()}: ${message(e)}`)
      }
    },
  }
}

export function createDebugApi(ctx: DebugApiContext) {
  const debug = useDebug()
  const needSession = () => {
    const s = debug.session
    if (!s || !s.alive) throw new Error('Nothing is being debugged.')
    return s
  }

  const stopOf = (): DebugStop | null => {
    const s = debug.session
    if (!s || s.state !== 'stopped') return null
    const frame = s.frame ?? s.frames[0] ?? null
    return { reason: s.stopReason?.reason ?? 'stopped', ...(s.stopReason?.description ? { description: s.stopReason.description } : {}), path: frame?.path ?? null, line: frame?.line ?? null, session: s.name }
  }

  const bpInfo = (b: ReturnType<typeof debug.breakpointAt> & object): DebugBreakpoint => {
    const state = debug.breakpointStates[b.id]
    return {
      id: b.id,
      path: b.path,
      line: b.line,
      enabled: b.enabled,
      ...(b.condition ? { condition: b.condition } : {}),
      ...(b.hitCondition ? { hitCondition: b.hitCondition } : {}),
      ...(b.logMessage ? { logMessage: b.logMessage } : {}),
      verified: debug.state === 'idle' ? null : (state?.verified ?? false),
      ...(state?.message ? { message: state.message } : {}),
    }
  }

  const frames = (): DebugFrame[] => (debug.session?.frames ?? []).map((f) => ({ id: f.id, name: f.name, path: f.path, line: f.line, column: f.column }))

  const outputOf = (line: { kind: DebugOutput['kind']; text: string; session?: string }): DebugOutput => ({ kind: line.kind, text: line.text, ...(line.session ? { session: line.session } : {}) })

  const main = {
    registerAdapter: (def: DebugAdapterDefinition) => ctx.register(() => useDebugAdapters().add(adapterOf(ctx.plugin, def, ctx.log))),
    async start(options: { path?: string; adapter?: string; configuration?: Record<string, unknown> } = {}) {
      const path = options.path ? ctx.projectPath(options.path) : useEditor().activePath
      if (!path) throw new Error('debug.start: no file is open, and no "path" was given')
      if (options.configuration !== undefined && (typeof options.configuration !== 'object' || options.configuration === null || Array.isArray(options.configuration))) throw new Error('debug.start: "configuration" is an object')
      await debug.start(path, { ...(options.adapter ? { adapter: options.adapter } : {}), ...(options.configuration ? { configuration: options.configuration } : {}) })
    },
    stop: () => debug.stop(),
    restart: () => debug.restart(),
    continue: () => debug.continue(),
    stepOver: () => debug.stepOver(),
    stepIn: () => debug.stepIn(),
    stepOut: () => debug.stepOut(),
    pause: () => debug.pause(),
    state: () => debug.state,
    stopped: stopOf,
    stack: frames,
    selectFrame: async (id: number) => {
      await needSession().selectFrame(id)
    },
    scopes: () => (debug.session?.scopes ?? []).map((s) => ({ name: s.name, reference: s.variablesReference })),
    async variables(reference: number): Promise<DebugVariable[]> {
      if (!Number.isInteger(reference) || reference < 1) throw new Error('debug.variables: "reference" is a whole number from `scopes()` or another variable')
      const list = await needSession().variables(reference)
      return list.map((v) => ({ name: v.name, value: v.value, ...(v.type ? { type: v.type } : {}), reference: v.variablesReference }))
    },
    async evaluate(expression: string, options: { context?: 'repl' | 'watch' | 'hover' } = {}) {
      if (typeof expression !== 'string' || !expression.trim()) throw new Error('debug.evaluate needs an expression')
      const out = await needSession().evaluate(expression, options.context ?? 'repl')
      return { result: out.result, ...(out.type ? { type: out.type } : {}), reference: out.variablesReference }
    },
    onDidChangeState: (listener: (state: DebugState) => void) => {
      const tell = ctx.guard('a debug.onDidChangeState listener', listener)
      return ctx.listen(() => debug.events.state.on((s) => tell(s)))
    },
    onDidStop: (listener: (stop: DebugStop) => void) => {
      const tell = ctx.guard('a debug.onDidStop listener', listener)
      return ctx.listen(() =>
        debug.events.stop.on((stop) => {
          const frame = stop.frame
          tell({ reason: stop.reason, path: frame?.path ?? null, line: frame?.line ?? null, session: stop.session.name, ...(stop.session.stopReason?.description ? { description: stop.session.stopReason.description } : {}) })
        }),
      )
    },
    onDidEnd: (listener: (end: { exitCode: number | null; error?: string }) => void) => {
      const tell = ctx.guard('a debug.onDidEnd listener', listener)
      return ctx.listen(() => debug.events.end.on((info) => tell({ exitCode: info.exitCode, ...(info.error ? { error: info.error } : {}) })))
    },
    onDidOutput: (listener: (line: DebugOutput) => void) => {
      const tell = ctx.guard('a debug.onDidOutput listener', listener)
      return ctx.listen(() => debug.events.output.on((line) => tell(outputOf(line))))
    },
  }

  const breakpoints = {
    list: () => debug.breakpoints.map((b) => bpInfo(b)),
    add(path: string, line: number, options: { condition?: string; hitCondition?: string; logMessage?: string } = {}) {
      if (!Number.isInteger(line) || line < 1) throw new Error('debug.breakpoints.add: "line" is a whole number, 1 or more')
      return bpInfo(debug.addBreakpoint(ctx.projectPath(path), line, options))
    },
    toggle(path: string, line: number) {
      if (!Number.isInteger(line) || line < 1) throw new Error('debug.breakpoints.toggle: "line" is a whole number, 1 or more')
      const made = debug.toggleBreakpoint(ctx.projectPath(path), line)
      return made ? bpInfo(made) : null
    },
    update: (id: string, change: { enabled?: boolean; condition?: string; hitCondition?: string; logMessage?: string }) => debug.updateBreakpoint(String(id), change ?? {}),
    remove: (id: string) => debug.removeBreakpoint(String(id)),
    clear: (path?: string) => debug.clearBreakpoints(path === undefined ? undefined : ctx.projectPath(path)),
    onDidChange(listener: () => void) {
      const tell = ctx.guard('a debug.breakpoints.onDidChange listener', listener)
      return ctx.listen(() => debug.events.breakpoints.on(() => tell()))
    },
  }

  return { main, breakpoints }
}
