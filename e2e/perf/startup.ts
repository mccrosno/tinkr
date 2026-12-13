// Startup of a production build (docs/electron-migration.md): starts the command, then reports when its window
// appeared on screen (Hyprland) and when the process tree's CPU use settled to its idle level.
//   bun e2e/perf/startup.ts <label> <window class> <command...>     (env is inherited; kills the app afterwards)
import { readFileSync, readdirSync } from 'node:fs'
import { $ } from 'bun'
const [label, cls, ...cmd] = process.argv.slice(2)
const t0 = performance.now()
const child = Bun.spawn(cmd, { stdout: 'ignore', stderr: 'ignore', stdin: 'ignore' })
const ticks = (p: number) => { try { const s = readFileSync(`/proc/${p}/stat`, 'utf8'); const f = s.slice(s.lastIndexOf(')') + 2).split(' '); return Number(f[11]) + Number(f[12]) } catch { return 0 } }
const tree = (p: number): number[] => { const o = [p]; try { for (const t of readdirSync(`/proc/${p}/task`)) for (const c of readFileSync(`/proc/${p}/task/${t}/children`, 'utf8').trim().split(' ').filter(Boolean).map(Number)) o.push(...tree(c)) } catch {} return [...new Set(o)] }
let mapped = 0, pid = 0, last = 0, lastT = performance.now()
const series: [number, number][] = []
while (performance.now() - t0 < 15000) {
  if (!mapped) {
    const cs = JSON.parse(await $`hyprctl clients -j`.text()).filter((c: any) => c.class === cls && c.mapped && c.pid > child.pid - 5)
    if (cs.length) { mapped = performance.now() - t0; pid = cs[cs.length - 1].pid; last = tree(pid).reduce((t, p) => t + ticks(p), 0); await $`${import.meta.dir}/place.sh ${pid}`.quiet() }
  } else {
    await Bun.sleep(500)
    const now = performance.now(), c = tree(pid).reduce((t, p) => t + ticks(p), 0)
    series.push([now - t0, (c - last) / 100 / ((now - lastT) / 1000) * 100]); last = c; lastT = now
  }
  await Bun.sleep(mapped ? 0 : 20)
}
const tail = series.slice(-6).map((s) => s[1]).sort((a, b) => a - b), idle = tail[tail.length >> 1]
let settled = series.length ? series[series.length - 1][0] : 0
for (let i = series.length - 1; i >= 0 && series[i][1] <= idle * 1.3 + 3; i--) settled = series[i][0]
console.log(JSON.stringify({ label, windowMappedMs: Math.round(mapped), settledMs: Math.round(settled), idleCpuPct: +idle.toFixed(1), peakCpuPct: +Math.max(...series.map((s) => s[1])).toFixed(0), pid }))
process.kill(pid); child.kill()
