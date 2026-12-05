// Watching another window live. The system's own picker decides what is shared, so
// nothing here can start watching something the user didn't choose. Windows and macOS use
// the web's screen sharing (`getDisplayMedia`); Linux goes through Rust (native.ts),
// because WebKitGTK's screen sharing gets no picture on some graphics drivers.

import type { CaptureSession, CaptureSurface } from '../plugins/api'
import { canvasSink, nativeCapture, startNative, type FrameSink, type NativeCapture } from './native'

/** The part of `navigator.mediaDevices` used here, so tests can pass a fake. */
export type DisplayMedia = Pick<MediaDevices, 'getDisplayMedia'>

const systemMedia = (): DisplayMedia | undefined => globalThis.navigator?.mediaDevices

export function captureSupported(media: DisplayMedia | undefined = systemMedia()): boolean {
  return !!nativeCapture() || typeof media?.getDisplayMedia === 'function'
}

/** Ask the user what to watch, the way this system does it. */
export async function pickWindow(media: DisplayMedia | undefined = systemMedia()): Promise<CaptureSession | null> {
  const native = nativeCapture()
  return native ? pickNative(native) : pickShared(media)
}

/** The native way: frames from Rust, drawn into a stream. */
export async function pickNative(host: NativeCapture, sink: FrameSink = canvasSink()): Promise<CaptureSession | null> {
  // Set up before starting: it can end (a failed pipeline) before `startNative` returns.
  const made = session(sink.stream)
  const running = await startNative(host, sink, (reason) => made.end(reason))
  if (!running) {
    made.session.stop()
    return null
  }
  made.session.onDidStop(() => running.stop())
  if (!made.session.active) running.stop()
  return made.session
}

/**
 * The webview's screen sharing. Must be called from a click or a key press: webviews
 * refuse otherwise. Null if the user closed the picker.
 */
export async function pickShared(media: DisplayMedia | undefined = systemMedia()): Promise<CaptureSession | null> {
  if (typeof media?.getDisplayMedia !== 'function') throw new Error("watching a window isn't supported on this system")
  let stream: MediaStream
  try {
    // "window" only suggests what the picker opens on; screens can still be picked.
    stream = await media!.getDisplayMedia({ video: { displaySurface: 'window', frameRate: { max: 30 } }, audio: false })
  } catch (e) {
    // Closing the picker and being refused look the same.
    if (e instanceof Error && (e.name === 'NotAllowedError' || e.name === 'AbortError')) return null
    throw e
  }
  return session(stream).session
}

/** A session around a stream, and the means to end it with a reason. */
function session(stream: MediaStream): { session: CaptureSession; end(reason?: string): void } {
  const listeners = new Set<() => void>()
  const track = stream.getVideoTracks()[0]
  let active = true
  let why: string | undefined
  function end(reason?: string) {
    if (!active) return
    active = false
    why = reason
    for (const t of stream.getTracks()) t.stop()
    for (const listener of [...listeners]) listener()
    listeners.clear()
  }
  // Fired when the system ends it (the window closed, "Stop sharing"), not by `stop()`.
  track?.addEventListener('ended', () => end())
  const made: CaptureSession = {
    stream,
    surface: track?.getSettings().displaySurface as CaptureSurface | undefined,
    get active() {
      return active
    },
    get reason() {
      return why
    },
    stop: () => end(),
    onDidStop(listener) {
      if (active) listeners.add(listener)
      return { dispose: () => void listeners.delete(listener) }
    },
  }
  return { session: made, end }
}
