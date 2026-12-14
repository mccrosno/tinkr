// Spike only: lets the real UI run in a plain browser, to compare engines.
// Active only in a dev server started with VITE_PERF_FAKE=<origin of e2e/perf/sink.ts>, and only
// when there is no real host bridge. It installs a fake `window.tinkrHost`: every command goes to
// the sink's /ipc (named by the host command, e.g. `fs.readText`), which answers from the scratch
// config folder (files) or with a stand-in (everything else). src/main.ts imports this first, before
// anything reads the bridge. Nothing here ships.
import type { HostBridge, HostReply } from '../../shared/host'

const origin = import.meta.env.VITE_PERF_FAKE as string | undefined
const w = window as unknown as { tinkrHost?: HostBridge }

if (import.meta.env.DEV && origin && !w.tinkrHost) {
  // Plugins are imported from http://tinkr-plugin.localhost on Windows; Chrome is started with a host-resolver rule for it.
  ;(globalThis as { __tkPerfFake?: boolean }).__tkPerfFake = true // plugins are then imported from http://tinkr-plugin.localhost (src/plugins/diskSource.ts)
  Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/147 (perf spike, really Linux)' })

  const post = async (cmd: string, body: BodyInit, headers?: Record<string, string>) => {
    const r = await fetch(`${origin}/ipc?cmd=${encodeURIComponent(cmd)}`, { method: 'POST', body, headers })
    if (!r.ok) throw await r.text()
    return r
  }

  const ask = async (name: string, args: unknown): Promise<unknown> => {
    if (name === 'fs.writeFile') {
      const { path, data } = args as { path: string; data: Uint8Array | string }
      // The sink keeps writes in memory, and reads the path from a header.
      await post('fs.writeFile', typeof data === 'string' ? new TextEncoder().encode(data) : (data as unknown as BodyInit), { path: encodeURIComponent(path) })
      return null
    }
    const r = await post(name, JSON.stringify(args ?? {}))
    if (r.headers.get('x-kind') === 'bytes') {
      const bytes = new Uint8Array(await r.arrayBuffer())
      return name === 'fs.readText' ? new TextDecoder().decode(bytes) : bytes
    }
    return await r.json()
  }

  w.tinkrHost = {
    async invoke(name, args): Promise<HostReply> {
      try {
        return { v: await ask(name, args) }
      } catch (e) {
        return { e: String(e) }
      }
    },
    onEvent: () => () => {},
    onStream: () => () => {},
  }
}
