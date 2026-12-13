// Engine comparison (docs/electron-migration.md): runs probe scenarios against one running copy
// and, at the same time, samples the WHOLE process tree under <rootPid>: CPU, memory (PSS and RSS
// summed over every process) and the NVIDIA GPU's load. Works for Tauri/WebKitGTK and Electron alike.
//   bun e2e/perf/engine.ts <label> <rootPid> [theme=lutrosis.lutrosis] [scenarios="idle panels"] [secs=20]
// The page must be served by a vite dev server started with VITE_PERF_SINK=http://127.0.0.1:9350.
import { readFileSync, readdirSync } from 'node:fs'
import { $ } from 'bun'

const [label = 'run', rootArg, theme = 'lutrosis.lutrosis', scenArg = 'idle panels', secsArg = '20'] = process.argv.slice(2)
const root = Number(rootArg)
const secs = Number(secsArg)
const HZ = 100
const comm = (p: number) => { try { return readFileSync(`/proc/${p}/comm`, 'utf8').trim() } catch { return '' } }
const ticks = (p: number) => { try { const s = readFileSync(`/proc/${p}/stat`, 'utf8'); const f = s.slice(s.lastIndexOf(')') + 2).split(' '); return Number(f[11]) + Number(f[12]) } catch { return 0 } }
const kids = (p: number): number[] => { try { return readFileSync(`/proc/${p}/task/${p}/children`, 'utf8').trim().split(' ').filter(Boolean).map(Number) } catch { return [] } }
// Threads can have children too, so look at every thread of every process.
const tree = (p: number): number[] => {
  const out: number[] = [p]
  try { for (const t of readdirSync(`/proc/${p}/task`)) for (const c of readFileSync(`/proc/${p}/task/${t}/children`, 'utf8').trim().split(' ').filter(Boolean).map(Number)) out.push(...tree(c)) } catch {}
  return [...new Set(out)]
}
// What is not the web engine: the agent sidecar and what it starts, and shells.
const isEngine = (p: number) => !['bun', 'claude', 'tinkr-sidecar', 'zsh', 'sh', 'node', 'bash'].includes(comm(p)) || comm(p) === 'electron'
const mem = (p: number) => {
  try { const s = readFileSync(`/proc/${p}/smaps_rollup`, 'utf8'); return { pss: Number(s.match(/^Pss:\s+(\d+)/m)?.[1] ?? 0), rss: Number(s.match(/^Rss:\s+(\d+)/m)?.[1] ?? 0) } } catch { return { pss: 0, rss: 0 } }
}
const sumT = (ps: number[]) => ps.reduce((t, p) => t + ticks(p), 0)

async function gpu(): Promise<{ util: number; memMiB: number }> {
  try {
    const o = (await $`nvidia-smi --query-gpu=utilization.gpu,memory.used --format=csv,noheader,nounits`.text()).trim().split(',').map(Number)
    return { util: o[0], memMiB: o[1] }
  } catch { return { util: -1, memMiB: -1 } }
}
/** nvidia-smi pmon: sm% of the processes in the tree (graphics work shows here), once a second. */
async function pmon(ps: Set<number>): Promise<number> {
  try {
    const o = await $`nvidia-smi pmon -c 1 -s u`.text()
    return o.split('\n').filter((l) => l && !l.startsWith('#')).reduce((t, l) => { const f = l.trim().split(/\s+/); return ps.has(Number(f[1])) && f[3] !== '-' ? t + Number(f[3]) : t }, 0)
  } catch { return 0 }
}

// NO_PROBE=1: production builds have no probe; just sample the process tree for the same time.
const NO_PROBE = !!process.env.NO_PROBE
const run = async (jobs: string[]) => NO_PROBE ? (await Bun.sleep(secs * 1000), [{ size: [0, 0], result: {} }]) : (await $`bun e2e/perf/sink.ts 9350 --run ${jobs}`.text()).trim().split('\n').map((l) => JSON.parse(l))
if (!NO_PROBE) await run([`theme:1:${theme}`])
for (const name of scenArg.split(' ')) {
  const cpu = { web: [] as number[], all: [] as number[] }, pss: number[] = [], rss: number[] = [], g: number[] = [], gu: number[] = [], gm: number[] = [], procs: number[] = []
  const sampler = (async () => {
    await Bun.sleep(1500)
    let ps = tree(root); let lastAll = sumT(ps); let lastWeb = sumT(ps.filter(isEngine))
    for (let i = 0; i < secs - 3; i++) {
      await Bun.sleep(1000)
      ps = tree(root)
      const a = sumT(ps), w = sumT(ps.filter(isEngine))
      cpu.all.push(Math.max(0, a - lastAll) * 100 / HZ); cpu.web.push(Math.max(0, w - lastWeb) * 100 / HZ); lastAll = a; lastWeb = w
      const m = ps.filter(isEngine).map(mem); pss.push(m.reduce((t, x) => t + x.pss, 0) / 1024); rss.push(m.reduce((t, x) => t + x.rss, 0) / 1024); procs.push(ps.filter(isEngine).length)
      const [s, util] = await Promise.all([pmon(new Set(ps)), gpu()])
      g.push(s); gu.push(util.util); gm.push(util.memMiB)
    }
  })()
  const [probe] = await Promise.all([run([`${name}:${secs}`]), sampler])
  const r = probe[0].result
  const mean = (a: number[]) => +(a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)).toFixed(1)
  console.log(JSON.stringify({
    label, theme, scenario: name, size: probe[0].size,
    fps: r.fps, p50: r.medianMs, p95: r.p95Ms, p99: r.p99Ms, max: r.maxMs, slow: r.slowFrames,
    cpuEngine: mean(cpu.web), cpuAll: mean(cpu.all), pssMiB: mean(pss), rssMiB: mean(rss), engineProcs: Math.max(...procs),
    gpuProcSm: mean(g), gpuTotalUtil: mean(gu), gpuMemMiB: mean(gm),
  }))
}
