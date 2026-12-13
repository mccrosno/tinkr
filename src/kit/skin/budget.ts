// How long skins take. Every mount and update is timed, per skin and target, so the budgets
// in docs/design/skins-3.1.0.md §5 can be measured in each engine and a skin that stalls the
// window gets out of the way.

/** The proposed budgets, in ms (p95). Measured by the dev hook's bench in each engine. */
export const BUDGETS = {
  compilePer10k: 5,
  mountControl: 0.15,
  patchControl: 0.05,
  mountView: 2,
  patchView: 0.3,
  /** A chat message row (view:message), drawn by Tinkr's own skin. */
  mountRow: 0.5,
  /** A row's VM changing (a reply that was streaming finishing), or being asked again as a token arrives. */
  patchStreamingRow: 0.2,
  structuralCheck: 0.05,
  geometricCheck: 1,
} as const

/** One render-function call slower than this switches its target to the default skin. */
export const HARD_LIMIT_MS = 50
/** A template that takes longer than this to compile is refused. */
export const COMPILE_LIMIT_MS = 50

const KEEP = 200

export type TimingKind = 'mount' | 'update' | 'check'

export interface TimingStats {
  skin: string
  target: string
  kind: TimingKind
  count: number
  p50: number
  p95: number
  max: number
}

/** The clock; tests replace it. */
export let now: () => number = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
export function setClock(clock: () => number) {
  now = clock
}

/** The last calls per skin, target and kind. */
export class SkinTimings {
  private samples = new Map<string, { skin: string; target: string; kind: TimingKind; ms: number[]; at: number }>()

  /** Note one call; says whether it went over the hard limit. */
  record(skin: string, target: string, kind: TimingKind, ms: number): boolean {
    const key = `${skin}\u0000${target}\u0000${kind}`
    let s = this.samples.get(key)
    if (!s) this.samples.set(key, (s = { skin, target, kind, ms: [], at: 0 }))
    if (s.ms.length < KEEP) s.ms.push(ms)
    else s.ms[s.at++ % KEEP] = ms
    return ms > HARD_LIMIT_MS
  }

  /** Time `fn` and note it. */
  time<T>(skin: string, target: string, kind: TimingKind, fn: () => T): { value: T; ms: number; over: boolean } {
    const start = now()
    const value = fn()
    const ms = now() - start
    return { value, ms, over: this.record(skin, target, kind, ms) }
  }

  stats(): TimingStats[] {
    return [...this.samples.values()].map((s) => {
      const sorted = [...s.ms].sort((a, b) => a - b)
      const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0
      return { skin: s.skin, target: s.target, kind: s.kind, count: s.ms.length, p50: at(0.5), p95: at(0.95), max: sorted[sorted.length - 1] ?? 0 }
    })
  }

  clear() {
    this.samples.clear()
  }
}
