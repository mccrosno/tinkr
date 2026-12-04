// The Agent Client Protocol's wire format: JSON-RPC 2.0, one message per line over an
// agent's stdin and stdout. Both sides make requests: Tinkr asks the agent to run a
// prompt, and meanwhile the agent asks Tinkr for permission.

/** The two directions of a running agent (tests fake it). */
export interface Transport {
  write(line: string): void
  /** The agent's output, in chunks as they arrive. */
  output: AsyncIterable<string>
  kill(): void
}

export interface Handlers {
  /** A message that needs no answer, such as `session/update`. */
  notification(method: string, params: any): void
  /** A request from the agent; the returned value is the answer, a throw the error. */
  request(method: string, params: any): Promise<unknown>
}

export class Connection {
  private nextId = 0
  private waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  private ended: Error | null = null

  constructor(
    private transport: Transport,
    private handlers: Handlers,
  ) {
    void this.read()
  }

  private async read() {
    let buffer = ''
    let why = 'the agent stopped'
    try {
      for await (const chunk of this.transport.output) {
        buffer += chunk
        let nl: number
        while ((nl = buffer.indexOf('\n')) >= 0) {
          this.line(buffer.slice(0, nl))
          buffer = buffer.slice(nl + 1)
        }
      }
    } catch (e) {
      why = e instanceof Error ? e.message : String(e)
    }
    this.ended = new Error(why)
    for (const w of this.waiting.values()) w.reject(this.ended)
    this.waiting.clear()
  }

  private line(line: string) {
    let m: any
    try {
      m = JSON.parse(line)
    } catch {
      return // agents may print other things to stdout
    }
    if (!m || typeof m !== 'object') return
    if (typeof m.method === 'string') {
      if (m.id === undefined) return this.handlers.notification(m.method, m.params)
      void this.handlers.request(m.method, m.params).then(
        (result) => this.send({ id: m.id, result }),
        (e) => this.send({ id: m.id, error: { code: -32601, message: e instanceof Error ? e.message : String(e) } }),
      )
      return
    }
    const w = this.waiting.get(m.id)
    if (!w) return
    this.waiting.delete(m.id)
    if (m.error) w.reject(new Error(m.error.data?.message ?? m.error.message ?? 'the agent reported an error'))
    else w.resolve(m.result)
  }

  private send(message: object) {
    try {
      this.transport.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
    } catch {
      // The agent is gone; `read` rejects whatever was waiting.
    }
  }

  request<T = any>(method: string, params: unknown): Promise<T> {
    if (this.ended) return Promise.reject(this.ended)
    const id = ++this.nextId
    const answer = new Promise<T>((resolve, reject) => this.waiting.set(id, { resolve, reject }))
    this.send({ id, method, params })
    return answer
  }

  notify(method: string, params: unknown) {
    this.send({ method, params })
  }

  close() {
    this.transport.kill()
  }
}
