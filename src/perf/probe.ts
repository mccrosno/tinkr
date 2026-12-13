// Development-only frame-time probe for the performance work (docs: SPEC.md "UI lag").
// It is loaded only when the dev server was started with VITE_PERF_SINK=<http origin of
// e2e/perf/sink.ts>; it asks that sink for scenarios, runs them in the page and posts
// the numbers back. Nothing here ships: main.ts imports it behind `import.meta.env.DEV`.
import { getActivePinia } from 'pinia'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { useAppearance } from '../stores/appearance'

interface Command { id: number; name: string; secs?: number; arg?: string }

const sink = import.meta.env.VITE_PERF_SINK as string | undefined

/** Counts of calls that force layout when the page has just been changed. */
const calls = { gbcr: 0, gbcrMs: 0, rects: 0, mutations: 0 }
/** Who calls getBoundingClientRect (sampled), for the 'callers' scenario. */
const callers = new Map<string, number>()
let attribute = false
function countCalls() {
  const rect = Element.prototype.getBoundingClientRect
  Element.prototype.getBoundingClientRect = function (this: Element) {
    calls.gbcr++
    if (attribute) {
      const lines = (new Error().stack ?? '').split('\n').slice(1, 4).map((l) => l.replace(/https?:\/\/[^/]+/, '').replace(/tinkr-plugin:\/\/localhost\//, 'plugin:')).join(' < ')
      callers.set(lines, (callers.get(lines) ?? 0) + 1)
    }
    const t = performance.now()
    const r = rect.call(this)
    calls.gbcrMs += performance.now() - t
    return r
  }
  const rects = Element.prototype.getClientRects
  Element.prototype.getClientRects = function (this: Element) { calls.rects++; return rects.call(this) }
  new MutationObserver((r) => { calls.mutations += r.length }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true })
}

const pct = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor(a.length * p))] ?? 0

/** Record frame intervals for `ms` while `during` runs (it may be async). */
async function record(ms: number, during?: (t: number) => void) {
  const gaps: number[] = []
  const before = { ...calls }
  const began = performance.now()
  let last = began
  await new Promise<void>((done) => {
    const tick = (now: number) => {
      gaps.push(now - last)
      last = now
      during?.(now - began)
      if (now - began < ms) requestAnimationFrame(tick)
      else done()
    }
    requestAnimationFrame(tick)
  })
  gaps.shift()
  const sorted = [...gaps].sort((x, y) => x - y)
  const median = pct(sorted, 0.5)
  return {
    frames: gaps.length,
    fps: +(gaps.length / (ms / 1000)).toFixed(1),
    medianMs: +median.toFixed(2),
    p95Ms: +pct(sorted, 0.95).toFixed(2),
    p99Ms: +pct(sorted, 0.99).toFixed(2),
    maxMs: +sorted[sorted.length - 1].toFixed(1),
    // Frames that took over 1.5 display intervals (the median is the display interval when smooth).
    slowFrames: gaps.filter((g) => g > median * 1.5).length,
    gbcrPerSec: +((calls.gbcr - before.gbcr) / (ms / 1000)).toFixed(0),
    gbcrMsPerSec: +((calls.gbcrMs - before.gbcrMs) / (ms / 1000)).toFixed(1),
    rectsPerSec: +((calls.rects - before.rects) / (ms / 1000)).toFixed(0),
    mutationsPerSec: +((calls.mutations - before.mutations) / (ms / 1000)).toFixed(0),
  }
}

async function run(cmd: Command) {
  const ms = (cmd.secs ?? 10) * 1000
  if (cmd.name === 'idle') return record(ms)
  if (cmd.name === 'theme') { useAppearance(getActivePinia()).select(cmd.arg!); await new Promise((r) => setTimeout(r, 1500)); return { theme: cmd.arg } }
  if (cmd.name === 'reduce') { useAppearance(getActivePinia()).setReduceEffects(cmd.arg === 'on'); await new Promise((r) => setTimeout(r, 1500)); return { reduce: cmd.arg } }
  if (cmd.name === 'callers') {
    callers.clear(); attribute = true
    const r = await record(ms)
    attribute = false
    return { ...r, callers: [...callers].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${n} ${k}`) }
  }
  if (cmd.name === 'css') {
    // Inject (or, with an empty arg, remove) a stylesheet, to A/B a rule without editing any plugin.
    document.getElementById('perf-css')?.remove()
    if (cmd.arg) { const el = document.createElement('style'); el.id = 'perf-css'; el.textContent = cmd.arg; document.head.append(el) }
    await new Promise((r) => setTimeout(r, 1000))
    return { css: cmd.arg ?? '' }
  }
  if (cmd.name === 'info') {
    const plugins = usePlugins(getActivePinia())
    return {
      theme: useAppearance(getActivePinia()).theme.id,
      plugins: plugins.plugins.filter((p) => !p.builtIn).map((p) => `${p.name}:${p.state}${p.error ? ":" + String(p.error).slice(0, 90) : ""}`),
      canvases: document.querySelectorAll('canvas').length,
      overlays: document.querySelectorAll('[data-tk-overlay]').length,
      nodes: document.getElementsByTagName('*').length,
    }
  }
  if (cmd.name === 'panels') {
    const layout = useLayout(getActivePinia())
    const ids = ['terminal', 'editor', 'files', 'chats']
    const was = ids.map((id) => !!layout.shown[id])
    let n = -1
    // Open or close a panel every 400 ms, like quick navigation, then put things back.
    const result = await record(ms, (t) => {
      const step = Math.floor(t / 400)
      if (step === n) return
      n = step
      try { layout.toggle(ids[step % ids.length]) } catch { /* a panel that isn't there */ }
    })
    ids.forEach((id, i) => { if (!!layout.shown[id] !== was[i]) try { layout.toggle(id) } catch { /* ignore */ } })
    return result
  }
  if (cmd.name === 'hover') {
    // Real hovering is done by a person; this just records while they do it.
    return record(ms)
  }
  throw new Error('unknown scenario ' + cmd.name)
}

export function startProbe() {
  if (!sink) return
  countCalls()
  ;(window as unknown as Record<string, unknown>).__perf = { record, calls }
  const poll = async () => {
    try {
      const cmd: Command | null = await (await fetch(`${sink}/cmd`)).json()
      if (cmd) {
        let body: unknown
        try { body = await run(cmd) } catch (e) { body = { error: String(e) } }
        await fetch(`${sink}/result`, { method: 'POST', body: JSON.stringify({ id: cmd.id, name: cmd.name, ua: navigator.userAgent, dpr: devicePixelRatio, size: [innerWidth, innerHeight], result: body }) })
      }
    } catch { /* sink not up yet */ }
    setTimeout(poll, 500)
  }
  poll()
}
