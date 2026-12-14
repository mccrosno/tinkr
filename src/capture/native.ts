// A native way of watching a window (it was Linux's, in Tauri): the host sends JPEG frames, each is drawn on a canvas, and the canvas's own video stream is what
// the caller gets, so it looks just like screen sharing from the outside.

/** A frame's bytes (small ones arrive as an array), or, last, why the capture ended. */
export type NativeMessage = ArrayBuffer | number[] | string

/** The Rust side, so tests can pass a fake. */
export interface NativeCapture {
  /** Ask what to watch. Null if the user closed the picker. */
  start(onMessage: (message: NativeMessage) => void): Promise<number | null>
  /** A frame was drawn, so another may be sent. */
  ack(id: number): void
  stop(id: number): void
}

// Electron has no native capture (the host answers `false` for the old `capture_native`), so
// nothing ever sets this: the page falls back to getDisplayMedia. It stays for the sink and
// session code below, and for the tests, which pass their own NativeCapture.
const native: NativeCapture | null = null

/** The native way, where this system uses it; null everywhere now. */
export const nativeCapture = () => native

/** Kept so src/main.ts still has something to wait for; there is nothing to ask the host any more. */
export async function loadNativeCapture() {}

/** Turns frames into a video stream. `draw` resolves when the frame is on the canvas. */
export interface FrameSink {
  stream: MediaStream
  draw(frame: Uint8Array<ArrayBuffer>): Promise<void>
}

export function canvasSink(): FrameSink {
  const canvas = document.createElement('canvas')
  // A context must exist before the stream is taken.
  const context = canvas.getContext('2d')!
  return {
    stream: canvas.captureStream(),
    async draw(frame) {
      const picture = await createImageBitmap(new Blob([frame], { type: 'image/jpeg' }))
      // Setting a size clears the canvas, so only when the window's size changed.
      if (canvas.width !== picture.width || canvas.height !== picture.height) {
        canvas.width = picture.width
        canvas.height = picture.height
      }
      context.drawImage(picture, 0, 0)
      picture.close()
    },
  }
}

/**
 * Start a native capture into `sink`. `ended` is called once if it ends by itself, with
 * the reason. Null if the user closed the picker.
 */
export async function startNative(
  host: NativeCapture,
  sink: FrameSink,
  ended: (reason: string) => void,
): Promise<{ stop(): void } | null> {
  let id: number | null = null
  let stopped = false
  // Frames can arrive before `start` has answered with the id they're acknowledged by.
  let owed = 0
  const acknowledge = () => {
    if (id === null) owed++
    else if (!stopped) host.ack(id)
  }
  // One at a time, in order.
  let drawing = Promise.resolve()
  id = await host.start((message) => {
    if (typeof message === 'string') {
      if (!stopped) ended(message)
      return
    }
    const bytes = new Uint8Array(message)
    drawing = drawing
      .then(() => (stopped ? undefined : sink.draw(bytes)))
      // A frame that won't decode is skipped.
      .catch(() => {})
      .then(acknowledge)
  })
  if (id === null) return null
  for (; owed > 0; owed--) host.ack(id)
  const running = id
  return {
    stop() {
      if (stopped) return
      stopped = true
      host.stop(running)
    },
  }
}
