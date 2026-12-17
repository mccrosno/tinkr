// One debugging run: the adapter, the session on its first connection, and the sessions it asked for (a run of Node code is a main session
// with a child for each process). It decides which session is "the one on screen": the one that stopped last.

import type { AdapterConnector } from './adapters'
import type { DapTransport } from './dap'
import type { BreakpointSource } from './breakpoints'
import { DebugSession, type DebugSessionEnv, type EndInfo, type StopInfo } from './session'

export interface RunOptions {
  /** On screen: the file's name, or what a configuration is called. */
  name: string
  /** The file the run was started for (started again on a restart). */
  file: string
  adapterId: string
  connector: AdapterConnector
  configuration: Record<string, unknown>
  request: 'launch' | 'attach'
  breakpoints: BreakpointSource
  env: DebugSessionEnv
}

export class DebugRun {
  readonly name: string
  readonly file: string
  readonly adapterId: string
  readonly configuration: Record<string, unknown>
  readonly request: 'launch' | 'attach'
  /** Every session of the run, the main one first, in the order they started. */
  readonly sessions: DebugSession[] = []
  /** The session whose stack is shown: the one that stopped last, else the first alive. */
  focus: DebugSession | null = null
  /** Goes up when a session starts or ends, or the focus moves; the sessions' own changes are theirs to announce. */
  revision = 0
  ended = false
  endInfo: EndInfo | null = null

  private readonly options: RunOptions
  private readonly listeners = new Set<(session: DebugSession | null) => void>()
  private readonly stopListeners = new Set<(session: DebugSession, stop: StopInfo) => void>()
  private readonly endListeners = new Set<(info: EndInfo) => void>()
  private readonly sessionListeners = new Set<(session: DebugSession) => void>()
  private stopping: Promise<void> | null = null

  constructor(options: RunOptions) {
    this.options = options
    this.name = options.name
    this.file = options.file
    this.adapterId = options.adapterId
    this.configuration = options.configuration
    this.request = options.request
  }

  get main(): DebugSession | null {
    return this.sessions[0] ?? null
  }

  /** Called with each session as it is made (the main one, then the children), before it starts: what has to hear all of its events listens here. */
  onDidStartSession(listener: (session: DebugSession) => void) {
    this.sessionListeners.add(listener)
    return () => void this.sessionListeners.delete(listener)
  }

  /** Called when any session of the run changes, or the run does (with null). */
  onDidChange(listener: (session: DebugSession | null) => void) {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  onDidStop(listener: (session: DebugSession, stop: StopInfo) => void) {
    this.stopListeners.add(listener)
    return () => void this.stopListeners.delete(listener)
  }
  onDidEnd(listener: (info: EndInfo) => void) {
    if (this.endInfo) queueMicrotask(() => listener(this.endInfo!))
    else this.endListeners.add(listener)
    return () => void this.endListeners.delete(listener)
  }

  private changed(session: DebugSession | null = null) {
    this.revision++
    for (const l of [...this.listeners]) l(session)
  }

  /** Starts the main session. Rejects with what went wrong; the run is over then. */
  async start(): Promise<void> {
    try {
      const transport = await this.options.connector.connect()
      const session = this.add(transport, this.options.name, this.options.configuration, this.options.request, null)
      await session.start()
    } catch (e) {
      await this.finish({ exitCode: null, error: e instanceof Error ? e.message : String(e) })
      throw e
    }
  }

  private add(transport: DapTransport, name: string, configuration: Record<string, unknown>, request: 'launch' | 'attach', parent: DebugSession | null) {
    const session = new DebugSession({
      name,
      adapterId: this.options.adapterId,
      transport,
      configuration,
      request,
      breakpoints: this.options.breakpoints,
      env: {
        ...this.options.env,
        startChild: (child, kind) => void this.startChild(session, child, kind),
      } satisfies DebugSessionEnv,
      ...(parent ? { parent } : {}),
    })
    this.sessions.push(session)
    this.focus ??= session
    for (const l of [...this.sessionListeners]) l(session)
    session.onDidChange((s) => this.changed(s))
    session.onDidStop((stop) => {
      // A step in the session that is on screen keeps it; a stop in another one moves the screen there.
      if (stop.reason !== 'frame' && stop.reason !== 'thread') this.focus = session
      for (const l of [...this.stopListeners]) l(session, stop)
      this.changed(session)
    })
    session.onDidEnd(() => {
      if (this.focus === session) this.focus = this.sessions.find((s) => s.alive) ?? session
      this.changed(session)
      // The run is over when its main session is (a child ending is one process finishing).
      if (session === this.main) void this.finish(session.endInfo ?? { exitCode: null })
    })
    this.changed(session)
    return session
  }

  private async startChild(parent: DebugSession, configuration: Record<string, unknown>, request: 'launch' | 'attach') {
    const log = (text: string) => this.options.env.log(`${this.name}: ${text}`)
    if (this.ended) return
    if (!this.options.connector.multiple) return log('the debugger asked for another session, which this adapter can’t open')
    try {
      const transport = await this.options.connector.connect()
      const name = typeof configuration.name === 'string' && configuration.name ? configuration.name : `${parent.name} (child)`
      const child = this.add(transport, name, configuration, request, parent)
      await child.start()
    } catch (e) {
      log(`couldn’t start a child session: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  /** The breakpoints of a file changed: every session that is alive is told. */
  breakpointsChanged(path: string) {
    return Promise.all(this.sessions.filter((s) => s.alive).map((s) => s.breakpointsChanged(path))).then(() => undefined)
  }
  functionBreakpointsChanged() {
    return Promise.all(this.sessions.filter((s) => s.alive).map((s) => s.syncFunctions())).then(() => undefined)
  }
  exceptionFiltersChanged() {
    return Promise.all(this.sessions.filter((s) => s.alive).map((s) => s.syncExceptionFilters())).then(() => undefined)
  }

  /** Ends the run: children first, then the main session, then the adapter itself. Safe to call again. */
  stop(): Promise<void> {
    this.stopping ??= (async () => {
      for (const s of [...this.sessions].reverse()) await s.stop().catch(() => {})
      await this.finish({ exitCode: this.main?.exitCode ?? null })
    })()
    return this.stopping
  }

  private async finish(info: EndInfo) {
    if (this.ended) return
    this.ended = true
    this.endInfo = info
    this.changed()
    for (const l of [...this.endListeners]) l(info)
    this.endListeners.clear()
    // Sessions the adapter had not finished with are stopped (the main one ended, so its children have no use).
    for (const s of this.sessions) if (s.alive) void s.stop().catch(() => {})
    await this.options.connector.stop().catch(() => {})
  }
}
