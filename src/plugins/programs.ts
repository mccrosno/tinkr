// Running programs for plugins (`api.programs`). The work is done in Rust
// (src-tauri/src/programs.rs); host.ts takes a `ProgramRunner` so tests can fake it.
// Spawned programs (since 3.0.0) are kept in programJobs.ts.

import { host, openStream } from '../host'
import type { ProgramResult } from './api'

export interface ProgramRequest {
  program: string
  args: string[]
  /** Absolute folder to run in; null = the home folder. */
  cwd: string | null
  /** Text for the program's input, or null. */
  input: string | null
  timeoutMs: number
  /** Variables added to the program's environment (Tinkr's own use; not part of the plugin API). */
  env?: Record<string, string>
}

/** A program to start in the background (`api.programs.spawn`). */
export interface SpawnRequest {
  program: string
  args: string[]
  /** Absolute folder to run in; null = the home folder. */
  cwd: string | null
  /** Text for the program's input, or null. */
  input: string | null
  /** Stop it after this long; null = no limit (Rust caps it at 24 hours). */
  timeoutMs: number | null
  /** As for `ProgramRequest`: Tinkr's own use, not plugins'. */
  env?: Record<string, string>
  /** Keep the input open for `write` (since 3.4.0). */
  stdin?: 'open'
  /** Run `node` with the Node inside Tinkr (since 3.4.0). */
  bundledNode?: boolean
  /** Hand output over as bytes (`bytes`, no `text`) instead of decoding it (since 3.4.0). Decided here; the main process never sees it. */
  bytes?: boolean
}

/** How a spawned program ended, as Rust says it (`Exit` in programs.rs). */
export interface SpawnExit {
  code: number | null
  signal: string | null
  cancelled: boolean
  timedOut: boolean
}

/** What a spawned program sends: decoded output, then its exit, last. */
export type SpawnEvent = { type: 'output'; stream: 'stdout' | 'stderr'; text: string; bytes?: Uint8Array } | ({ type: 'exit' } & SpawnExit)

export interface SpawnedProgram {
  /** Rust's id for it, for `cancel`. */
  id: number
  pid: number | null
}

export interface ProgramRunner {
  (request: ProgramRequest): Promise<ProgramResult>
  /**
   * Start a program and hand what it prints to `onEvent` as it comes; an `exit` event
   * comes last. Resolves once it has started; rejects if it couldn't. Left out where
   * programs can't be spawned (most tests).
   */
  spawn?(request: SpawnRequest, onEvent: (event: SpawnEvent) => void): Promise<SpawnedProgram>
  /** Stop a spawned program and everything it started. Resolves once they've ended. */
  cancel?(id: number): Promise<void>
  /** Send bytes or text to the input of a program started with `stdin: 'open'`. Resolves once they're written. */
  write?(id: number, data: Uint8Array | string): Promise<void>
  /** End the input of a program started with `stdin: 'open'`. */
  closeStdin?(id: number): Promise<void>
}

/** A Rust `Err(String)` arrives as a bare string; plugins expect an Error. */
async function rustCall<T>(call: () => Promise<T>) {
  try {
    return await call()
  } catch (e) {
    throw new Error(String(e))
  }
}

export const hostRunner: ProgramRunner = Object.assign((request: ProgramRequest) => rustCall(() => host.program.run({ ...request })), {
  spawn(request: SpawnRequest, onEvent: (event: SpawnEvent) => void) {
    // One stream per program: batches of output as bytes, then the exit as an
    // object (in that order; a stream keeps its order). It is opened before the
    // program starts, so nothing it prints first is missed, and closed after the exit.
    const { bytes, ...hostRequest } = request
    const decode = spawnDecoder(onEvent, { bytes })
    const stream = openStream('program', (message) => {
      if (ArrayBuffer.isView(message)) {
        decode(message.buffer.slice(message.byteOffset, message.byteOffset + message.byteLength) as ArrayBuffer)
        return
      }
      decode(message as SpawnExit)
      stream.close()
    })
    return rustCall(() => host.program.spawn({ ...hostRequest, stream: stream.id })).catch((e) => {
      stream.close()
      throw e
    })
  },
  cancel: (id: number) => rustCall(() => host.program.cancel({ id })),
  write: (id: number, data: Uint8Array | string) => rustCall(() => host.program.write({ id, data })),
  closeStdin: (id: number) => rustCall(() => host.program.closeStdin({ id })),
})

/** Which output a run in a batch came from (`STDOUT` and `STDERR` in programs.rs). */
const STREAMS: Record<number, 'stdout' | 'stderr'> = { 1: 'stdout', 2: 'stderr' }

/**
 * The runs in one batch of output: `[stream, length (4 bytes, little-endian), bytes]`,
 * repeated. A run cut short (which Rust never sends) keeps what's there.
 */
export function readRuns(batch: ArrayBuffer) {
  const view = new DataView(batch)
  const runs: { stream: 'stdout' | 'stderr'; bytes: Uint8Array }[] = []
  for (let at = 0; at + 5 <= batch.byteLength; ) {
    const stream = STREAMS[view.getUint8(at)] ?? 'stdout'
    const length = view.getUint32(at + 1, true)
    const start = at + 5
    runs.push({ stream, bytes: new Uint8Array(batch, start, Math.min(length, batch.byteLength - start)) })
    at = start + length
  }
  return runs
}

/**
 * Turns a spawned program's channel messages into events. Each output has its own
 * decoder in streaming mode, so a character whose bytes are split between two batches
 * comes out whole; the exit lets out anything still held (a cut-off character becomes �).
 */
export function spawnDecoder(onEvent: (event: SpawnEvent) => void, options: { bytes?: boolean } = {}) {
  const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() }
  return (message: ArrayBuffer | SpawnExit) => {
    if (message instanceof ArrayBuffer) {
      for (const { stream, bytes } of readRuns(message)) {
        // Bytes mode (a language server's Content-Length counts bytes): each run as it came, as its own copy, with no text.
        if (options.bytes) {
          if (bytes.length) onEvent({ type: 'output', stream, text: '', bytes: bytes.slice() })
          continue
        }
        const text = decoders[stream].decode(bytes, { stream: true })
        if (text) onEvent({ type: 'output', stream, text })
      }
      return
    }
    for (const stream of ['stdout', 'stderr'] as const) {
      const text = decoders[stream].decode()
      if (text) onEvent({ type: 'output', stream, text })
    }
    onEvent({ type: 'exit', code: message.code ?? null, signal: message.signal ?? null, cancelled: !!message.cancelled, timedOut: !!message.timedOut })
  }
}
