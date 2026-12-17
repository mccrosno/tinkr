// A debug adapter for tests: it stands where the real process stands (a `DapTransport`), records the requests the client sends, and answers
// them as a test says. Unlike the real ones it never starts anything, so the connection and the session on top of it run without a program.

import { DapConnection, type DapTransport } from '../src/debug/dap'
import { encodeMessage, MessageReader } from '../src/editor/lsp/framing'

export type Message = Record<string, any>

export class FakeAdapter implements DapTransport {
  /** Everything the client sent, in order. */
  received: Message[] = []
  stopped = false
  private readonly reader = new MessageReader()
  private bytesListeners: ((b: Uint8Array) => void)[] = []
  private logListeners: ((t: string) => void)[] = []
  private closeListeners: ((i: { code: number | null; error?: string }) => void)[] = []
  private seq = 1000
  /**
   * What each command answers: a body, or a function of the arguments (return `{ error: 'text' }` to fail). A command without an answer is
   * answered with an empty body, so a session can run its whole start without a test spelling every step out.
   */
  answers = new Map<string, unknown | ((args: any, message: Message) => unknown)>()
  /** Called with each message as it arrives, after it is recorded and answered. */
  onMessage: (message: Message) => void = () => {}
  /** Commands that are not answered at all (to test time limits and what happens when the adapter goes away mid-request). */
  silent = new Set<string>()

  async write(bytes: Uint8Array) {
    for (const message of this.reader.push(bytes) as Message[]) {
      this.received.push(message)
      if (message.type === 'request' && !this.silent.has(message.command)) {
        const answer = this.answers.get(message.command)
        const body = typeof answer === 'function' ? (answer as (a: unknown, m: Message) => unknown)(message.arguments, message) : answer
        if (body && typeof body === 'object' && 'error' in body && Object.keys(body).length === 1) this.fail(message, String((body as { error: unknown }).error))
        else this.respond(message, body ?? {})
      }
      this.onMessage(message)
    }
  }
  onBytes(listener: (b: Uint8Array) => void) { this.bytesListeners.push(listener) }
  onLog(listener: (t: string) => void) { this.logListeners.push(listener) }
  onClose(listener: (i: { code: number | null; error?: string }) => void) { this.closeListeners.push(listener) }
  async stop() {
    this.stopped = true
    this.close(null)
  }

  /** Sends a message to the client, cut into pieces of `pieceSize` bytes if given (to try split reads). */
  send(message: unknown, pieceSize = 0) {
    const bytes = encodeMessage(message)
    if (!pieceSize) return this.bytesListeners.forEach((l) => l(bytes))
    for (let at = 0; at < bytes.length; at += pieceSize) this.bytesListeners.forEach((l) => l(bytes.slice(at, at + pieceSize)))
  }
  respond(request: Message, body: unknown = {}) { this.send({ seq: this.seq++, type: 'response', request_seq: request.seq, command: request.command, success: true, body }) }
  fail(request: Message, message: string, error?: { format: string; variables?: Record<string, string> }) {
    this.send({ seq: this.seq++, type: 'response', request_seq: request.seq, command: request.command, success: false, message, ...(error ? { body: { error: { id: 1, ...error } } } : {}) })
  }
  event(event: string, body?: unknown) { this.send({ seq: this.seq++, type: 'event', event, ...(body === undefined ? {} : { body }) }) }
  /** The adapter asks the client for something (`runInTerminal`, `startDebugging`). */
  ask(command: string, args?: unknown) {
    const seq = this.seq++
    this.send({ seq, type: 'request', command, ...(args === undefined ? {} : { arguments: args }) })
    return seq
  }
  log(text: string) { this.logListeners.forEach((l) => l(text)) }
  close(code: number | null, error?: string) { this.closeListeners.forEach((l) => l({ code, error })) }

  /** The requests the client sent for `command`, in order. */
  sent(command: string) { return this.received.filter((m) => m.type === 'request' && m.command === command) }
  /** What the client answered to the adapter's own requests. */
  answersSent() { return this.received.filter((m) => m.type === 'response') }
}

export const connectDap = (adapter = new FakeAdapter(), log: (line: string) => void = () => {}) => ({ adapter, dap: new DapConnection(adapter, { timeoutMs: 200, log }) })

/** Lets pending promises and the connection's write queue run. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
