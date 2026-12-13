// Spike only (docs/perf-ui-lag.md): lets the real UI run in a plain browser, to compare engines.
// Active only in a dev server started with VITE_PERF_FAKE=<origin of e2e/perf/sink.ts>, and only
// when there is no real Tauri. Every `invoke` goes to the sink's /ipc, which answers from the
// scratch config folder (files) or with a stand-in (everything else). Nothing here ships.
const origin = import.meta.env.VITE_PERF_FAKE as string | undefined
const w = window as unknown as Record<string, unknown>
if (import.meta.env.DEV && origin && !w.__TAURI_INTERNALS__) {
  let next = 1
  // Plugins are imported from http://tinkr-plugin.localhost on Windows; Chrome is started with a host-resolver rule for it.
  Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/147 (perf spike, really Linux)' })
  w.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    plugins: {},
    transformCallback(cb: (v: unknown) => void, once?: boolean) {
      const id = next++
      w[`_${id}`] = (v: unknown) => { if (once) delete w[`_${id}`]; return cb(v) }
      return id
    },
    unregisterCallback(id: number) { delete w[`_${id}`] },
    convertFileSrc: (p: string) => `${origin}/file?path=${encodeURIComponent(p)}`,
    async invoke(cmd: string, args: unknown) {
      const isBytes = args instanceof Uint8Array || args instanceof ArrayBuffer
      const r = await fetch(`${origin}/ipc?cmd=${encodeURIComponent(cmd)}`, { method: 'POST', body: isBytes ? (args as BodyInit) : JSON.stringify(args ?? {}) })
      const kind = r.headers.get('x-kind')
      if (!r.ok) throw await r.text()
      if (kind === 'bytes') return await r.arrayBuffer()
      return await r.json()
    },
  }
}
