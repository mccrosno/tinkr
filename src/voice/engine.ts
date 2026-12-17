// The page's side of the speech worker: load a model, then read audio one request at a time.
import type { Recognizer } from './dictation'
import { downloadPercent } from './models'
import type { FromWorker, ToWorker } from './workerProtocol'

/** The part of a Worker this needs, so a test can stand in for it. */
export interface WorkerLike {
  postMessage(message: ToWorker, transfer?: Transferable[]): void
  terminate(): void
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null
  onerror: ((e: ErrorEvent) => void) | null
}

const startWorker = (): WorkerLike => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike

export class SpeechEngine implements Recognizer {
  private worker: WorkerLike | null = null
  private next = 1
  private pending = new Map<number, { resolve: (text: string) => void; reject: (e: Error) => void }>()
  private files = new Map<string, { loaded: number; total: number }>()
  private loading: { resolve: (threads: number) => void; reject: (e: Error) => void; progress?: (percent: number) => void } | null = null
  /** The threads the model runs on, once loaded. */
  threads = 0

  constructor(private readonly spawn: () => WorkerLike = startWorker) {}

  /** Start the worker and load the model; resolves with the number of threads it will use. `progress` gets 0..100 while downloading. */
  load(repo: string, progress?: (percent: number) => void): Promise<number> {
    this.dispose()
    const worker = (this.worker = this.spawn())
    worker.onmessage = (e) => this.onMessage(e.data)
    worker.onerror = (e) => this.fail(new Error(e.message || 'The speech worker stopped.'))
    return new Promise<number>((resolve, reject) => {
      this.loading = { resolve, reject, progress }
      worker.postMessage({ type: 'load', repo })
    })
  }

  transcribe(audio: Float32Array): Promise<string> {
    const worker = this.worker
    if (!worker) return Promise.reject(new Error('The speech model is not loaded.'))
    const id = this.next++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      // The audio is copied by the caller's join(), so handing it over loses nothing.
      worker.postMessage({ type: 'transcribe', id, audio }, [audio.buffer])
    })
  }

  /** Stop the worker and free the model. Anything waiting is rejected. */
  dispose(): void {
    this.worker?.terminate()
    this.worker = null
    this.threads = 0
    this.files.clear()
    this.fail(new Error('The speech model was closed.'))
  }

  get loaded(): boolean {
    return this.worker !== null && this.threads > 0
  }

  private onMessage(m: FromWorker): void {
    if (m.type === 'progress') {
      this.files.set(m.file, { loaded: m.loaded, total: m.total })
      this.loading?.progress?.(downloadPercent(this.files))
    } else if (m.type === 'ready') {
      this.threads = m.threads
      this.loading?.resolve(m.threads)
      this.loading = null
    } else if (m.type === 'result') {
      this.pending.get(m.id)?.resolve(m.text)
      this.pending.delete(m.id)
    } else if (m.id !== undefined) {
      this.pending.get(m.id)?.reject(new Error(m.message))
      this.pending.delete(m.id)
    } else {
      this.fail(new Error(m.message))
    }
  }

  private fail(error: Error): void {
    this.loading?.reject(error)
    this.loading = null
    for (const p of this.pending.values()) p.reject(error)
    this.pending.clear()
  }
}
