// One conversation with one language server: JSON-RPC over a transport. Requests wait for their answer (with a time limit and
// cancelling), notifications don't, and the server may send both to us too (`workspace/configuration`, `$/progress`, errors to show...).
// It knows nothing about CodeMirror or about which files exist: documents.ts and manager.ts build on it.

import { encodeMessage, MessageReader } from './framing'

/** What a server process looks like to the client. `api.programs` jobs are adapted to it in transport.ts; tests use a fake. */
export interface LspTransport {
  /** Sends bytes to the server's input; resolves once they are written. Calls are carried out in order. */
  write(bytes: Uint8Array): Promise<void>
  /** Every piece of the server's output, as bytes. */
  onBytes(listener: (bytes: Uint8Array) => void): void
  /** What the server writes to its error output (its own log), as text. */
  onLog(listener: (text: string) => void): void
  /** Once, when the server has ended, however it did. */
  onClose(listener: (info: { code: number | null; error?: string }) => void): void
  /** Stops the server (and what it started). Resolves once it has ended. */
  stop(): Promise<void>
}

export class LspError extends Error {
  constructor(message: string, readonly code: number, readonly data?: unknown) {
    super(message)
    this.name = 'LspError'
  }
}

/** JSON-RPC error codes the client uses. */
export const ErrorCodes = { MethodNotFound: -32601, InternalError: -32603, RequestCancelled: -32800, ContentModified: -32801 } as const

type RequestHandler = (params: unknown) => unknown | Promise<unknown>
type NotificationHandler = (params: unknown) => void

interface Pending {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | null
}

export interface RequestOptions {
  /** How long to wait for the answer. Default: the connection's `timeoutMs`. */
  timeoutMs?: number
  /** Abort to give up on the request; the server is told (`$/cancelRequest`) so it can stop working on it. */
  signal?: AbortSignal
}

export interface ConnectionOptions {
  /** How long a request may take unless it says otherwise. A server that is starting up (tsserver loading a project) is slow, so this is generous. */
  timeoutMs?: number
  /** Lines for the server's log: its own error output and what went wrong between us. */
  log?: (line: string) => void
}

export class LspConnection {
  private readonly reader = new MessageReader()
  private readonly pending = new Map<number, Pending>()
  private readonly requestHandlers = new Map<string, RequestHandler>()
  private readonly notificationHandlers = new Map<string, Set<NotificationHandler>>()
  private nextId = 1
  /** Writes go one after the other. */
  private outgoing: Promise<unknown> = Promise.resolve()
  private ended = false
  private readonly closeListeners = new Set<(info: { code: number | null; error?: string }) => void>()
  private readonly timeoutMs: number
  private readonly log: (line: string) => void

  constructor(private readonly transport: LspTransport, options: ConnectionOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 30_000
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

  /** Called once when the server has gone (it stopped, crashed, or was stopped). Pending requests have been rejected by then. */
  onClose(listener: (info: { code: number | null; error?: string }) => void) {
    if (this.ended) queueMicrotask(() => listener({ code: null }))
    else this.closeListeners.add(listener)
  }

  request<T = unknown>(method: string, params: unknown, options: RequestOptions = {}): Promise<T> {
    if (this.ended) return Promise.reject(new LspError(`the language server has stopped (${method})`, ErrorCodes.InternalError))
    if (options.signal?.aborted) return Promise.reject(new LspError('cancelled', ErrorCodes.RequestCancelled))
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      const entry: Pending = { method, resolve: resolve as (v: unknown) => void, reject, timer: null }
      const ms = options.timeoutMs ?? this.timeoutMs
      entry.timer = setTimeout(() => {
        this.pending.delete(id)
        this.notify('$/cancelRequest', { id })
        reject(new LspError(`${method} took longer than ${Math.round(ms / 1000)} seconds`, ErrorCodes.InternalError))
      }, ms)
      options.signal?.addEventListener(
        'abort',
        () => {
          if (!this.pending.delete(id)) return
          if (entry.timer) clearTimeout(entry.timer)
          this.notify('$/cancelRequest', { id })
          reject(new LspError('cancelled', ErrorCodes.RequestCancelled))
        },
        { once: true },
      )
      this.pending.set(id, entry)
      this.send({ jsonrpc: '2.0', id, method, params })
    })
  }

  notify(method: string, params?: unknown) {
    if (this.ended) return
    this.send({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) })
  }

  /** Answers the server's requests to us for `method`. Without a handler the server is told the method doesn't exist. */
  onRequest(method: string, handler: RequestHandler) {
    this.requestHandlers.set(method, handler)
  }

  onNotification(method: string, handler: NotificationHandler) {
    let set = this.notificationHandlers.get(method)
    if (!set) this.notificationHandlers.set(method, (set = new Set()))
    set.add(handler)
    return () => void set!.delete(handler)
  }

  /** Stops the server: asks it to shut down and exit, and stops the process if it doesn't within `graceMs`. */
  async shutdown(graceMs = 2000): Promise<void> {
    if (!this.ended) {
      try {
        await this.request('shutdown', null, { timeoutMs: graceMs })
        this.notify('exit')
        await this.waitForClose(graceMs) // a server that was asked to exit leaves by itself
      } catch {
        // it is not answering: the process is stopped below
      }
    }
    if (!this.ended) await this.transport.stop()
    this.end({ code: null })
  }

  private waitForClose(ms: number) {
    return new Promise<void>((resolve) => {
      if (this.ended) return resolve()
      const timer = setTimeout(resolve, ms)
      this.closeListeners.add(() => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  private send(message: unknown) {
    const bytes = encodeMessage(message)
    this.outgoing = this.outgoing.then(() => this.transport.write(bytes)).catch((e) => this.log(`couldn't write to the language server: ${String(e)}`))
  }

  private receive(bytes: Uint8Array) {
    const messages = this.reader.push(bytes)
    while (this.reader.problems.length) this.log(`unreadable output from the language server: ${this.reader.problems.shift()}`)
    for (const message of messages) this.dispatch(message as Record<string, unknown>)
  }

  private dispatch(message: Record<string, unknown>) {
    const { id, method } = message
    if (typeof method === 'string') {
      if (id !== undefined && id !== null) void this.answer(id as number | string, method, message.params)
      else for (const handler of [...(this.notificationHandlers.get(method) ?? [])]) this.guard(method, () => handler(message.params))
      return
    }
    // An answer to one of our requests.
    const entry = typeof id === 'number' ? this.pending.get(id) : undefined
    if (!entry) return // already timed out or cancelled
    this.pending.delete(id as number)
    if (entry.timer) clearTimeout(entry.timer)
    const error = message.error as { code?: number; message?: string; data?: unknown } | undefined
    if (error) entry.reject(new LspError(error.message ?? `${entry.method} failed`, error.code ?? ErrorCodes.InternalError, error.data))
    else entry.resolve(message.result ?? null)
  }

  private async answer(id: number | string, method: string, params: unknown) {
    const handler = this.requestHandlers.get(method)
    if (!handler) {
      this.send({ jsonrpc: '2.0', id, error: { code: ErrorCodes.MethodNotFound, message: `Tinkr doesn't handle ${method}` } })
      return
    }
    try {
      const result = await handler(params)
      this.send({ jsonrpc: '2.0', id, result: result ?? null })
    } catch (e) {
      this.send({ jsonrpc: '2.0', id, error: { code: ErrorCodes.InternalError, message: e instanceof Error ? e.message : String(e) } })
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
      entry.reject(new LspError(`the language server stopped before answering ${entry.method}`, ErrorCodes.InternalError))
    }
    this.pending.clear()
    for (const listener of [...this.closeListeners]) this.guard('close', () => listener(info))
    this.closeListeners.clear()
  }
}
