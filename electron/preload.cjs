// The page's only door to the main process: `window.tinkrHost` (shared/host.ts, `HostBridge`). `invoke(name, args)` runs a command,
// `onEvent` hears what the main process pushes, `onStream` hears the messages of a stream the page started.
// src/host/client.ts turns it into the typed `host.fs.readText(...)` API.
//
// Electron isolates a preload script's world from the page's, and a sandboxed preload can't load other files, so this is one file.
const { contextBridge, ipcRenderer, webFrame } = require('electron')

// A frame inside the page (an HTML card in a chat, say) never gets the bridge: it is not the app. In one with no origin of its own
// the page also loses `RTCPeerConnection`, which would be a way to send data out.
if (!process.isMainFrame) {
  let top = false
  try { top = window === window.top } catch { /* a cross-origin top is still not this window */ }
  if (!top && window.origin === 'null') {
    webFrame.executeJavaScript(`for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false })`)
  }
  return
}

// ---------------------------------------------------------------------------
// What the main process pushes (`tk:push`): a named event, or one message of a stream
// ---------------------------------------------------------------------------

/** event name -> listeners, and stream id -> the one listener of that stream. */
const eventListeners = new Map()
const streamListeners = new Map()

ipcRenderer.on('tk:push', (_e, kind, a, b, c) => {
  if (kind === 'event') {
    for (const listener of [...(eventListeners.get(a) ?? [])]) listener(b)
  } else if (kind === 'stream') {
    // (stream id, running number, message): the page picked the id.
    streamListeners.get(a)?.(c)
  }
})

// ---------------------------------------------------------------------------
// window.tinkrHost
// ---------------------------------------------------------------------------

contextBridge.exposeInMainWorld('tinkrHost', {
  /** Answers `{ v }` or `{ e }` (the plain-string reason): the page turns `{ e }` into a rejection, as the old shim did. */
  invoke: (name, args) => ipcRenderer.invoke('host:invoke', name, args ?? null),
  onEvent(name, listener) {
    const set = eventListeners.get(name) ?? new Set()
    set.add(listener)
    eventListeners.set(name, set)
    return () => { set.delete(listener) }
  },
  onStream(id, listener) {
    streamListeners.set(id, listener)
    return () => { if (streamListeners.get(id) === listener) streamListeners.delete(id) }
  },
})
