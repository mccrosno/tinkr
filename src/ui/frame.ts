// The one animation loop behind every `overlay.onFrame`: it runs only while someone is
// listening, never hands out a big time step, and drops a listener that keeps failing.
// The browser stops calling it while the window is hidden.

/** `requestAnimationFrame` and a millisecond clock (tests pass their own). */
export interface FrameClock {
  request(callback: (time: number) => void): number
  cancel(id: number): void
  now(): number
}

export const browserClock: FrameClock = {
  request: (callback) => requestAnimationFrame(callback),
  cancel: (id) => cancelAnimationFrame(id),
  now: () => performance.now(),
}

/** How a listener has been doing, for the report Claude reads (see inspectPage.ts). */
export interface FrameStats {
  /** Frames it has run in, failed ones included. */
  frames: number
  /** Time spent in the frames that didn't fail, in milliseconds. */
  totalMs: number
  worstMs: number
  failures: number
  lastError: string | null
  /** It failed too often and isn't called any more. */
  stopped: boolean
}

export const newStats = (): FrameStats => ({ frames: 0, totalMs: 0, worstMs: 0, failures: 0, lastError: null, stopped: false })

export interface FrameListener {
  /** Kept up to date by the loop, if given. */
  stats?: FrameStats
  /** Asked before each frame: false skips it. */
  active(): boolean
  run(deltaSeconds: number): void
  /** `run` threw; `stopped` once it has done so too often and won't be called again. */
  failed(error: unknown, stopped: boolean): void
  /** `run` has been taking long (told once). */
  slow(milliseconds: number): void
}

export const MAX_DELTA = 0.1
const MAX_FAILURES = 5
const SLOW_MS = 12
const SLOW_FRAMES = 30

export class FrameLoop {
  private listeners = new Map<FrameListener, { failures: number; slow: number }>()
  private pending: number | null = null
  private last: number | null = null

  constructor(private clock: FrameClock = browserClock) {}

  add(listener: FrameListener) {
    this.listeners.set(listener, { failures: 0, slow: 0 })
    this.schedule()
    return () => {
      this.listeners.delete(listener)
      if (!this.listeners.size) this.stop()
    }
  }

  private schedule() {
    this.pending ??= this.clock.request((time) => this.frame(time))
  }

  private stop() {
    if (this.pending !== null) this.clock.cancel(this.pending)
    this.pending = null
    this.last = null
  }

  private frame(time: number) {
    this.pending = null
    const delta = this.last === null ? 0 : Math.min(Math.max(time - this.last, 0) / 1000, MAX_DELTA)
    this.last = time
    // A copy: a listener may add or remove listeners.
    for (const [listener, count] of [...this.listeners]) {
      if (!this.listeners.has(listener) || !listener.active()) continue
      const began = this.clock.now()
      const { stats } = listener
      if (stats) stats.frames++
      try {
        listener.run(delta)
        count.failures = 0
      } catch (e) {
        const stopped = ++count.failures >= MAX_FAILURES
        if (stopped) this.listeners.delete(listener)
        if (stats) {
          stats.failures++
          stats.lastError = e instanceof Error ? e.message : String(e)
          stats.stopped = stopped
        }
        // Report the first and the last, not sixty a second.
        if (stopped || count.failures === 1) listener.failed(e, stopped)
        continue
      }
      const took = this.clock.now() - began
      if (stats) {
        stats.totalMs += took
        stats.worstMs = Math.max(stats.worstMs, took)
      }
      if (took > SLOW_MS && ++count.slow === SLOW_FRAMES) listener.slow(took)
    }
    if (this.listeners.size) this.schedule()
    else this.stop()
  }
}
