// One conversation with one debug adapter, over the Debug Adapter Protocol. It is framed like the Language Server Protocol
// (`Content-Length` headers, see editor/lsp/framing.ts) but the messages are not JSON-RPC: every message has a `seq`, a request
// is answered by a response naming its `request_seq`, and the adapter sends events. The adapter may also send requests to us
// (`runInTerminal`, `startDebugging`).
//
// This file knows nothing about the editor or about which adapter it is: `session.ts` builds the debugging on top of it.

import { encodeMessage, MessageReader } from '../editor/lsp/framing'
import type { LspTransport } from '../editor/lsp/connection'

/** A debug adapter's process, the same shape as a language server's (`jobTransport` in editor/lsp/transport.ts adapts a job to it). */
export type DapTransport = LspTransport

export class DapError extends Error {
  constructor(message: string, readonly command: string, readonly body?: unknown) {
    super(message)
    this.name = 'DapError'
  }
}

interface Pending {
  command: string
  resolve: (body: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | null
}

export interface DapOptions {
  /** How long a request may take. Launching and attaching wait for the program, so this is generous. */
  timeoutMs?: number
  /** Lines for the adapter's log: its own error output and what went wrong between us. */
  log?: (line: string) => void
}

type EventHandler = (body: any) => void
type RequestHandler = (args: any) => unknown | Promise<unknown>

export class DapConnection {
  private readonly reader = new MessageReader()
  private readonly pending = new Map<number, Pending>()
  private readonly eventHandlers = new Map<string, Set<EventHandler>>()
  private readonly requestHandlers = new Map<string, RequestHandler>()
  private readonly closeListeners = new Set<(info: { code: number | null; error?: string }) => void>()
  private seq = 1
  private outgoing: Promise<unknown> = Promise.resolve()
  private ended = false
  /** `disconnect` has been called: the adapter is on its way out. */
  private closing = false
  private readonly timeoutMs: number
  private readonly log: (line: string) => void

  constructor(private readonly transport: DapTransport, options: DapOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 60_000
    this.log = options.log ?? (() => {})
    transport.onBytes((bytes) => this.receive(bytes))
    transport.onLog((text) => {
      for (const line of text.split(/\r?\n/)) if (line.trim()) this.log(line)
    })
    transport.onClose((info) => this.end(info))
  }

  get closed() {
    return this.ended
  }

  /** Once, when the adapter has gone. Pending requests have been rejected by then. */
  onClose(listener: (info: { code: number | null; error?: string }) => void) {
    if (this.ended) queueMicrotask(() => listener({ code: null }))
    else this.closeListeners.add(listener)
  }

  request<T = any>(command: string, args?: unknown, timeoutMs = this.timeoutMs): Promise<T> {
    if (this.ended) return Promise.reject(new DapError(`the debug adapter has stopped (${command})`, command))
    const seq = this.seq++
    return new Promise<T>((resolve, reject) => {
      const entry: Pending = { command, resolve: resolve as (v: unknown) => void, reject, timer: null }
      entry.timer = setTimeout(() => {
        this.pending.delete(seq)
        reject(new DapError(`${command} took longer than ${Math.round(timeoutMs / 1000)} seconds`, command))
      }, timeoutMs)
      this.pending.set(seq, entry)
      this.send({ seq, type: 'request', command, ...(args === undefined ? {} : { arguments: args }) })
    })
  }

  /** Called for each `event` the adapter sends. Returns the way to stop. */
  onEvent(event: string, handler: EventHandler) {
    let set = this.eventHandlers.get(event)
    if (!set) this.eventHandlers.set(event, (set = new Set()))
    set.add(handler)
    return () => void set!.delete(handler)
  }

  /** Answers the adapter's requests to us for `command`. Without a handler the adapter is told it isn't supported. */
  onRequest(command: string, handler: RequestHandler) {
    this.requestHandlers.set(command, handler)
  }

  /** Asks the adapter to end the session, then stops its process if it hasn't gone within `graceMs`. */
  async disconnect(args: { terminateDebuggee?: boolean } = {}, graceMs = 2000): Promise<void> {
    // From here on the adapter is expected to go away, so a write that fails because it already has is not worth reporting.
    this.closing = true
    if (!this.ended) {
      try {
        await this.request('disconnect', args, graceMs)
      } catch {
        // not answering: the process is stopped below
      }
      await new Promise<void>((resolve) => {
        if (this.ended) return resolve()
        const timer = setTimeout(resolve, 300)
        this.closeListeners.add(() => {
          clearTimeout(timer)
          resolve()
        })
      })
    }
    if (!this.ended) await this.transport.stop()
    this.end({ code: null })
  }

  private send(message: Record<string, unknown>) {
    const bytes = encodeMessage(message)
    this.outgoing = this.outgoing.then(() => this.transport.write(bytes)).catch((e) => {
      if (!this.closing && !this.ended) this.log(`couldn't write to the debug adapter: ${String(e)}`)
    })
  }

  private receive(bytes: Uint8Array) {
    const messages = this.reader.push(bytes)
    while (this.reader.problems.length) this.log(`unreadable output from the debug adapter: ${this.reader.problems.shift()}`)
    for (const message of messages) this.dispatch(message as Record<string, any>)
  }

  private dispatch(message: Record<string, any>) {
    switch (message.type) {
      case 'response': {
        const entry = this.pending.get(message.request_seq)
        if (!entry) return
        this.pending.delete(message.request_seq)
        if (entry.timer) clearTimeout(entry.timer)
        if (message.success) entry.resolve(message.body ?? {})
        else entry.reject(new DapError(errorText(message), entry.command, message.body))
        return
      }
      case 'event':
        for (const handler of [...(this.eventHandlers.get(message.event) ?? [])]) this.guard(message.event, () => handler(message.body ?? {}))
        return
      case 'request':
        void this.answer(message)
        return
    }
  }

  private async answer(message: Record<string, any>) {
    const handler = this.requestHandlers.get(message.command)
    const reply = (success: boolean, body?: unknown, error?: string) =>
      this.send({ seq: this.seq++, type: 'response', request_seq: message.seq, command: message.command, success, ...(error ? { message: error } : {}), ...(body === undefined ? {} : { body }) })
    if (!handler) return reply(false, undefined, `Tinkr doesn't handle ${message.command}`)
    try {
      reply(true, (await handler(message.arguments)) ?? {})
    } catch (e) {
      reply(false, undefined, e instanceof Error ? e.message : String(e))
    }
  }

  private guard(what: string, run: () => void) {
    try {
      run()
    } catch (e) {
      this.log(`a handler for ${what} failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  private end(info: { code: number | null; error?: string }) {
    if (this.ended) return
    this.ended = true
    for (const [, entry] of this.pending) {
      if (entry.timer) clearTimeout(entry.timer)
      entry.reject(new DapError(`the debug adapter stopped before answering ${entry.command}`, entry.command))
    }
    this.pending.clear()
    for (const listener of [...this.closeListeners]) this.guard('close', () => listener(info))
    this.closeListeners.clear()
  }
}

/** The adapter's reason for a failed request: its `format` text with the variables filled in, else `message`. */
function errorText(message: Record<string, any>): string {
  const error = message.body?.error as { format?: string; variables?: Record<string, string> } | undefined
  if (error?.format) return error.format.replace(/\{(\w+)\}/g, (whole, name: string) => error.variables?.[name] ?? whole)
  return typeof message.message === 'string' && message.message ? message.message : `${message.command} failed`
}
