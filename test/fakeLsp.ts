// A language server for tests: records what the client sends, and sends back what a test says. It stands where the real process stands
// (LspTransport), so the connection, document sync and manager are tested without starting anything.

import { LspConnection, type LspTransport } from '../src/editor/lsp/connection'
import { encodeMessage, MessageReader } from '../src/editor/lsp/framing'

export type Message = Record<string, any>

export class FakeServer implements LspTransport {
  /** Everything the client sent, in order. */
  received: Message[] = []
  stopped = false
  private readonly reader = new MessageReader()
  private bytesListeners: ((b: Uint8Array) => void)[] = []
  private logListeners: ((t: string) => void)[] = []
  private closeListeners: ((i: { code: number | null; error?: string }) => void)[] = []
  /** Answers to requests, by method: a value, or a function of the params. Without one, a request is left unanswered. */
  answers = new Map<string, unknown | ((params: any) => unknown)>()
  /** Called with each message as it arrives (after it is recorded). */
  onMessage: (message: Message) => void = () => {}

  async write(bytes: Uint8Array) {
    for (const message of this.reader.push(bytes) as Message[]) {
      this.received.push(message)
      if (message.id !== undefined && message.method && this.answers.has(message.method)) {
        const answer = this.answers.get(message.method)
        const result = typeof answer === 'function' ? (answer as (p: unknown) => unknown)(message.params) : answer
        this.reply(message.id, result)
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
  reply(id: number | string, result: unknown) { this.send({ jsonrpc: '2.0', id, result }) }
  fail(id: number | string, code: number, message: string) { this.send({ jsonrpc: '2.0', id, error: { code, message } }) }
  notify(method: string, params?: unknown) { this.send({ jsonrpc: '2.0', method, params }) }
  request(id: number | string, method: string, params?: unknown) { this.send({ jsonrpc: '2.0', id, method, params }) }
  log(text: string) { this.logListeners.forEach((l) => l(text)) }
  close(code: number | null, error?: string) { this.closeListeners.forEach((l) => l({ code, error })) }

  /** What the client sent for `method`, in order. */
  sent(method: string) { return this.received.filter((m) => m.method === method) }
}

export const connect = (server = new FakeServer(), log: (line: string) => void = () => {}) => ({ server, connection: new LspConnection(server, { timeoutMs: 200, log }) })

/** Lets pending promises and the connection's write queue run. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
