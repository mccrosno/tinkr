// Spike: gives the page the same `window.__TAURI_INTERNALS__` that Tauri injects, so the
// UI's @tauri-apps/api, plugin-fs, plugin-dialog and plugin-opener packages run unchanged.
//
// Electron isolates a preload script's world from the page's. Only simple data crosses, so:
//  - the bridge below (isolated world) is the only door to the main process;
//  - SHIM (a string run in the page's own world) builds __TAURI_INTERNALS__ on top of it. It
//    does the JSON.stringify of arguments there, which is what turns a `Channel` into the
//    string "__CHANNEL__:<id>" through its toJSON, exactly as Tauri's own code does.
const { contextBridge, ipcRenderer, webFrame } = require('electron')

// A frame inside the page (an HTML card in a chat, say) never gets the bridge: it is not the app. In one with no origin of its own
// the page also loses `RTCPeerConnection`, which would be a way to send data out (port of src-tauri/src/sandbox.js).
if (!process.isMainFrame) {
  let top = false
  try { top = window === window.top } catch { /* a cross-origin top is still not this window */ }
  if (!top && window.origin === 'null') {
    webFrame.executeJavaScript(`for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false })`)
  }
  return
}

let pushHandler = null
ipcRenderer.on('tk:push', (_e, kind, a, b, c) => pushHandler && pushHandler(kind, a, b, c))

contextBridge.exposeInMainWorld('__tkBridge', {
  invoke: (cmd, json, bytes, headers) => ipcRenderer.invoke('tk:invoke', cmd, json, bytes, headers),
  onPush: (fn) => { pushHandler = fn },
})

const SHIM = `(() => {
  const b = window.__tkBridge; delete window.__tkBridge
  let next = 1
  const listeners = new Map() // event name -> [{ id, handler }]
  const cb = (id, v) => { const f = window['_' + id]; if (f) f(v) }
  b.onPush((kind, a, x, y) => {
    if (kind === 'event') {
      for (const l of listeners.get(a) ?? []) cb(l.handler, { event: a, id: l.id, payload: x })
    } else if (kind === 'channel') { // (channel id, index, message)
      cb(a, { index: x, message: y instanceof Uint8Array ? y.slice().buffer : y })
    }
  })
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    plugins: {},
    transformCallback(callback, once) {
      const id = next++
      window['_' + id] = (v) => { if (once) delete window['_' + id]; return callback(v) }
      return id
    },
    unregisterCallback(id) { delete window['_' + id] },
    convertFileSrc: (p) => 'tinkr-file://localhost/' + encodeURIComponent(p),
    async invoke(cmd, args, options) {
      if (cmd === 'plugin:event|listen') {
        const l = listeners.get(args.event) ?? []
        const id = next++
        l.push({ id, handler: args.handler }); listeners.set(args.event, l)
        if (args.event === 'tauri://close-requested') await b.invoke('tk_close_handler', 'true')
        return id
      }
      if (cmd === 'plugin:event|unlisten') {
        for (const [k, l] of listeners) listeners.set(k, l.filter((x) => x.id !== args.eventId))
        return
      }
      if (cmd === 'plugin:event|emit' || cmd === 'plugin:event|emit_to') return
      const bytes = args instanceof Uint8Array || args instanceof ArrayBuffer ? args : null
      let r
      try { r = await b.invoke(cmd, bytes ? '' : JSON.stringify(args ?? {}), bytes, options?.headers ?? null) }
      catch (e) { throw String(e && e.message || e) } // the main process is gone or the call couldn't be sent
      // Tauri rejects with the plain message; the main process sends it as { e } (main.cjs) and the answer as { v }.
      if (r && r.e !== undefined) throw r.e
      r = r ? r.v : r
      return r instanceof Uint8Array ? r.slice().buffer : r
    },
  }
})()`
webFrame.executeJavaScript(SHIM)
