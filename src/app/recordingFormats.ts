// The formats a recording can be made in. Each takes the frames one at a time from a
// canvas, with the time each was taken, and gives back the finished file.

import { applyPalette, GIFEncoder, quantize } from 'gifenc'
import { RECORD_FORMATS, type RecordFormat } from '@shared/protocol'
import { animatedWebp, changedRect, type Frame, type Rect } from './animatedWebp'

export interface Encoder {
  /** True when the file carries sound (only videos can, and only where the webview can encode it). */
  readonly audio?: boolean
  /** Take the picture now on the canvas, taken `at` milliseconds into the recording. */
  add(at: number): void
  /** The file. `end` is how long the recording was, in milliseconds. */
  finish(end: number): Promise<Uint8Array>
}

const QUALITY = 0.85
/** A 15 second video at this rate stays under the 8 MB limit. */
const VIDEO_BITS_PER_SECOND = 3_500_000

/** What a MediaRecorder can be asked for, best first. */
const VIDEO_TYPES = {
  mp4: ['video/mp4;codecs=avc1.42E01F', 'video/mp4;codecs=avc1', 'video/mp4'],
  webm: ['video/webm;codecs=vp9', 'video/webm'],
}
/** The same with sound, tried first when there is some to put in. */
const VIDEO_WITH_SOUND_TYPES = {
  mp4: ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1.42E01F,opus', 'video/mp4;codecs=avc1,opus'],
  webm: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=opus'],
}
/** Enough for speech and music in a small file. */
const AUDIO_BITS_PER_SECOND = 96_000

export const mediaTypeOf = (format: RecordFormat) => RECORD_FORMATS[format]

export async function canvasBytes(canvas: HTMLCanvasElement, type: 'image/png' | 'image/webp') {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, QUALITY))
  // A webview that can't write a format answers with a PNG instead.
  if (!blob || blob.type !== type) throw new Error(`This system can't encode ${type} pictures. Try another format.`)
  return new Uint8Array(await blob.arrayBuffer())
}

export function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return { canvas, draw: canvas.getContext('2d', { willReadFrequently: true })! }
}

type Surface = ReturnType<typeof canvasOf>

/** How long each frame stays up: until the next one was taken. */
const durations = (times: number[], end: number) => times.map((at, i) => Math.max(20, Math.round((times[i + 1] ?? end) - at)))

/** A frame being compressed. Frames are kept that way: raw, a long recording would take hundreds of megabytes. */
function compress(source: HTMLCanvasElement, type: 'image/png' | 'image/webp') {
  // The canvas is copied at once, so it can be drawn on again before this finishes.
  const bytes = canvasBytes(source, type)
  // A failure is reported when `finish` awaits it, not as unhandled before then.
  bytes.catch(() => {})
  return bytes
}

/** Animated WebP: only the changed rectangle of each frame is kept. */
function webp({ canvas, draw }: Surface): Encoder {
  const { width, height } = canvas
  const kept: { webp: Promise<Uint8Array>; rect: Rect; at: number }[] = []
  let previous: Uint32Array | null = null
  return {
    add(at) {
      const now = new Uint32Array(draw.getImageData(0, 0, width, height).data.buffer)
      const rect = previous ? changedRect(previous, now, width, height) : { x: 0, y: 0, w: width, h: height }
      previous = now
      // Nothing changed: the frame before just stays up longer.
      if (!rect) return
      const part = canvasOf(rect.w, rect.h)
      part.draw.putImageData(draw.getImageData(rect.x, rect.y, rect.w, rect.h), 0, 0)
      kept.push({ webp: compress(part.canvas, 'image/webp'), rect, at })
    },
    async finish(end) {
      const ms = durations(kept.map((k) => k.at), end)
      const frames: Frame[] = []
      for (const [i, { webp, rect }] of kept.entries()) frames.push({ webp: await webp, rect, ms: ms[i] })
      return animatedWebp(frames, width, height)
    },
  }
}

/** GIF: 256 colors a frame, so gradients show bands, but it plays almost anywhere. */
function gif({ canvas, draw }: Surface): Encoder {
  const { width, height } = canvas
  // Kept as PNG, which loses nothing; choosing GIF colors is too slow to do while recording.
  const kept: { png: Promise<Uint8Array>; at: number }[] = []
  let previous: Uint32Array | null = null
  return {
    add(at) {
      const now = new Uint32Array(draw.getImageData(0, 0, width, height).data.buffer)
      if (!previous || changedRect(previous, now, width, height)) kept.push({ png: compress(canvas, 'image/png'), at })
      previous = now
    },
    async finish(end) {
      const file = GIFEncoder()
      const ms = durations(kept.map((k) => k.at), end)
      const frame = canvasOf(width, height)
      for (const [i, { png }] of kept.entries()) {
        const picture = await createImageBitmap(new Blob([(await png) as Uint8Array<ArrayBuffer>], { type: 'image/png' }))
        frame.draw.drawImage(picture, 0, 0)
        picture.close()
        const { data } = frame.draw.getImageData(0, 0, width, height)
        const palette = quantize(data, 256)
        file.writeFrame(applyPalette(data, palette), width, height, { palette, delay: ms[i] })
      }
      file.finish()
      return file.bytes()
    },
  }
}

/** MP4 or WebM, from the webview's own video encoder, which keeps time by the clock. */
function video({ canvas, draw }: Surface, format: 'mp4' | 'webm', sound?: MediaStreamTrack): Encoder {
  const supported = (types: string[]) => (typeof MediaRecorder === 'undefined' ? undefined : types.find((t) => MediaRecorder.isTypeSupported(t)))
  // With sound if there is some to record and this webview can put it in this kind of file.
  const withSound = sound ? supported(VIDEO_WITH_SOUND_TYPES[format]) : undefined
  const mimeType = withSound ?? supported(VIDEO_TYPES[format])
  if (!mimeType) throw new Error(`This system can't encode ${format}. Use webp or gif.`)
  // A frame rate of 0: a frame goes into the video only when `requestFrame` says so.
  const stream = canvas.captureStream(0)
  const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
  if (withSound && sound) stream.addTrack(sound)
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: VIDEO_BITS_PER_SECOND, ...(withSound ? { audioBitsPerSecond: AUDIO_BITS_PER_SECOND } : {}) })
  const parts: Blob[] = []
  recorder.ondataavailable = (e) => parts.push(e.data)
  recorder.start()
  return {
    audio: !!withSound,
    add: () => track.requestFrame(),
    async finish() {
      // The last picture again, so that it lasts until now.
      draw.drawImage(canvas, 0, 0)
      track.requestFrame()
      await new Promise((done) => setTimeout(done, 100))
      await new Promise((done) => {
        recorder.onstop = done
        recorder.stop()
      })
      track.stop()
      return new Uint8Array(await new Blob(parts).arrayBuffer())
    },
  }
}

/** `sound` is what the page played meanwhile; only the videos take it. */
export function encoderFor(format: RecordFormat, surface: Surface, sound?: MediaStreamTrack): Encoder {
  if (format === 'webp') return webp(surface)
  if (format === 'gif') return gif(surface)
  return video(surface, format, sound)
}
