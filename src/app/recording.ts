// Claude's `record` tool, app side: grab frames of Tinkr's window for a few seconds and
// make them into an animated WebP. Only what changed from one frame to the next is kept,
// so a mostly still window makes a small file. The sidecar has already asked the user.

import { invoke } from '@tauri-apps/api/core'
import type { ReportImage } from '@shared/protocol'
import { animatedWebp, changedRect, type Frame, type Rect } from './animatedWebp'
import { cropBox, toBase64 } from './screenshot'

/** Ten frames a second at most; a slow capture simply gives fewer. */
const FRAME_MS = 100
/** Wider pictures are scaled down: a recording is many pictures, and they add up. */
const MAX_WIDTH = 1100
/** The most a picture in the chat or a project may be (the sidecar's limit for pictures). */
const MAX_BYTES = 8 * 1024 * 1024
const QUALITY = 0.85

export interface Recording {
  /** The animated WebP. */
  animation: ReportImage
  /** The last frame as a PNG: Claude can look at a still picture, not an animation. */
  still: ReportImage
  width: number
  height: number
  frames: number
  seconds: number
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return { canvas, draw: canvas.getContext('2d', { willReadFrequently: true })! }
}

async function encode(canvas: HTMLCanvasElement, type: 'image/png' | 'image/webp') {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, QUALITY))
  // A webview that can't write a format answers with a PNG instead.
  if (!blob || blob.type !== type) throw new Error(`This system can't encode ${type} pictures, so it can't record.`)
  return new Uint8Array(await blob.arrayBuffer())
}

/** The window's pixels now, as Rust sends them: width, height, then RGBA. */
async function grab(): Promise<ImageData> {
  const buffer = await invoke<ArrayBuffer>('capture_frame')
  const [width, height] = new Uint32Array(buffer, 0, 2)
  return new ImageData(new Uint8ClampedArray(buffer, 8), width, height)
}

let recording = false

/** Record the window, or the panel with this id, for `seconds` after waiting `delay`. */
export async function takeRecording({ panel, seconds, delay }: { panel?: string; seconds: number; delay: number }): Promise<Recording> {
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
    let first: ImageData
    try {
      first = await grab()
    } catch (e) {
      throw new Error(typeof e === 'string' ? e : e instanceof Error ? e.message : String(e))
    }
    // Which part of each grabbed frame is kept, and how big it ends up.
    const whole: Rect = { x: 0, y: 0, w: first.width, h: first.height }
    const box = panel ? cropBox(first, { cssWidth: window.innerWidth, cssHeight: window.innerHeight, scale: window.devicePixelRatio }, element!.getBoundingClientRect()) : whole
    if (!box) throw new Error(`The panel "${panel}" is outside the window.`)
    const scale = Math.min(1, MAX_WIDTH / box.w)
    const width = Math.max(1, Math.round(box.w * scale))
    const height = Math.max(1, Math.round(box.h * scale))
    const source = canvasOf(first.width, first.height)
    const small = canvasOf(width, height)

    const kept: { pixels: ImageData; rect: Rect; at: number }[] = []
    let previous: Uint32Array | null = null
    const add = (frame: ImageData, at: number) => {
      source.draw.putImageData(frame, 0, 0)
      small.draw.drawImage(source.canvas, box.x, box.y, box.w, box.h, 0, 0, width, height)
      const now = new Uint32Array(small.draw.getImageData(0, 0, width, height).data.buffer)
      const rect = previous ? changedRect(previous, now, width, height) : { x: 0, y: 0, w: width, h: height }
      previous = now
      // Nothing changed: the frame before just stays up longer.
      if (rect) kept.push({ pixels: small.draw.getImageData(rect.x, rect.y, rect.w, rect.h), rect, at })
    }

    const start = performance.now()
    add(first, 0)
    for (;;) {
      await sleep(Math.max(0, start + (Math.floor((performance.now() - start) / FRAME_MS) + 1) * FRAME_MS - performance.now()))
      const at = performance.now() - start
      if (at >= seconds * 1000) break
      const frame = await grab()
      // Resized part way through: the frames wouldn't line up, so stop here.
      if (frame.width !== first.width || frame.height !== first.height) break
      add(frame, at)
    }
    const end = Math.min(performance.now() - start, seconds * 1000)

    const frames: Frame[] = []
    let size = 0
    for (const [i, { pixels, rect, at }] of kept.entries()) {
      const part = canvasOf(rect.w, rect.h)
      part.draw.putImageData(pixels, 0, 0)
      const webp = await encode(part.canvas, 'image/webp')
      size += webp.length
      if (size > MAX_BYTES) throw new Error(`The recording came out larger than ${MAX_BYTES / 1024 / 1024} MB. Record fewer seconds, or one panel (a moving background makes every frame large).`)
      frames.push({ webp, rect, ms: Math.max(20, Math.round((kept[i + 1]?.at ?? end) - at)) })
    }

    return {
      animation: { mediaType: 'image/webp', data: toBase64(animatedWebp(frames, width, height)) },
      // `small` still holds the last frame.
      still: { mediaType: 'image/png', data: toBase64(await encode(small.canvas, 'image/png')) },
      width,
      height,
      frames: frames.length,
      seconds: Math.round(end / 100) / 10,
    }
  } finally {
    recording = false
  }
}
