// One debug session: one connection to a debug adapter, from `initialize` to the end. It does the protocol's choreography (start in the
// right order, hear where the program stopped, load its stack and variables when asked, send the breakpoints) and keeps what the screen
// shows, but knows nothing about Vue or the editor: `DebugSessionEnv` is everything it needs from outside, so tests use a fake adapter.
//
// An adapter may start more sessions of its own (js-debug runs each Node process in a child session on a connection of its own, and asks
// for it with a `startDebugging` request): `env.startChild` is how those come about, and the run (`run.ts`) keeps them together.

import { DapConnection, type DapTransport } from './dap'
import { setBreakpointsArguments, type BreakpointSource, type BreakpointSpec, type BreakpointState } from './breakpoints'
import type { Capabilities, DapBreakpoint, DapScope, DapStackFrame, DapThread, DapVariable, ExceptionInfo, OutputEvent, StoppedEvent } from './types'

export type SessionState = 'starting' | 'running' | 'stopped' | 'ended'

export interface RunInTerminalArguments {
  kind?: 'integrated' | 'external'
  title?: string
  cwd: string
  args: string[]
  env?: Record<string, string | null>
}

/** What a session asks of the world around it. */
export interface DebugSessionEnv {
  /** The adapter's `runInTerminal` request: start the program in a terminal the user can type into. */
  runInTerminal(args: RunInTerminalArguments): Promise<{ processId?: number; shellProcessId?: number }>
  /** The adapter wants another session (`startDebugging`). */
  startChild(configuration: Record<string, unknown>, request: 'launch' | 'attach'): void
  /** Lines for the adapter's log (Console panel). */
  log(line: string): void
}

export interface SessionOptions {
  /** What the session is called on screen. */
  name: string
  adapterId: string
  transport: DapTransport
  /** The adapter-specific body of `launch` or `attach` (`program`, `cwd`, `args`, `console`...). */
  configuration: Record<string, unknown>
  request: 'launch' | 'attach'
  breakpoints: BreakpointSource
  env: DebugSessionEnv
  /** The session that asked for this one (`startDebugging`), if any. */
  parent?: DebugSession
  /** How long a request may take; the default is long because `launch` waits for the program. */
  timeoutMs?: number
}

export interface ThreadInfo extends DapThread {
  stopped: boolean
}

export interface Frame extends DapStackFrame {
  /** Where the file is on disk, when the frame is in one. */
  path: string | null
}

export interface ScopeInfo extends DapScope {}

/** Where the program stopped, for the editor: `frame` is the one to show; `reason` is the adapter's (`breakpoint`, `step`, `exception`...), or `frame` / `thread` when the user picked one. */
export interface StopInfo {
  frame: Frame | null
  reason: string
}

export interface EndInfo {
  /** The program's exit code, if the adapter said. */
  exitCode: number | null
  /** The reason the session ended, if it did not end because the program finished or the user stopped it. */
  error?: string
}

type Listener<T> = (value: T) => void

/** A frame's file on disk; a frame in code the adapter made up (`sourceReference`, no path) has none. */
const framePath = (frame: DapStackFrame): string | null => frame.source?.path ?? null

export class DebugSession {
  readonly name: string
  readonly adapterId: string
  readonly parent: DebugSession | null
  readonly children: DebugSession[] = []
  readonly request: 'launch' | 'attach'
  readonly configuration: Record<string, unknown>

  state: SessionState = 'starting'
  capabilities: Capabilities = {}
  threads: ThreadInfo[] = []
  /** The thread the stack on screen belongs to. */
  threadId: number | null = null
  stopReason: { reason: string; description?: string; text?: string } | null = null
  frames: Frame[] = []
  frameId: number | null = null
  scopes: ScopeInfo[] = []
  exception: ExceptionInfo | null = null
  exitCode: number | null = null
  endInfo: EndInfo | null = null
  /** Goes up whenever anything above changes, so a screen can watch one number. */
  revision = 0
  /** Goes up whenever what was loaded about variables is out of date: a screen that shows them loads them again. */
  dataVersion = 0

  private readonly dap: DapConnection
  private readonly env: DebugSessionEnv
  private readonly breakpoints: BreakpointSource
  private readonly changeListeners = new Set<Listener<DebugSession>>()
  private readonly outputListeners = new Set<Listener<OutputEvent>>()
  private readonly endListeners = new Set<Listener<EndInfo>>()
  private readonly stoppedListeners = new Set<Listener<StopInfo>>()
  private readonly variableCache = new Map<number, Promise<DapVariable[]>>()
  private readonly timeoutMs: number
  private ending = false
  private stopping = false

  constructor(options: SessionOptions) {
    this.name = options.name
    this.adapterId = options.adapterId
    this.parent = options.parent ?? null
    this.request = options.request
    this.configuration = options.configuration
    this.breakpoints = options.breakpoints
    this.env = options.env
    this.timeoutMs = options.timeoutMs ?? 120_000
    this.parent?.children.push(this)
    this.dap = new DapConnection(options.transport, { timeoutMs: this.timeoutMs, log: (line) => this.env.log(`${this.name}: ${line}`) })
    this.wire()
  }

  // --- what the screen watches ------------------------------------------------------------------------------------

  onDidChange(listener: Listener<DebugSession>) {
    this.changeListeners.add(listener)
    return () => void this.changeListeners.delete(listener)
  }
  onOutput(listener: Listener<OutputEvent>) {
    this.outputListeners.add(listener)
    return () => void this.outputListeners.delete(listener)
  }
  /** The program stopped and its top frame is loaded: the editor shows that line. Also when a step ends. */
  onDidStop(listener: Listener<StopInfo>) {
    this.stoppedListeners.add(listener)
    return () => void this.stoppedListeners.delete(listener)
  }
  onDidEnd(listener: Listener<EndInfo>) {
    if (this.endInfo) queueMicrotask(() => listener(this.endInfo!))
    else this.endListeners.add(listener)
    return () => void this.endListeners.delete(listener)
  }

  get frame(): Frame | null {
    return this.frames.find((f) => f.id === this.frameId) ?? null
  }
  get stoppedThreads() {
    return this.threads.filter((t) => t.stopped)
  }
  get alive() {
    return this.state !== 'ended'
  }

  /** What was loaded about variables is out of date (the program ran, another frame was picked, a value was changed). */
  private invalidate() {
    this.variableCache.clear()
    this.dataVersion++
  }

  private changed() {
    this.revision++
    for (const l of [...this.changeListeners]) l(this)
  }

  // --- starting ---------------------------------------------------------------------------------------------------

  /**
   * The start the protocol asks for: `initialize`; `launch` (or `attach`), whose answer waits for the end of the setup; the `initialized` event;
   * every breakpoint; `configurationDone`; and then the program runs. Rejects, and ends the session, if any step fails.
   */
  async start(): Promise<void> {
    try {
      // Listening starts before `initialize` is sent: an adapter may send `initialized` right behind its answer, in the same read, and an event
      // nobody was listening for is lost.
      const initialized = new Promise<void>((resolve) => {
        const stop = this.dap.onEvent('initialized', () => {
          stop()
          resolve()
        })
      })
      this.capabilities = await this.dap.request<Capabilities>('initialize', {
        clientID: 'tinkr',
        clientName: 'Tinkr',
        adapterID: this.adapterId,
        locale: 'en',
        linesStartAt1: true,
        columnsStartAt1: true,
        pathFormat: 'path',
        supportsVariableType: true,
        supportsVariablePaging: false,
        supportsRunInTerminalRequest: true,
        supportsStartDebuggingRequest: true,
        supportsProgressReporting: false,
        supportsInvalidatedEvent: true,
        supportsMemoryReferences: false,
      })
      const begun =this.dap.request(this.request, this.configuration, this.timeoutMs)
      // Some adapters send `initialized` before answering `launch`, some after: wait for it either way, but a failed launch ends the wait.
      await Promise.race([initialized, begun.then(() => initialized)])
      await this.sendAllBreakpoints()
      if (this.capabilities.supportsConfigurationDoneRequest) await this.dap.request('configurationDone')
      await begun
      if (this.state === 'starting') this.setState('running')
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      await this.finish({ exitCode: null, error }, true)
      throw e
    }
  }

  private setState(state: SessionState) {
    if (this.state === 'ended' || this.state === state) return
    this.state = state
    this.changed()
  }

  // --- what the adapter tells us ----------------------------------------------------------------------------------

  private wire() {
    const dap = this.dap
    dap.onClose(() => void this.finish({ exitCode: this.exitCode }, false))
    dap.onEvent('stopped', (body: StoppedEvent) => void this.handleStopped(body))
    dap.onEvent('continued', (body: { threadId: number; allThreadsContinued?: boolean }) => this.handleContinued(body))
    dap.onEvent('thread', () => void this.refreshThreads())
    dap.onEvent('output', (body: OutputEvent) => {
      if (body.category === 'telemetry') return
      for (const l of [...this.outputListeners]) l(body)
    })
    dap.onEvent('exited', (body: { exitCode: number }) => {
      this.exitCode = typeof body.exitCode === 'number' ? body.exitCode : null
      this.changed()
    })
    dap.onEvent('terminated', () => void this.finish({ exitCode: this.exitCode }, true))
    dap.onEvent('breakpoint', (body: { reason: string; breakpoint: DapBreakpoint }) => this.handleBreakpointEvent(body))
    dap.onEvent('invalidated', () => void this.refreshStack())
    dap.onRequest('runInTerminal', (args: RunInTerminalArguments) => this.env.runInTerminal(args))
    dap.onRequest('startDebugging', (args: { configuration: Record<string, unknown>; request: 'launch' | 'attach' }) => {
      this.env.startChild(args.configuration ?? {}, args.request === 'attach' ? 'attach' : 'launch')
      return {}
    })
  }

  private async handleStopped(body: StoppedEvent) {
    await this.refreshThreads(body)
    const thread = body.threadId ?? this.threads.find((t) => t.stopped)?.id ?? this.threads[0]?.id ?? null
    this.threadId = thread
    this.stopReason = { reason: body.reason, ...(body.description ? { description: body.description } : {}), ...(body.text ? { text: body.text } : {}) }
    this.invalidate()
    this.exception = null
    this.setState('stopped')
    await this.loadStack()
    if (body.reason === 'exception' && thread !== null && this.capabilities.supportsExceptionInfoRequest) {
      this.exception = await this.dap.request<ExceptionInfo>('exceptionInfo', { threadId: thread }).catch(() => null)
    }
    this.changed()
    for (const l of [...this.stoppedListeners]) l({ frame: this.topFrame(), reason: body.reason })
  }

  /** The frame to show first: the top one that is in a file (an adapter may list its own internal frames above it, marked `subtle`). */
  private topFrame(): Frame | null {
    return this.frames.find((f) => f.path && f.presentationHint !== 'subtle') ?? this.frames[0] ?? null
  }

  private handleContinued(body: { threadId: number; allThreadsContinued?: boolean }) {
    const all = body.allThreadsContinued !== false
    for (const t of this.threads) if (all || t.id === body.threadId) t.stopped = false
    if (!this.threads.some((t) => t.stopped)) this.resumed()
    else this.changed()
  }

  /** Nothing is stopped: what the screen showed of the stop is out of date. */
  private resumed() {
    this.frames = []
    this.frameId = null
    this.scopes = []
    this.exception = null
    this.stopReason = null
    this.invalidate()
    if (this.state === 'stopped') this.setState('running')
    else this.changed()
  }

  private handleBreakpointEvent(body: { reason: string; breakpoint: DapBreakpoint }) {
    const path = body.breakpoint.source?.path
    if (!path || body.reason === 'removed') return
    // Only the verification is taken from the event (a breakpoint that could not be placed at first has found its place now).
    const line = body.breakpoint.line
    const at = this.breakpoints.forFile(path).find((s) => s.enabled && s.line === line)
    if (!at) return
    this.breakpoints.report(path, [at], [{ verified: body.breakpoint.verified, ...(body.breakpoint.message ? { message: body.breakpoint.message } : {}), ...(line ? { line } : {}) }])
  }

  // --- threads, stack, variables ----------------------------------------------------------------------------------

  private async refreshThreads(stopped?: StoppedEvent) {
    try {
      const { threads } = await this.dap.request<{ threads: DapThread[] }>('threads')
      const before = new Map(this.threads.map((t) => [t.id, t.stopped]))
      this.threads = threads.map((t) => ({ ...t, stopped: before.get(t.id) ?? false }))
    } catch {
      // The adapter has no threads to list yet (or has gone): what we had stays.
    }
    if (stopped) {
      const all = stopped.allThreadsStopped === true || stopped.threadId === undefined
      for (const t of this.threads) if (all || t.id === stopped.threadId) t.stopped = true
    }
    this.changed()
  }

  private async loadStack() {
    this.frames = []
    this.frameId = null
    this.scopes = []
    if (this.threadId === null) return
    try {
      const { stackFrames } = await this.dap.request<{ stackFrames: DapStackFrame[] }>('stackTrace', { threadId: this.threadId, startFrame: 0, levels: 60 })
      this.frames = stackFrames.map((f) => ({ ...f, path: framePath(f) }))
    } catch {
      this.frames = []
    }
    const first = this.topFrame()
    if (first) await this.selectFrame(first.id, false)
  }

  /** Re-reads the stack of the thread on screen (an adapter says it changed, or a variable was edited). */
  async refreshStack() {
    if (this.state !== 'stopped') return
    this.invalidate()
    const keep = this.frameId
    await this.loadStack()
    if (keep !== null && this.frames.some((f) => f.id === keep)) await this.selectFrame(keep, false)
    this.changed()
  }

  /** Picks a frame of the stack: its scopes are loaded, and what is evaluated is evaluated there. */
  async selectFrame(id: number, announce = true) {
    const frame = this.frames.find((f) => f.id === id)
    if (!frame) return
    this.frameId = id
    this.invalidate()
    try {
      this.scopes = (await this.dap.request<{ scopes: DapScope[] }>('scopes', { frameId: id })).scopes
    } catch {
      this.scopes = []
    }
    this.changed()
    if (announce) for (const l of [...this.stoppedListeners]) l({ frame, reason: 'frame' })
  }

  /** The thread whose stack is on screen. */
  async selectThread(id: number) {
    if (!this.threads.some((t) => t.id === id)) return
    this.threadId = id
    await this.loadStack()
    this.changed()
    for (const l of [...this.stoppedListeners]) l({ frame: this.topFrame(), reason: 'thread' })
  }

  /** The children of a scope or variable (`variablesReference`), loaded once for as long as the program stays stopped. */
  variables(reference: number): Promise<DapVariable[]> {
    let cached = this.variableCache.get(reference)
    if (!cached) {
      cached = this.dap.request<{ variables: DapVariable[] }>('variables', { variablesReference: reference }).then((b) => b.variables)
      this.variableCache.set(reference, cached)
      cached.catch(() => this.variableCache.delete(reference))
    }
    return cached
  }

  /** Gives a variable a new value (`value` is an expression in the debugged language). Resolves with what the adapter now shows. */
  async setVariable(reference: number, name: string, value: string): Promise<DapVariable> {
    if (!this.capabilities.supportsSetVariable) throw new Error('This debugger can’t change a variable’s value.')
    const result = await this.dap.request<{ value: string; type?: string; variablesReference?: number }>('setVariable', { variablesReference: reference, name, value })
    this.invalidate()
    this.changed()
    return { name, value: result.value, type: result.type, variablesReference: result.variablesReference ?? 0 }
  }

  /**
   * Evaluates an expression in the selected frame (or without one, if the program is running and the adapter allows it). `context` is
   * `repl` for the console, `watch` for the watch list and `hover` for a tooltip.
   */
  async evaluate(expression: string, context: 'repl' | 'watch' | 'hover' | 'clipboard' = 'repl'): Promise<{ result: string; type?: string; variablesReference: number }> {
    const body = await this.dap.request<{ result: string; type?: string; variablesReference?: number }>('evaluate', {
      expression,
      context,
      ...(this.frameId !== null && this.state === 'stopped' ? { frameId: this.frameId } : {}),
    })
    // A console command may have changed something.
    if (context === 'repl') {
      this.invalidate()
      this.changed()
    }
    return { result: body.result, ...(body.type ? { type: body.type } : {}), variablesReference: body.variablesReference ?? 0 }
  }

  // --- breakpoints ------------------------------------------------------------------------------------------------

  private async sendAllBreakpoints() {
    for (const path of this.breakpoints.files()) await this.syncFile(path)
    await this.syncFunctions()
    await this.syncExceptionFilters()
  }

  /** Sends one file's breakpoints (all of them: the protocol replaces the file's list). A failure is shown against the breakpoints, not thrown. */
  async syncFile(path: string) {
    if (!this.alive) return
    const specs = this.breakpoints.forFile(path)
    const { sent, args } = setBreakpointsArguments(path, specs, this.capabilities)
    try {
      const body = await this.dap.request<{ breakpoints: DapBreakpoint[] }>('setBreakpoints', args)
      const states: BreakpointState[] = specs.map((spec) => {
        const at = sent.indexOf(spec)
        if (at < 0) return { verified: false, message: 'Turned off' }
        const answer = body.breakpoints?.[at]
        return answer ? { verified: answer.verified, ...(answer.message ? { message: answer.message } : {}), ...(answer.line && answer.line !== spec.line ? { line: answer.line } : {}) } : { verified: false }
      })
      this.breakpoints.report(path, specs, states)
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      this.breakpoints.report(path, specs, specs.map(() => ({ verified: false, message })))
    }
  }

  async syncFunctions() {
    if (!this.alive || !this.capabilities.supportsFunctionBreakpoints) return
    const specs = this.breakpoints.functions()
    const sent = specs.filter((s) => s.enabled)
    try {
      const body = await this.dap.request<{ breakpoints: DapBreakpoint[] }>('setFunctionBreakpoints', {
        breakpoints: sent.map((s) => ({ name: s.name, ...(this.capabilities.supportsConditionalBreakpoints && s.condition?.trim() ? { condition: s.condition.trim() } : {}) })),
      })
      this.breakpoints.reportFunctions(specs, specs.map((spec) => {
        const at = sent.indexOf(spec)
        const answer = at < 0 ? undefined : body.breakpoints?.[at]
        return answer ? { verified: answer.verified, ...(answer.message ? { message: answer.message } : {}) } : { verified: false, message: at < 0 ? 'Turned off' : undefined }
      }))
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      this.breakpoints.reportFunctions(specs, specs.map(() => ({ verified: false, message })))
    }
  }

  async syncExceptionFilters() {
    if (!this.alive || !this.capabilities.exceptionBreakpointFilters?.length) return
    const chosen = this.breakpoints.exceptionFilters()
    const filters = chosen ?? this.capabilities.exceptionBreakpointFilters.filter((f) => f.default).map((f) => f.filter)
    await this.dap.request('setExceptionBreakpoints', { filters }).catch((e) => this.env.log(`${this.name}: couldn't set the exception breakpoints: ${String(e)}`))
  }

  /** One of the breakpoints was added, removed or changed. */
  breakpointsChanged(path: string) {
    return this.syncFile(path)
  }

  // --- control ----------------------------------------------------------------------------------------------------

  private target(): number {
    const id = this.threadId ?? this.threads[0]?.id
    if (id === undefined || id === null) throw new Error('There is no thread to do that on.')
    return id
  }

  /** Runs on until the next breakpoint (or the end). */
  continue() {
    return this.resume('continue')
  }
  next() {
    return this.resume('next')
  }
  stepIn() {
    return this.resume('stepIn')
  }
  stepOut() {
    return this.resume('stepOut')
  }
  stepBack() {
    return this.resume('stepBack')
  }

  /** A step or continue does nothing unless the program is stopped (a key pressed twice, or while it runs, is not an error). */
  private async resume(command: string) {
    if (this.state !== 'stopped') return
    const threadId = this.target()
    // The screen follows at once: the stop event of the next stop fills it in again.
    for (const t of this.threads) t.stopped = false
    this.resumed()
    await this.dap.request(command, { threadId })
  }

  /** Stops the program where it is; the adapter answers with a `stopped` event. */
  async pause() {
    if (this.state !== 'running') return
    await this.dap.request('pause', { threadId: this.threads[0]?.id ?? this.threadId ?? 0 })
  }

  /**
   * Ends the session. A program Tinkr started is stopped with it; one it attached to is left running. Takes at most a few seconds: an adapter
   * that doesn't answer is stopped as a process.
   */
  async stop() {
    if (this.stopping || this.state === 'ended') return
    this.stopping = true
    const terminate = this.request === 'launch'
    if (terminate && this.capabilities.supportsTerminateRequest && this.state !== 'starting') await this.dap.request('terminate', {}, 1500).catch(() => {})
    await this.dap.disconnect({ terminateDebuggee: terminate }, 2000)
    await this.finish({ exitCode: this.exitCode }, false)
  }

  private async finish(info: EndInfo, closeConnection: boolean) {
    if (this.ending) return
    this.ending = true
    this.state = 'ended'
    this.endInfo = { ...info, exitCode: info.exitCode ?? this.exitCode }
    this.frames = []
    this.frameId = null
    this.scopes = []
    this.threads = this.threads.map((t) => ({ ...t, stopped: false }))
    this.invalidate()
    this.changed()
    // Whoever is waiting hears at once; letting the adapter's process go can take a moment.
    for (const l of [...this.endListeners]) l(this.endInfo)
    this.endListeners.clear()
    if (closeConnection && !this.dap.closed) await this.dap.disconnect({ terminateDebuggee: this.request === 'launch' }, 1500).catch(() => {})
  }

  /** The raw protocol connection, for things this class has no name for yet (a plugin's custom requests). */
  rawRequest<T = unknown>(command: string, args?: unknown): Promise<T> {
    return this.dap.request<T>(command, args)
  }
}

export type { BreakpointSpec }
