// Programs plugins start with `api.programs.spawn` (since 3.0.0). The jobs are kept here,
// outside any plugin's API object, so a plugin that reloads can find one it started with
// `surviveReload` again (`attach`). Rust starts and stops the processes
// (src-tauri/src/programs.rs) through a `ProgramRunner` (programs.ts), which tests fake.
// Which plugin may run which program is host.ts's `checkProgram`, the same check as `run`.

import type { Disposable, ProgramExit, ProgramJob, ProgramJobInfo, ProgramJobResult, ProgramOutput, ProgramsApi } from './api'
import type { ProgramRunner, SpawnedProgram, SpawnEvent, SpawnRequest } from './programs'

/** The most of each output `done` keeps (its end), in characters: the 10 MB `run` keeps. */
export const KEEP_OUTPUT = 10 * 1024 * 1024
/** About how much of the latest output a job keeps for `recent()`. */
export const RECENT_OUTPUT = 256 * 1024
/** How long an ended job stays in `list()` and can be attached. */
export const KEEP_ENDED_MS = 10 * 60_000
/** At most this many ended jobs are kept per plugin; the oldest go first. */
export const MAX_ENDED = 20
/** The most `write` hands over at once; a bigger message goes in pieces, one after the other (the main process takes 8 MiB per write). */
export const WRITE_PIECE = 4 * 1024 * 1024
/** The longest `timeoutMs`: 24 hours (Rust has the same limit). */
export const MAX_SPAWN_TIMEOUT_MS = 24 * 60 * 60_000

/** Pieces of output, oldest first, keeping only about the last `limit` characters. */
class Tail {
  private pieces: ProgramOutput[] = []
  /** Where the oldest piece kept is in `pieces`: dropping moves this instead of shifting the array. */
  private head = 0
  private size = 0
  /** Something was dropped. */
  cut = false

  constructor(private readonly limit: number) {}

  push(piece: ProgramOutput) {
    this.pieces.push(piece)
    this.size += piece.text.length
    while (this.size > this.limit) {
      this.cut = true
      const first = this.pieces[this.head]!
      const over = this.size - this.limit
      if (first.text.length <= over) {
        this.head++
        this.size -= first.text.length
        continue
      }
      // Cut the start of the oldest piece, never between the two halves of an emoji.
      const code = first.text.charCodeAt(over)
      const from = code >= 0xdc00 && code <= 0xdfff ? over + 1 : over
      this.pieces[this.head] = Object.freeze({ stream: first.stream, text: first.text.slice(from) })
      this.size -= from
    }
    // Let go of the dropped pieces now and then, once they're most of the array.
    if (this.head > 1024 && this.head * 2 > this.pieces.length) {
      this.pieces = this.pieces.slice(this.head)
      this.head = 0
    }
  }

  list() {
    return this.pieces.slice(this.head)
  }

  text() {
    return this.list()
      .map((p) => p.text)
      .join('')
  }
}

type Listener<T> = (value: T) => void

/** Call a listener; one that throws mustn't stop the others (host.ts logs it). */
function call<T>(listener: Listener<T>, value: T) {
  try {
    listener(value)
  } catch {
    // host.ts's guard has already logged it under the plugin
  }
}

/** One spawned program, whichever load of its plugin is looking at it. */
export class Job {
  readonly startedAt: number
  pid: number | null = null
  exit: ProgramExit | null = null
  endedAt = 0
  readonly done: Promise<ProgramJobResult>
  /** The runner's id, once it has started. */
  private runnerId: number | null = null
  private cancelWanted = false
  /** Settles when the runner has started the program (rejects if it couldn't). */
  private readonly ready: Promise<void>
  private readyNow!: () => void
  private readyFailed!: (e: Error) => void
  /** Writes and `closeStdin` go one after the other, in the order they were called. */
  private input: Promise<unknown> = Promise.resolve()
  private readonly latest = new Tail(RECENT_OUTPUT)
  /** For `done`; let go of once it has ended, since `done` then holds the text. */
  private kept: Record<'stdout' | 'stderr', Tail> | null
  private readonly outputListeners = new Set<Listener<ProgramOutput>>()
  private readonly exitListeners = new Set<Listener<ProgramExit>>()
  private readonly endHooks: (() => void)[] = []
  /** Resolves when it has ended, however. */
  private readonly ended: Promise<void>
  private settle!: (result: ProgramJobResult | Error) => void

  constructor(
    readonly id: number,
    readonly plugin: string,
    readonly program: string,
    readonly args: readonly string[],
    readonly surviveReload: boolean,
    keepOutput: boolean,
    private readonly runner: ProgramRunner,
    private readonly warn: (message: string) => void,
    private readonly clock: () => number,
  ) {
    this.startedAt = clock()
    this.kept = keepOutput ? { stdout: new Tail(KEEP_OUTPUT), stderr: new Tail(KEEP_OUTPUT) } : null
    let endedNow!: () => void
    this.ended = new Promise((resolve) => (endedNow = resolve))
    this.done = new Promise((resolve, reject) => {
      this.settle = (result) => {
        endedNow()
        if (result instanceof Error) reject(result)
        else resolve(result)
      }
    })
    // A plugin that only uses onExit shouldn't also get an "unhandled rejection".
    this.done.catch(() => {})
    this.ready = new Promise((resolve, reject) => {
      this.readyNow = resolve
      this.readyFailed = reject
    })
    this.ready.catch(() => {})
  }

  start(request: SpawnRequest) {
    // `new Promise` turns a runner that throws at once into a rejection like any other.
    new Promise<SpawnedProgram>((resolve) => resolve(this.runner.spawn!(request, (event) => this.receive(event)))).then(
      ({ id, pid }) => {
        this.runnerId = id
        this.pid = pid
        this.readyNow()
        // `cancel()` was called while it was starting.
        if (this.cancelWanted && !this.exit) this.stop().catch((e) => this.warn(`couldn't stop ${this.program}: ${String(e)}`))
      },
      (e: unknown) => {
        const error = e instanceof Error ? e : new Error(String(e))
        this.readyFailed(error)
        this.warn(`api.programs.spawn('${this.program}'): ${error.message}`)
        this.end({ code: null, cancelled: this.cancelWanted, timedOut: false, error: error.message }, error)
      },
    )
  }

  private receive(event: SpawnEvent) {
    if (this.exit) return // nothing counts after the end
    if (event.type === 'output') {
      if (!event.text && !event.bytes?.length) return
      // Bytes mode is for a conversation (a language server), not for reading back: nothing is kept.
      const chunk: ProgramOutput = Object.freeze(event.bytes ? { stream: event.stream, text: '', bytes: event.bytes } : { stream: event.stream, text: event.text })
      if (!event.bytes) {
        this.latest.push(chunk)
        this.kept?.[event.stream].push(chunk)
      }
      for (const listener of [...this.outputListeners]) call(listener, chunk)
      return
    }
    this.end({ code: event.code, ...(event.signal ? { signal: event.signal } : {}), cancelled: event.cancelled, timedOut: event.timedOut })
  }

  private end(exit: ProgramExit, error?: Error) {
    if (this.exit) return
    this.exit = Object.freeze(exit)
    this.endedAt = this.clock()
    for (const listener of [...this.exitListeners]) call(listener, this.exit)
    this.outputListeners.clear()
    this.exitListeners.clear()
    if (error) this.settle(error)
    else {
      const kept = this.kept
      this.settle({
        code: exit.code,
        ...(exit.signal ? { signal: exit.signal } : {}),
        cancelled: exit.cancelled,
        timedOut: exit.timedOut,
        stdout: kept?.stdout.text() ?? '',
        stderr: kept?.stderr.text() ?? '',
        truncated: !!kept && (kept.stdout.cut || kept.stderr.cut),
      })
    }
    this.kept = null
    for (const hook of this.endHooks.splice(0)) hook()
  }

  /** Returns the function that removes the listener. */
  onOutput(listener: Listener<ProgramOutput>) {
    if (this.exit) return () => {}
    this.outputListeners.add(listener)
    return () => void this.outputListeners.delete(listener)
  }

  onExit(listener: Listener<ProgramExit>) {
    if (this.exit) {
      // It has ended: say so soon, unless the listener is removed first.
      let wanted = true
      const exit = this.exit
      queueMicrotask(() => wanted && call(listener, exit))
      return () => void (wanted = false)
    }
    this.exitListeners.add(listener)
    return () => void this.exitListeners.delete(listener)
  }

  /** Run `hook` once it has ended (and its exit listeners have been called); now if it has. */
  whenEnded(hook: () => void) {
    if (this.exit) hook()
    else this.endHooks.push(hook)
  }

  recent() {
    return this.latest.list()
  }

  /** Sends to the program's open input, in pieces of at most `WRITE_PIECE`; resolves once all are written. Calls are carried out in order. */
  write(data: Uint8Array | string): Promise<void> {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    return this.queueInput(async () => {
      if (!this.runner.write) throw new Error("programs can't take input here")
      for (let at = 0; at < bytes.length || at === 0; at += WRITE_PIECE) {
        await this.started()
        await this.runner.write(this.runnerId!, bytes.subarray(at, at + WRITE_PIECE))
        if (bytes.length === 0) break
      }
    })
  }

  closeStdin(): Promise<void> {
    return this.queueInput(async () => {
      if (!this.runner.closeStdin) throw new Error("programs can't take input here")
      await this.started()
      await this.runner.closeStdin(this.runnerId!)
    })
  }

  private queueInput(step: () => Promise<void>): Promise<void> {
    const run = this.input.then(step, step)
    this.input = run.catch(() => {})
    return run
  }

  /** Resolves once the program is running; rejects if it never did or has ended. */
  private async started() {
    await this.ready
    if (this.exit) throw new Error(`${this.program} has ended`)
  }

  async cancel() {
    if (this.exit) return
    this.cancelWanted = true
    // Still starting: `start` stops it as soon as it has.
    if (this.runnerId !== null) await this.stop()
    await this.ended
  }

  private async stop() {
    if (!this.runner.cancel) throw new Error("programs can't be stopped here")
    await this.runner.cancel(this.runnerId!)
  }

  info(): ProgramJobInfo {
    return {
      id: this.id,
      program: this.program,
      args: [...this.args],
      pid: this.pid,
      running: !this.exit,
      surviveReload: this.surviveReload,
      startedAt: this.startedAt,
      exit: this.exit,
    }
  }
}

/** Every plugin's spawned programs, running or recently ended. */
export class ProgramJobs {
  private readonly jobs = new Map<number, Job>()
  private nextId = 1

  constructor(private readonly clock: () => number = Date.now) {}

  start(
    plugin: string,
    request: SpawnRequest,
    options: { surviveReload: boolean; keepOutput: boolean },
    runner: ProgramRunner,
    warn: (message: string) => void,
  ) {
    this.prune()
    const job = new Job(this.nextId++, plugin, request.program, request.args, options.surviveReload, options.keepOutput, runner, warn, this.clock)
    this.jobs.set(job.id, job)
    job.start(request)
    return job
  }

  /** The plugin's job `id`, or undefined if there's none (or it's another plugin's). */
  get(plugin: string, id: number) {
    this.prune()
    const job = this.jobs.get(id)
    return job?.plugin === plugin ? job : undefined
  }

  of(plugin: string) {
    this.prune()
    return [...this.jobs.values()].filter((job) => job.plugin === plugin)
  }

  /**
   * Stop all of a plugin's programs, those that survive reloads too: it was turned off
   * or removed, or safe mode started (loader.ts).
   */
  cancelAll(plugin: string) {
    for (const job of this.jobs.values()) if (job.plugin === plugin && !job.exit) job.cancel().catch(() => {})
  }

  /** Forget ended jobs after `KEEP_ENDED_MS`, and all but the last `MAX_ENDED` of a plugin's. */
  private prune() {
    const now = this.clock()
    const ended = new Map<string, Job[]>()
    for (const job of this.jobs.values()) {
      if (!job.exit) continue
      if (now - job.endedAt > KEEP_ENDED_MS) this.jobs.delete(job.id)
      else ended.set(job.plugin, [...(ended.get(job.plugin) ?? []), job])
    }
    for (const list of ended.values()) for (const job of list.slice(0, -MAX_ENDED)) this.jobs.delete(job.id)
  }
}

/** The window's one list: it outlives plugin reloads, not a reload of the window. */
export const programJobs = new ProgramJobs()

/** `timeoutMs` as the runner takes it: null for no limit, capped at 24 hours. */
export function spawnTimeout(value: unknown): number | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'number' || !(value > 0)) throw new TypeError('api.programs.spawn: timeoutMs must be a number over 0')
  return Math.min(Math.ceil(value), MAX_SPAWN_TIMEOUT_MS)
}

/** What `createSpawnApi` needs from host.ts. */
export interface SpawnHost {
  plugin: string
  runner: ProgramRunner
  /** Throws unless the plugin may run `program` ("run:<program>"; built-ins may run any). */
  checkProgram(call: string, program: string): void
  /** A `cwd` the plugin gave, made absolute and checked to be the open folder or inside it. */
  folder(path: string): string
  /** host.ts's `register`: undone when this load of the plugin unloads. */
  register(make: () => Disposable): Disposable
  /** Wraps a plugin's callback so its errors are logged under the plugin. */
  guard<A extends unknown[]>(what: string, fn: (...args: A) => unknown): (...args: A) => void
  warn(message: string): void
  /** This load of the plugin has been unloaded. */
  gone(): boolean
}

const nothing: Disposable = { dispose: () => {} }

/** `spawn`, `attach` and `list` for one load of a plugin. */
export function createSpawnApi(host: SpawnHost, jobs: ProgramJobs = programJobs): Pick<ProgramsApi, 'spawn' | 'attach' | 'list'> {
  /** Removers for the listeners this load added, by job; unloading calls them all. */
  const listening = new Map<Job, Set<() => void>>()
  /** This load's jobs that end with it (not `surviveReload`). */
  const ending = new Set<Job>()
  let held = false

  /** Have the plugin's unload remove this load's listeners and stop its jobs (once). */
  function hold() {
    if (held) return
    held = true
    host.register(() => ({
      dispose() {
        // Listeners first, so the old code doesn't hear its own programs being stopped.
        for (const removers of listening.values()) for (const remove of [...removers]) remove()
        listening.clear()
        for (const job of ending) job.cancel().catch(() => {})
        ending.clear()
      },
    }))
  }

  function listen<T>(job: Job, add: (listener: Listener<T>) => () => void, what: string, listener: Listener<T>): Disposable {
    if (host.gone()) return nothing
    if (typeof listener !== 'function') throw new TypeError(`api.programs: ${what} must be a function`)
    const off = add(host.guard(what, listener))
    let removers = listening.get(job)
    if (!removers) {
      const mine = new Set<() => void>()
      listening.set(job, mine)
      // Once it has ended and told its listeners, there's nothing left to remove.
      job.whenEnded(() => queueMicrotask(() => listening.get(job) === mine && listening.delete(job)))
      removers = mine
    }
    const remove = () => {
      off()
      removers.delete(remove)
    }
    removers.add(remove)
    return { dispose: remove }
  }

  function handle(job: Job): ProgramJob {
    hold()
    return Object.freeze({
      id: job.id,
      program: job.program,
      args: [...job.args],
      get pid() {
        return job.pid
      },
      get running() {
        return job.exit === null
      },
      onOutput: (listener: Listener<ProgramOutput>) => listen(job, (fn) => job.onOutput(fn), 'an onOutput listener', listener),
      onExit: (listener: Listener<ProgramExit>) => listen(job, (fn) => job.onExit(fn), 'an onExit listener', listener),
      recent: () => job.recent(),
      write: (data: Uint8Array | string) => job.write(data),
      closeStdin: () => job.closeStdin(),
      cancel: () => job.cancel(),
      done: job.done,
    })
  }

  return {
    spawn(program, args = [], options = {}) {
      if (host.gone()) throw new Error('api.programs.spawn: the plugin has been unloaded')
      host.checkProgram('spawn', program)
      if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) throw new TypeError('api.programs.spawn: args must be a list of strings')
      if (!host.runner.spawn) throw new Error("api.programs.spawn: programs can't be spawned here")
      if (options.stdin !== undefined && options.stdin !== 'open') throw new TypeError("api.programs.spawn: stdin can only be 'open'")
      if (options.stdin === 'open' && options.input !== undefined) throw new TypeError("api.programs.spawn: stdin 'open' and input can't both be given")
      // The input is held by this load of the plugin's code, so a program waiting on it can't outlive a reload.
      if (options.stdin === 'open' && options.surviveReload) throw new TypeError("api.programs.spawn: a program with an open stdin can't surviveReload")
      if (options.bundledNode && program !== 'node') throw new TypeError("api.programs.spawn: bundledNode only runs 'node'")
      const request: SpawnRequest = {
        program,
        args: [...args],
        cwd: options.cwd === undefined ? null : host.folder(options.cwd),
        input: options.input ?? null,
        timeoutMs: spawnTimeout(options.timeoutMs),
        ...(options.stdin === 'open' ? { stdin: 'open' as const } : {}),
        ...(options.bundledNode ? { bundledNode: true } : {}),
        ...(options.bytes ? { bytes: true } : {}),
      }
      hold()
      const job = jobs.start(host.plugin, request, { surviveReload: options.surviveReload === true, keepOutput: options.keepOutput !== false && !options.bytes }, host.runner, host.warn)
      if (!job.surviveReload) {
        ending.add(job)
        job.whenEnded(() => ending.delete(job))
      }
      return handle(job)
    },
    attach(id) {
      const job = host.gone() ? undefined : jobs.get(host.plugin, id)
      return job ? handle(job) : null
    },
    list: () => jobs.of(host.plugin).map((job) => job.info()),
  }
}
