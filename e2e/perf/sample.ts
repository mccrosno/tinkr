// CPU and open-file sampling of one running Tinkr (read-only; touches nothing in the app).
//   bun e2e/perf/sample.ts <label> [seconds=20] [rootPid]
// rootPid is the `tinkr` process (default: the newest one). The web process is found
// among its descendants. Prints one JSON line: mean/max CPU % of one core for each
// process (from /proc/<pid>/stat ticks, 1 s apart, same figure `top` shows) and the
// web process's fd count at start and end (a leak shows as growth).
import { readFileSync, readdirSync } from 'node:fs'
import { execSync } from 'node:child_process'

const [label = 'run', secs = '20', rootArg] = process.argv.slice(2)
const HZ = 100 // clock ticks per second (getconf CLK_TCK)

const comm = (p: number) => { try { return readFileSync(`/proc/${p}/comm`, 'utf8').trim() } catch { return '' } }
const ticks = (p: number) => {
  const s = readFileSync(`/proc/${p}/stat`, 'utf8')
  const f = s.slice(s.lastIndexOf(')') + 2).split(' ')
  return Number(f[11]) + Number(f[12]) // utime + stime
}
const fds = (p: number) => readdirSync(`/proc/${p}/fd`).length
const children = (p: number): number[] => {
  try { return readFileSync(`/proc/${p}/task/${p}/children`, 'utf8').trim().split(' ').filter(Boolean).map(Number) } catch { return [] }
}
const descendants = (p: number): number[] => children(p).flatMap((c) => [c, ...descendants(c)])

const root = rootArg ? Number(rootArg) : Number(execSync('pgrep -n -x tinkr').toString().trim())
const web = descendants(root).find((p) => comm(p).startsWith('WebKitWebProces'))
if (!web) throw new Error('no WebKitWebProcess under ' + root)

const series: Record<string, number[]> = { tinkr: [], web: [] }
const fd0 = fds(web)
let last = { tinkr: ticks(root), web: ticks(web) }
for (let i = 0; i < Number(secs); i++) {
  await Bun.sleep(1000)
  const now = { tinkr: ticks(root), web: ticks(web) }
  series.tinkr.push((now.tinkr - last.tinkr) * 100 / HZ)
  series.web.push((now.web - last.web) * 100 / HZ)
  last = now
}
const stat = (a: number[]) => ({ mean: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1), max: Math.max(...a) })
console.log(JSON.stringify({ label, secs: Number(secs), tinkr: stat(series.tinkr), web: stat(series.web), webFds: [fd0, fds(web)] }))
