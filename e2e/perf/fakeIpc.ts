// Answers the fake Tauri's `invoke` calls (src/perf/fakeTauriBoot.ts) for the engine spike:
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
  if (!cmd.startsWith('plugin:fs|write')) { try { args = await req.json() } catch { /* bytes */ } }
  const p: string | undefined = args?.path
  switch (cmd) {
    case 'plugins_dir_path': return json(join(CFG, 'plugins'))
    case 'plugin:fs|exists': return json(!!p && (writes.has(p) || (!!real(p) && existsSync(p))))
    case 'plugin:fs|read_dir': {
      if (!p || !real(p) || !existsSync(p)) return fail('ENOENT ' + p)
      return json(readdirSync(p, { withFileTypes: true }).map((e) => ({ name: e.name, isDirectory: e.isDirectory(), isFile: e.isFile(), isSymlink: e.isSymbolicLink() })))
    }
    case 'plugin:fs|read_text_file': case 'plugin:fs|read_file': {
      if (p && writes.has(p)) return bytes(writes.get(p)!)
      if (!p || !real(p) || !existsSync(p)) return fail('ENOENT ' + p)
      return bytes(readFileSync(p))
    }
    case 'plugin:fs|stat': case 'plugin:fs|lstat': {
      if (!p || !real(p) || !existsSync(p)) return fail('ENOENT ' + p)
      const s = statSync(p)
      return json({ isFile: s.isFile(), isDirectory: s.isDirectory(), isSymlink: false, size: s.size, mtime: s.mtimeMs, atime: s.atimeMs, birthtime: s.birthtimeMs, readonly: false, fileAttributes: null, dev: 0, ino: 0, mode: 0, nlink: 1, uid: 0, gid: 0, rdev: 0, blksize: 0, blocks: 0 })
    }
    case 'plugin:fs|write_text_file': case 'plugin:fs|write_file': {
      const path = decodeURIComponent(req.headers.get('path') ?? '')
      writes.set(path, new Uint8Array(await req.arrayBuffer())); return json(null)
    }
    case 'plugin:fs|watch': return json(1)
    case 'plugin:event|listen': return json(1)
    case 'get_config': return json({ lastProject: null, recentProjects: [] })
    case 'path_info': return json({ exists: false })
    case 'pointer_supported': case 'browser_supported': case 'capture_native': return json(false)
    case 'sidecar_pid': return json(null)
    default:
      return json(null)
  }
}
export const unseen = () => [...seen].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`)
