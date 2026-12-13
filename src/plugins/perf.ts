// `api.perf`: a cheap way for a plugin author (or Claude) to see what a piece of a
// plugin costs. `measure(label, fn)` times a call (an async one until it settles) and
// keeps count, total, max and the last 50 durations per label; `plugin_status` lists them.
//
// Cost when nobody looks: two `performance.now()` calls and a few additions per measured
// call. Nothing runs on a timer, and a plugin's numbers are dropped when it unloads.

export interface PerfEntry {
  label: string
  calls: number
  totalMs: number
  maxMs: number
  lastMs: number
  /** The 95th percentile of the last (up to) 50 calls. */
  p95Ms: number
}

const RECENT = 50
/** More labels than this from one plugin is a bug (a label made from data): the extra ones are pooled. */
const MAX_LABELS = 100
/** One call slower than this is worth a Console line, once per label. */
export const SLOW_MS = 200

class Stat {
  calls = 0
  totalMs = 0
  maxMs = 0
  lastMs = 0
  recent: number[] = []
  warned = false
  add(ms: number) {
    this.calls++
    this.totalMs += ms
    if (ms > this.maxMs) this.maxMs = ms
    this.lastMs = ms
    if (this.recent.length >= RECENT) this.recent.shift()
    this.recent.push(ms)
  }
  p95() {
    const sorted = [...this.recent].sort((a, b) => a - b)
    return sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]! : 0
  }
}

const byPlugin = new Map<string, Map<string, Stat>>()

export type Clock = () => number
const realClock: Clock = () => performance.now()

function statFor(plugin: string, label: string): Stat {
  let labels = byPlugin.get(plugin)
  if (!labels) byPlugin.set(plugin, (labels = new Map()))
  const key = labels.size >= MAX_LABELS && !labels.has(label) ? '(other labels)' : label
  let stat = labels.get(key)
  if (!stat) labels.set(key, (stat = new Stat()))
  return stat
}

/** The perf API of one plugin. `warn` puts a line in its Console; `isDisposed` stops recording after unload. */
export function createPerf(plugin: string, warn: (message: string) => void, isDisposed: () => boolean, clock: Clock = realClock) {
  function record(label: string, ms: number) {
    if (isDisposed()) return
    const stat = statFor(plugin, label)
    stat.add(ms)
    if (ms > SLOW_MS && !stat.warned) {
      stat.warned = true
      warn(`"${label}" took ${ms.toFixed(0)} ms (more than ${SLOW_MS} ms); it blocks the window while it runs. This is said once per label; see plugin_status for the numbers.`)
    }
  }
  function checkLabel(label: unknown): asserts label is string {
    if (typeof label !== 'string' || !label || label.length > 80) throw new Error('perf: the label is a short text (80 characters at most)')
  }
  return {
    measure<T>(label: string, fn: () => T): T {
      checkLabel(label)
      const start = clock()
      let result: T
      try {
        result = fn()
      } catch (e) {
        record(label, clock() - start)
        throw e
      }
      if (result instanceof Promise) {
        // An async call is timed until it settles (its wall time, not the time the window was blocked).
        const done = () => record(label, clock() - start)
        result.then(done, done)
      } else record(label, clock() - start)
      return result
    },
    /** For code that can't be wrapped: `const stop = perf.start('draw'); …; stop()`. */
    start(label: string): () => void {
      checkLabel(label)
      const start = clock()
      let stopped = false
      return () => {
        if (stopped) return
        stopped = true
        record(label, clock() - start)
      }
    },
    report(): PerfEntry[] {
      return perfOf(plugin)
    },
  }
}

/**
 * Host-side recording, for Tinkr's own measurements (a panel's mount or render time, the
 * page watcher's update) under the same labels and the same `plugin_status` lines as a
 * plugin's `api.perf`. Use `panel:<id>` for a panel and `tinkr:<what>` for the host.
 * A plugin's own labels never start with those, so they can't be mistaken for each other.
 */
export function recordPerf(plugin: string, label: string, ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return
  statFor(plugin, label).add(ms)
}

/** What a plugin has measured, slowest total first. */
export function perfOf(plugin: string): PerfEntry[] {
  return [...(byPlugin.get(plugin) ?? [])]
    .map(([label, s]) => ({ label, calls: s.calls, totalMs: s.totalMs, maxMs: s.maxMs, lastMs: s.lastMs, p95Ms: s.p95() }))
    .sort((a, b) => b.totalMs - a.totalMs)
}

export function forgetPerf(plugin: string) {
  byPlugin.delete(plugin)
}

/** Lines for `plugin_status`: "label: 120 calls, avg 0.4 ms, p95 1.2 ms, max 9 ms". */
export function perfLines(plugin: string): string[] {
  const entries = perfOf(plugin)
  if (!entries.length) return []
  const fmt = (n: number) => (n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1) : n.toFixed(2))
  return [
    'Measured with api.perf (slowest total first):',
    ...entries.slice(0, 15).map((e) => `  ${e.label}: ${e.calls} calls, avg ${fmt(e.totalMs / e.calls)} ms, p95 ${fmt(e.p95Ms)} ms, max ${fmt(e.maxMs)} ms`),
    ...(entries.length > 15 ? [`  (${entries.length - 15} more labels)`] : []),
  ]
}
