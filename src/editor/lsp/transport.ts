// Connects a language server that a plugin (or Tinkr's own built-in) started with `api.programs.spawn` to the client. The program is
// spawned with `stdin: 'open'` and `bytes: true`: what we write goes to its input as bytes, and what it prints comes back as bytes,
// because the protocol counts message lengths in bytes (see framing.ts).

import type { ProgramJob } from '../../plugins/api'
import type { LspTransport } from './connection'

/** The spawn options every language server needs; a plugin passes these (plus its own `cwd`, `bundledNode`...) to `api.programs.spawn`. */
export const SERVER_SPAWN_OPTIONS = { stdin: 'open', bytes: true, keepOutput: false } as const

export function jobTransport(job: ProgramJob): LspTransport {
  const decoder = new TextDecoder()
  return {
    write: (bytes) => job.write(bytes),
    onBytes(listener) {
      job.onOutput((chunk) => {
        if (chunk.stream === 'stdout' && chunk.bytes) listener(chunk.bytes)
      })
    },
    onLog(listener) {
      // What a server prints to its error output is for people: its own log.
      job.onOutput((chunk) => {
        if (chunk.stream === 'stderr' && chunk.bytes) listener(decoder.decode(chunk.bytes, { stream: true }))
      })
    },
    onClose(listener) {
      job.onExit((exit) => listener({ code: exit.code, ...(exit.error ? { error: exit.error } : {}) }))
    },
    stop: () => job.cancel(),
  }
}
