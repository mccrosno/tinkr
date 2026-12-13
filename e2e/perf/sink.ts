// The other end of src/perf/probe.ts: a tiny local server that hands scenarios to the page
// and prints what it posts back. Dev tool for the performance work; not part of any test run.
//   bun e2e/perf/sink.ts 9350         then:   curl 'localhost:9350/queue?name=idle&secs=10'
//   bun e2e/perf/sink.ts 9350 --run idle:10 panels:10 theme:1:system   (name:secs:arg)   (queue, wait, print JSON lines, exit)
import { ipc, unseen, CFG } from './fakeIpc'
const port = Number(process.argv[2] ?? 9350)
const runIdx = process.argv.indexOf('--run')
const jobs = runIdx > 0 ? process.argv.slice(runIdx + 1) : []
const queue: { id: number; name: string; secs?: number; arg?: string }[] = []
let nextId = 1
let pending = 0
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }
for (const j of jobs) { const [name, secs, ...rest] = j.split(':'); const arg = rest.join(':'); queue.push({ id: nextId++, name, secs: Number(secs ?? 10), arg }); pending++ }
Bun.serve({
  port,
  hostname: '127.0.0.1',
  async fetch(req) {
    const url = new URL(req.url)
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors })
    if (url.pathname === '/raf.html') return new Response(Bun.file(import.meta.dir + '/raf.html'), { headers: { 'content-type': 'text/html' } })
    if (url.pathname === '/ipc') return ipc(url.searchParams.get('cmd')!, req)
    if (url.pathname === '/ipcstats') return Response.json(unseen())
    if (url.hostname.startsWith('tinkr-plugin.')) {
      // Plugin files as the tinkr-plugin scheme serves them: /<plugin>/<version>/<file>
      const [, name, , ...file] = url.pathname.split('/')
      const f = Bun.file(`${CFG}/plugins/${decodeURIComponent(name)}/${file.map(decodeURIComponent).join('/')}`)
      return new Response(f, { headers: { 'access-control-allow-origin': '*' } })
    }
    if (url.pathname === '/cmd') return Response.json(queue.shift() ?? null, { headers: cors })
    if (url.pathname === '/queue') { queue.push({ id: nextId++, name: url.searchParams.get('name')!, secs: Number(url.searchParams.get('secs') ?? 10) }); return new Response('ok') }
    if (url.pathname === '/result') {
      console.log(await req.text())
      if (runIdx > 0 && --pending === 0) setTimeout(() => process.exit(0), 200)
      return new Response('ok', { headers: cors })
    }
    return new Response('?', { status: 404 })
  },
})
