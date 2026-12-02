// Records a CPU profile of the running Tinkr window over the DevTools port and prints where
// the main thread's time went, by source (Tinkr, a library, a plugin) and by function.
// Free and read only: it changes nothing in the window.
//
//   PowerShell:  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'; bun run app
//   then:        bun e2e/profile.ts [seconds] [label]
import { connect, sleep } from './cdp'

const seconds = Number(process.argv[2] ?? 10)
const label = process.argv[3] ?? ''
const cdp = await connect(9222)
await cdp.send('Profiler.enable')
await cdp.send('Profiler.setSamplingInterval', { interval: 500 })
await cdp.send('Profiler.start')
await sleep(seconds * 1000)
const { result } = await cdp.send('Profiler.stop')
const profile = result.profile as {
  nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: number[] }[]
  samples: number[]
  timeDeltas: number[]
}

const byId = new Map(profile.nodes.map((n) => [n.id, n]))
const self = new Map<number, number>()
profile.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0)))
const total = profile.timeDeltas.reduce((a, b) => a + b, 0)

const where = (url: string) => {
  if (!url) return '(native/browser)'
  const m = url.match(/tinkr-plugin[^/]*\/+([^/]+)\//) ?? url.match(/plugins\/([^/]+)\//)
  if (m) return `plugin:${m[1]}`
  if (url.includes('node_modules')) return 'lib:' + (url.match(/node_modules\/(?:\.vite\/deps\/)?([^/?]+)/)?.[1] ?? '?')
  return 'tinkr:' + (url.match(/\/src\/(.+?)(\?|$)/)?.[1] ?? url.slice(-40))
}
const bySource = new Map<string, number>()
const byFn = new Map<string, number>()
for (const [id, us] of self) {
  const n = byId.get(id)!
  const f = n.callFrame
  const src = f.functionName === '(idle)' ? '(idle)' : f.functionName === '(program)' || f.functionName === '(garbage collector)' ? f.functionName : where(f.url)
  bySource.set(src, (bySource.get(src) ?? 0) + us)
  if (src !== '(idle)') {
    const key = `${f.functionName || '(anon)'}  ${where(f.url)}:${f.lineNumber + 1}`
    byFn.set(key, (byFn.get(key) ?? 0) + us)
  }
}
const pct = (us: number) => ((us / total) * 100).toFixed(1).padStart(5) + '%'
const busy = total - (bySource.get('(idle)') ?? 0)
console.log(`== ${label} ${seconds}s: main thread busy ${pct(busy)} of the time`)
for (const [k, v] of [...bySource].filter(([k]) => k !== '(idle)').sort((a, b) => b[1] - a[1]).slice(0, 10)) console.log(`${pct(v)}  ${k}`)
console.log('-- top functions')
for (const [k, v] of [...byFn].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`${pct(v)}  ${k}`)
cdp.close()
