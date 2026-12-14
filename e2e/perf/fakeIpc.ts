// Answers the fake host's commands (src/perf/fakeHostBoot.ts) for the engine spike:
// files come from the scratch config folder (reads only; writes are kept in memory), the rest are stand-ins.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'

export const CFG = process.env.PERF_CFG!
const seen = new Map<string, number>()
const writes = new Map<string, Uint8Array>()
const json = (v: unknown) => Response.json(v ?? null, { headers: { 'access-control-allow-origin': '*' } })
const bytes = (b: Uint8Array) => new Response(b as unknown as BodyInit, { headers: { 'access-control-allow-origin': '*', 'x-kind': 'bytes', 'access-control-expose-headers': 'x-kind' } })
const real = (p: string) => (p.startsWith(CFG) ? p : null)
const fail = (m: string) => new Response(m, { status: 404, headers: { 'access-control-allow-origin': '*' } })

export async function ipc(cmd: string, req: Request): Promise<Response> {
  seen.set(cmd, (seen.get(cmd) ?? 0) + 1)
  let args: any = {}
  if (cmd !== 'fs.writeFile') { try { args = await req.json() } catch { /* bytes */ } }
  const p: string | undefined = args?.path
  switch (cmd) {
    case 'app.pluginsDir': return json(join(CFG, 'plugins'))
    case 'fs.exists': return json(!!p && (writes.has(p) || (!!real(p) && existsSync(p))))
    case 'fs.readDir': {
      if (!p || !real(p) || !existsSync(p)) return fail('ENOENT ' + p)
      return json(readdirSync(p, { withFileTypes: true }).map((e) => ({ name: e.name, isDirectory: e.isDirectory(), isFile: e.isFile(), isSymlink: e.isSymbolicLink() })))
    }
    case 'fs.readText': case 'fs.readFile': {
      if (p && writes.has(p)) return bytes(writes.get(p)!)
      if (!p || !real(p) || !existsSync(p)) return fail('ENOENT ' + p)
      return bytes(readFileSync(p))
    }
    case 'fs.stat': {
      if (!p || !real(p) || !existsSync(p)) return fail('ENOENT ' + p)
      const s = statSync(p)
      return json({ isFile: s.isFile(), isDirectory: s.isDirectory(), isSymlink: false, size: s.size, mtime: s.mtimeMs })
    }
    case 'fs.writeFile': {
      const path = decodeURIComponent(req.headers.get('path') ?? '')
      writes.set(path, new Uint8Array(await req.arrayBuffer())); return json(null)
    }
    case 'fs.watch': return json(1)
    case 'config.get': return json({ lastProject: null, recentProjects: [] })
    case 'fs.pathInfo': return json({ exists: false })
    case 'pointer.supported': case 'browser.supported': return json(false)
    case 'sidecar.pid': return json(null)
    default:
      return json(null)
  }
}
export const unseen = () => [...seen].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`)
