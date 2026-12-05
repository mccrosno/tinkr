// Watching another window live, through the web's screen sharing (`getDisplayMedia`).
// The system's own picker decides what is shared, so nothing here can start watching
// something the user didn't choose. On Linux the webview has to be told to allow it
// first (src-tauri/src/capture.rs); WebView2 on Windows needs nothing.

import type { CaptureSession, CaptureSurface } from '../plugins/api'

/** The part of `navigator.mediaDevices` used here, so tests can pass a fake. */
export type DisplayMedia = Pick<MediaDevices, 'getDisplayMedia'>

const systemMedia = (): DisplayMedia | undefined => globalThis.navigator?.mediaDevices

export function captureSupported(media: DisplayMedia | undefined = systemMedia()): boolean {
  return typeof media?.getDisplayMedia === 'function'
}

/**
 * Ask the user to pick something to watch. Must be called from a click or a key press:
 * webviews refuse otherwise. Null if the user closed the picker.
 */
export async function pickWindow(media: DisplayMedia | undefined = systemMedia()): Promise<CaptureSession | null> {
  if (!captureSupported(media)) throw new Error("watching a window isn't supported on this system")
  let stream: MediaStream
  try {
    // "window" only suggests what the picker opens on; screens can still be picked.
    stream = await media!.getDisplayMedia({ video: { displaySurface: 'window', frameRate: { max: 30 } }, audio: false })
  } catch (e) {
    // Closing the picker and being refused look the same.
    if (e instanceof Error && (e.name === 'NotAllowedError' || e.name === 'AbortError')) return null
    throw e
  }
  return session(stream)
}

function session(stream: MediaStream): CaptureSession {
  const listeners = new Set<() => void>()
  const track = stream.getVideoTracks()[0]
  let active = true
  function end() {
    if (!active) return
    active = false
    for (const t of stream.getTracks()) t.stop()
    for (const listener of [...listeners]) listener()
    listeners.clear()
  }
  // Fired when the system ends it (the window closed, "Stop sharing"), not by `stop()`.
  track?.addEventListener('ended', end)
  return {
    stream,
    surface: track?.getSettings().displaySurface as CaptureSurface | undefined,
    get active() {
      return active
    },
    stop: end,
    onDidStop(listener) {
      if (active) listeners.add(listener)
      return { dispose: () => void listeners.delete(listener) }
    },
  }
}
