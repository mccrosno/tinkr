// Runs the scenarios of src/perf/probe.ts one after another against the running dev copy,
// sampling CPU (sample.ts) at the same time, and prints one table row per scenario.
//   bun e2e/perf/matrix.ts <label> [theme ids, default "system lutrosis.lutrosis"] [scenarios, default idle panels]
// Start the copy with VITE_PERF_SINK=http://127.0.0.1:9350 (see SPEC.md "UI lag").
import { $ } from 'bun'

const [label = 'run', themesArg = 'system lutrosis.lutrosis', scenArg = 'idle panels'] = process.argv.slice(2)
const secs = 20
const run = async (jobs: string[]) => {
  const out = await $`bun e2e/perf/sink.ts 9350 --run ${jobs}`.text()
  return out.trim().split('\n').map((l) => JSON.parse(l))
}
for (const theme of themesArg.split(' ')) {
  await run([`theme:1:${theme}`])
  for (const name of scenArg.split(' ')) {
    const [probe, cpu] = await Promise.all([
      run([`${name}:${secs}`]),
      (async () => { await Bun.sleep(1500); return JSON.parse(await $`bun e2e/perf/sample.ts ${name} ${secs - 3}`.text()) })(),
    ])
    const r = probe[0].result
    console.log(JSON.stringify({ label, theme, scenario: name, size: probe[0].size, fps: r.fps, p50: r.medianMs, p95: r.p95Ms, p99: r.p99Ms, max: r.maxMs, slow: r.slowFrames, gbcr: r.gbcrPerSec, gbcrMs: r.gbcrMsPerSec, mut: r.mutationsPerSec, webCpu: cpu.web.mean, tinkrCpu: cpu.tinkr.mean, fds: cpu.webFds }))
  }
}
