// The messages between the page and the speech worker (worker.ts), kept in one place.

export type ToWorker =
  | { type: 'load'; repo: string }
  /** `audio` is mono, 16 kHz; it is handed over, not copied. */
  | { type: 'transcribe'; id: number; audio: Float32Array }

export type FromWorker =
  /** Part of the model download: one file's progress. */
  | { type: 'progress'; file: string; loaded: number; total: number }
  | { type: 'ready'; threads: number }
  | { type: 'result'; id: number; text: string }
  /** `id` is set when a particular reading failed; without it, loading failed. */
  | { type: 'error'; id?: number; message: string }
