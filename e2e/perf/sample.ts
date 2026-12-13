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

// CHROME_PROFILE=<dir>: sample a Chrome started with that --user-data-dir instead.
// "web" = its renderer processes, "tinkr" = the browser and GPU processes.
if (process.env.CHROME_PROFILE) {
  const mine = () => readdirSync('/proc').filter((d) => /^\d+$/.test(d)).map(Number).filter((p) => { try { return readFileSync(`/proc/${p}/cmdline`, 'utf8').includes(process.env.CHROME_PROFILE!) } catch { return false } })
  const kind = (p: number) => (readFileSync(`/proc/${p}/cmdline`, 'utf8').match(/--type=([a-z-]+)/)?.[1] ?? 'browser')
  const sum = (ps: number[]) => ps.reduce((t, p) => { try { return t + ticks(p) } catch { return t } }, 0)
  const group = () => { const all = mine(); return { web: all.filter((p) => kind(p) === 'renderer'), other: all.filter((p) => kind(p) !== 'renderer') } }
  const s: Record<string, number[]> = { tinkr: [], web: [] }
  let g = group(); let last = { web: sum(g.web), tinkr: sum(g.other) }
  for (let i = 0; i < Number(secs); i++) {
    await Bun.sleep(1000)
    g = group(); const now = { web: sum(g.web), tinkr: sum(g.other) }
    s.web.push(Math.max(0, now.web - last.web) * 100 / HZ); s.tinkr.push(Math.max(0, now.tinkr - last.tinkr) * 100 / HZ); last = now
  }
  const st = (a: number[]) => ({ mean: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(1), max: Math.max(...a) })
  console.log(JSON.stringify({ label, secs: Number(secs), tinkr: st(s.tinkr), web: st(s.web), webFds: [0, 0] }))
  process.exit(0)
}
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
