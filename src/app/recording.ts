// Claude's `record` tool, app side: grab frames of Tinkr's window for a few seconds and
// make them into an animation or a video (see recordingFormats.ts). Claude can't watch
// either, so some of the frames are also handed back as still pictures, with their times.
// The sidecar has already asked the user.

import { host } from '../host'
import type { RecordFormat, ReportImage, ReportStill } from '@shared/protocol'
import type { Rect } from './animatedWebp'
import { canvasBytes, canvasOf, encoderFor, mediaTypeOf } from './recordingFormats'
import { cropBox, toBase64 } from './screenshot'
import { stillTimes } from './stillTimes'

/** Captures being made at once. Each takes several times longer than the gap between frames. */
const IN_FLIGHT = 3
/** Wider pictures are scaled down: a recording is many pictures, and they add up. */
const MAX_WIDTH = 1100
/** The stills Claude gets are smaller still: each one costs it tokens. */
const STILL_WIDTH = 800
/** The most a file in the chat or a project may be (the sidecar's limit for pictures). */
const MAX_BYTES = 8 * 1024 * 1024

export interface RecordOptions {
  panel?: string
  seconds: number
  delay: number
  format: RecordFormat
  /** Frames a second to aim for; a slow computer gives fewer. */
  fps: number
  /** How many frames to hand back as still pictures. */
  stills: number
}

export interface Recording {
  file: ReportImage
  stills: ReportStill[]
  width: number
  height: number
  /** Frames captured. */
  frames: number
  seconds: number
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** The window's pixels now, as Rust sends them: width, height, then RGBA. */
async function grab(): Promise<ImageData> {
  const bytes = await host.window.captureFrame().catch((e) => {
    throw new Error(typeof e === 'string' ? e : e instanceof Error ? e.message : String(e))
  })
  // The bytes may be a view into a larger buffer that doesn't start on a 4-byte boundary, so read the sizes through a DataView.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(0, true)
  const height = view.getUint32(4, true)
  return new ImageData(new Uint8ClampedArray(bytes.subarray(8)), width, height)
}

let recording = false

/** Record the window, or the panel with this id, for `seconds` after waiting `delay`. */
export async function takeRecording({ panel, seconds, delay, format, fps, stills }: RecordOptions): Promise<Recording> {
  if (recording) throw new Error('A recording is already being made.')
  const element = panel ? document.querySelector<HTMLElement>(`.panel-host[data-panel="${CSS.escape(panel)}"]`) : null
  const onScreen = () => {
    const rect = element?.getBoundingClientRect()
    return !!rect && rect.width >= 2 && rect.height >= 2
  }
  if (panel && !onScreen()) throw new Error(`The panel "${panel}" isn't on screen. Show it first (the panel list or the layout), then try again.`)

  recording = true
  try {
    await sleep(delay * 1000)
    const first = await grab()
    // Which part of each grabbed frame is kept, and how big it ends up.
    const whole: Rect = { x: 0, y: 0, w: first.width, h: first.height }
    const box = panel ? cropBox(first, { cssWidth: window.innerWidth, cssHeight: window.innerHeight, scale: window.devicePixelRatio }, element!.getBoundingClientRect()) : whole
    if (!box) throw new Error(`The panel "${panel}" is outside the window.`)
    const scale = Math.min(1, MAX_WIDTH / box.w)
    // Video encoders want even sizes.
    const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
    const width = even(box.w * scale)
    const height = even(box.h * scale)
    const source = canvasOf(first.width, first.height)
    const small = canvasOf(width, height)

    const wanted = stillTimes(seconds * 1000, stills)
    const taken: { png: Promise<Uint8Array>; at: number }[] = []
    const keepStill = (at: number) => {
      const stillScale = Math.min(1, STILL_WIDTH / width)
      const copy = canvasOf(Math.round(width * stillScale), Math.round(height * stillScale))
      copy.draw.drawImage(small.canvas, 0, 0, copy.canvas.width, copy.canvas.height)
      taken.push({ png: canvasBytes(copy.canvas, 'image/png'), at })
    }
    const draw = (frame: ImageData) => {
      source.draw.putImageData(frame, 0, 0)
      small.draw.drawImage(source.canvas, box.x, box.y, box.w, box.h, 0, 0, width, height)
    }

    draw(first)
    const encoder = encoderFor(format, small)
    let frames = 0
    let last = 0
    const add = (at: number) => {
      encoder.add(at)
      frames++
      last = at
      if (wanted.length && at >= wanted[0]) {
        keepStill(at)
        while (wanted.length && at >= wanted[0]) wanted.shift()
      }
    }

    const start = performance.now()
    add(0)
    // Captures are started on the clock and used in the order they were started.
    const waiting: { frame: Promise<ImageData>; at: number }[] = []
    let next = 1000 / fps
    let resized = false
    while (!resized) {
      const now = performance.now() - start
      const over = now >= seconds * 1000
      if (!over && waiting.length < IN_FLIGHT && now >= next) {
        const frame = grab()
        // Awaited below; this only stops a failure being reported as unhandled meanwhile.
        frame.catch(() => {})
        waiting.push({ frame, at: now })
        next = Math.max(next + 1000 / fps, now)
        continue
      }
      if (!waiting.length) {
        if (over) break
        await sleep(Math.max(0, next - now))
        continue
      }
      // Wait for the oldest capture, but not past the time to start the next one.
      const oldest = waiting[0]
      const due = !over && waiting.length < IN_FLIGHT ? sleep(Math.max(0, next - now)).then(() => null) : null
      const frame = await (due ? Promise.race([oldest.frame, due]) : oldest.frame)
      if (!frame) continue
      waiting.shift()
      // Resized part way through: the frames wouldn't line up, so stop here.
      resized = frame.width !== first.width || frame.height !== first.height
      if (resized) break
      draw(frame)
      add(oldest.at)
    }
    const end = resized ? last : seconds * 1000
    // The end of the recording is always among the stills.
    if (stills > 0 && taken.at(-1)?.at !== last) keepStill(last)

    const bytes = await encoder.finish(end)
    if (bytes.length > MAX_BYTES) {
      throw new Error(`The recording came out larger than ${MAX_BYTES / 1024 / 1024} MB. Record fewer seconds or one panel, or use mp4, which is much smaller when a lot moves.`)
    }
    return {
      file: { mediaType: mediaTypeOf(format), data: toBase64(bytes) },
      stills: await Promise.all(taken.slice(-stills || taken.length).map(async ({ png, at }) => ({ mediaType: 'image/png', data: toBase64(await png), at: Math.round(at / 100) / 10 }))),
      width,
      height,
      frames,
      seconds: Math.round(end / 100) / 10,
    }
  } finally {
    recording = false
  }
}
