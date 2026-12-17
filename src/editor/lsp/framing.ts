// How language servers talk over a pipe (the Language Server Protocol's "base protocol"): each message is a JSON body preceded by
// headers, `Content-Length: <bytes>\r\n\r\n`. The length counts bytes, not characters, which is why Tinkr reads a server's output as
// bytes (`api.programs.spawn(..., { bytes: true })`) and not as text.

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8')
const CR = 13
const LF = 10

/** A message ready to write to a server's input. */
export function encodeMessage(message: unknown): Uint8Array {
  const body = encoder.encode(JSON.stringify(message))
  const head = encoder.encode(`Content-Length: ${body.length}\r\n\r\n`)
  const out = new Uint8Array(head.length + body.length)
  out.set(head, 0)
  out.set(body, head.length)
  return out
}

/** Index of the first "\r\n\r\n" in `bytes`, or -1. */
function headerEnd(bytes: Uint8Array): number {
  for (let i = 0; i + 3 < bytes.length; i++) if (bytes[i] === CR && bytes[i + 1] === LF && bytes[i + 2] === CR && bytes[i + 3] === LF) return i
  return -1
}

/**
 * Cuts a server's output into messages. Output arrives in pieces of any size (half a header, two messages at once, a multi-byte
 * character split in two), so what is left over waits for the next `push`.
 */
export class MessageReader {
  private buffer = new Uint8Array(0)
  /** Output that could not be read as a message (a header without a length, a body that is not JSON), for the log. */
  readonly problems: string[] = []

  /** Adds a piece of output and returns the complete messages it finished, in order. */
  push(chunk: Uint8Array): unknown[] {
    if (chunk.length) {
      const joined = new Uint8Array(this.buffer.length + chunk.length)
      joined.set(this.buffer, 0)
      joined.set(chunk, this.buffer.length)
      this.buffer = joined
    }
    const messages: unknown[] = []
    for (;;) {
      const end = headerEnd(this.buffer)
      if (end < 0) break
      const header = decoder.decode(this.buffer.subarray(0, end))
      const length = /content-length:\s*(\d+)/i.exec(header)?.[1]
      if (length === undefined) {
        // Not a message we can use: drop this header and look for the next one.
        this.problems.push(`header without Content-Length: ${header.slice(0, 80)}`)
        this.buffer = this.buffer.subarray(end + 4)
        continue
      }
      const start = end + 4
      const size = Number(length)
      if (this.buffer.length < start + size) break // the body is still arriving
      const body = this.buffer.subarray(start, start + size)
      this.buffer = this.buffer.subarray(start + size)
      try {
        messages.push(JSON.parse(decoder.decode(body)))
      } catch {
        this.problems.push(`a message that is not JSON: ${decoder.decode(body).slice(0, 80)}`)
      }
    }
    // Let go of the bytes already read, so a long-running server doesn't keep growing the buffer's backing memory.
    if (this.buffer.length === 0) this.buffer = new Uint8Array(0)
    else this.buffer = this.buffer.slice()
    return messages
  }
}
