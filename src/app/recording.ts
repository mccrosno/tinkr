// Claude's `record` tool, app side: grab frames of Tinkr's window for a few seconds and
// make them into an animation or a video (see recordingFormats.ts). Claude can't watch
// either, so some of the frames are also handed back as still pictures, with their times.
// The sidecar has already asked the user.

import { host } from '../host'
import { clickAt, drainPageAudio, startPageAudio, stopPageAudio } from '../browser/pageAudio'
import { listen, SILENCE } from '../sound/tap'
import { useBrowser, type Page } from '../stores/browser'
import type { ChatRef } from '../layout/chatRecords'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { stageElement } from './panelStage'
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
  /** Record the sound Tinkr plays too (mp4 and webm only). On unless false. */
  audio?: boolean
  /** The Browser panel only: a real click at this point of the page (CSS pixels) before recording, for a page that only plays after one. */
  click?: { x: number; y: number }
  /** The Browser panel only: treat the page as used by the user, so it may play sound. */
  activate?: boolean
  /** Record just this part: CSS pixels from the top-left corner of the panel (or of the window without a panel). */
  region?: { x: number; y: number; width: number; height: number }
  /** The chat that asked. Its own page is the one filmed for the Browser panel, shown or not. */
  chat?: ChatRef | null
}

/** What happened to the sound: none asked for or possible, played, or nothing was playing. */
export type RecordedSound = 'none' | 'heard' | 'silent'

export interface Recording {
  file: ReportImage
  stills: ReportStill[]
  width: number
  height: number
  /** Frames captured. */
  frames: number
  sound: RecordedSound
  seconds: number
  /** How long a frame took to get, on average, in milliseconds. */
  grabMs: number
  /** How long finishing the file took, in milliseconds. */
  encodeMs: number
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

/** A rectangle of the page as pixels, for a panel drawn outside the window (it isn't in the window's own picture). */
async function grabRect(rect: { left: number; top: number; width: number; height: number }): Promise<ImageData> {
  const png = await host.window
    .captureRect({ x: rect.left, y: rect.top, width: rect.width, height: rect.height, scale: window.devicePixelRatio })
    .catch((e) => {
      throw new Error(typeof e === 'string' ? e : e instanceof Error ? e.message : String(e))
    })
  const picture = await createImageBitmap(new Blob([png as BlobPart], { type: 'image/png' }))
  try {
    const canvas = canvasOf(picture.width, picture.height)
    canvas.draw.drawImage(picture, 0, 0)
    return canvas.draw.getImageData(0, 0, picture.width, picture.height)
  } finally {
    picture.close()
  }
}

let lastFrame: { text: string; image: ImageData } | null = null

/** The newest frame the page pushed, as pixels (the same pixels again while the page hasn't changed). Without one, a picture is asked for. */
async function grabScreencast(page: Page): Promise<ImageData> {
  const text = page.latestFrame()
  if (!text) return grabPicture(page.picture())
  if (lastFrame?.text === text) return lastFrame.image
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
  try {
    const canvas = canvasOf(bitmap.width, bitmap.height)
    canvas.draw.drawImage(bitmap, 0, 0)
    const image = canvas.draw.getImageData(0, 0, bitmap.width, bitmap.height)
    lastFrame = { text, image }
    return image
  } finally {
    bitmap.close()
  }
}

/** A PNG from the Browser panel's page as pixels. */
async function grabPicture(png: Promise<ArrayBuffer>): Promise<ImageData> {
  const picture = await createImageBitmap(new Blob([await png], { type: 'image/png' }))
  try {
    const canvas = canvasOf(picture.width, picture.height)
    canvas.draw.drawImage(picture, 0, 0)
    return canvas.draw.getImageData(0, 0, picture.width, picture.height)
  } finally {
    picture.close()
  }
}

let recording = false
let pageSoundTimer: ReturnType<typeof setInterval> | undefined

/** Record the window, or the panel with this id, for `seconds` after waiting `delay`. */
export async function takeRecording({ panel, seconds, delay, format, fps, stills, audio = true, click, activate = false, region, chat = null }: RecordOptions): Promise<Recording> {
  if (recording) throw new Error('A recording is already being made.')
  const plugins = usePlugins()
  if (panel && !plugins.panels.has(panel)) throw new Error(`There's no panel "${panel}". list_panels shows the ones there are.`)
  let element = panel ? document.querySelector<HTMLElement>(`.panel-host[data-panel="${CSS.escape(panel)}"]`) : null
  const sized = (el: Element | null | undefined) => {
    const rect = el?.getBoundingClientRect()
    return !!rect && rect.width >= 2 && rect.height >= 2
  }
  // A panel nobody is looking at (closed, hidden, behind another tab, or in a chat that isn't open) is drawn outside the
  // window for the recording, so it keeps running and the user sees nothing change. One already on screen is cut out of the window.
  const inBrowser = panel === 'browser'
  const offScreen = !!panel && !inBrowser && !(useLayout().state(panel) === 'open' && sized(element))
  // The Browser panel's page is photographed from the page itself, not out of the window: whatever else moves
  // over or around the panel meanwhile (a layout change, another card) isn't in the frames, and each chat has a
  // page of its own, so the panel needn't be on screen at all.

  recording = true
  const entry = panel ? plugins.panels.get(panel)! : null
  const wasVisible = !!entry?.visible
  const staged = offScreen ? stageElement(entry!.el) : null
  let listening: ReturnType<typeof listen> = null
  try {
    if (staged) {
      // Panels are told when they are shown, as they are when a card is opened; the old state comes back afterwards.
      if (!wasVisible) plugins.setPanelVisible(panel!, true)
      await new Promise<void>((done) => requestAnimationFrame(() => done()))
      if (!sized(entry!.el)) throw new Error(`The panel "${panel}" has no size even off screen. It may have nothing to draw yet.`)
      element = entry!.el
    }
    const browser = useBrowser().pageFor(chat)
    if (inBrowser && !browser.open.value) throw new Error("No page is open in this chat's browser. Open one first (browser_open).")
    const grabNow = staged ? () => grabRect(staged.rect) : inBrowser ? () => grabScreencast(browser) : grab
    lastFrame = null
    // The page pushes its frames, so each is there at once: a picture asked for per frame is what made recordings choppy.
    if (inBrowser) {
      await browser.startFrames()
      for (let waited = 0; !browser.latestFrame() && waited < 1500; waited += 50) await sleep(50)
    }
    await sleep(delay * 1000)
    // Sound is only ever in a video, and is taken from now on.
    listening = (format === 'mp4' || format === 'webm') && audio ? listen() : null
    // The page's own sound, which is in another process: copied by a script in it, and fetched as the clip runs.
    let pageSound: ReturnType<typeof setInterval> | undefined
    if (inBrowser) {
      if (listening) {
        await startPageAudio(browser.devtools, activate)
        const live = listening
        pageSound = setInterval(() => {
          void drainPageAudio(browser.devtools, activate)
            .then((got) => got && live.inject(got.samples, got.rate))
            .catch(() => {})
        }, 250)
      }
      if (click) {
        await clickAt(browser.devtools, click.x, click.y)
        // The page's response to the click (a sound starting, a canvas drawing) is part of the clip.
        await sleep(100)
      }
    }
    pageSoundTimer = pageSound
    const first = await grabNow()
    // Which part of each grabbed frame is kept, and how big it ends up. A panel of the window is cut out at
    // its place as it is at that moment, so a layout change meanwhile moves the cut with it.
    const wholePart = (frame: ImageData): Rect | null =>
      panel && !staged && !inBrowser ? cropBox(frame, { cssWidth: window.innerWidth, cssHeight: window.innerHeight, scale: window.devicePixelRatio }, element!.getBoundingClientRect()) : { x: 0, y: 0, w: frame.width, h: frame.height }
    // The asked-for region, inside the part that is the panel (or window): its CSS pixels turned into the frame's.
    const cutOut = (frame: ImageData): Rect | null => {
      const part = wholePart(frame)
      if (!part || !region) return part
      const cssWidth = !panel ? window.innerWidth : staged ? staged.rect.width : inBrowser ? frame.width / window.devicePixelRatio : element!.getBoundingClientRect().width
      const k = part.w / cssWidth
      const x = Math.min(part.w - 2, Math.round(region.x * k))
      const y = Math.min(part.h - 2, Math.round(region.y * k))
      return { x: part.x + x, y: part.y + y, w: Math.max(2, Math.min(part.w - x, Math.round(region.width * k))), h: Math.max(2, Math.min(part.h - y, Math.round(region.height * k))) }
    }
    const box = cutOut(first)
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
    let lastBox = box
    const draw = (frame: ImageData) => {
      // A frame can be another size when a panel was resized meanwhile.
      if (source.canvas.width !== frame.width || source.canvas.height !== frame.height) {
        source.canvas.width = frame.width
        source.canvas.height = frame.height
      }
      source.draw.putImageData(frame, 0, 0)
      const part = cutOut(frame) ?? lastBox
      lastBox = part
      // Fitted into the clip's size, with bars where the shape differs.
      const fit = Math.min(width / part.w, height / part.h)
      const w = Math.round(part.w * fit)
      const h = Math.round(part.h * fit)
      small.draw.clearRect(0, 0, width, height)
      small.draw.drawImage(source.canvas, part.x, part.y, part.w, part.h, Math.round((width - w) / 2), Math.round((height - h) / 2), w, h)
    }

    draw(first)
    const encoder = encoderFor(format, small, listening?.track)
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
    const waiting: { frame: Promise<ImageData>; at: number; began: number }[] = []
    let grabTotal = 0
    let grabbed = 0
    let next = 1000 / fps
    let resized = false
    while (!resized) {
      const now = performance.now() - start
      const over = now >= seconds * 1000
      if (!over && waiting.length < IN_FLIGHT && now >= next) {
        const frame = grabNow()
        // Awaited below; this only stops a failure being reported as unhandled meanwhile.
        frame.catch(() => {})
        waiting.push({ frame, at: now, began: performance.now() })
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
      grabTotal += performance.now() - oldest.began
      grabbed++
      // Resized part way through: the frames wouldn't line up, so stop here.
      // A panel is cut out of each frame as it is then, so it can change size; the whole window can't.
      resized = !panel && (frame.width !== first.width || frame.height !== first.height)
      if (resized) break
      draw(frame)
      add(oldest.at)
    }
    const end = resized ? last : seconds * 1000
    // The end of the recording is always among the stills.
    if (stills > 0 && taken.at(-1)?.at !== last) keepStill(last)

    if (inBrowser && listening) {
      clearInterval(pageSound)
      // What the page played since the last fetch.
      const rest = await drainPageAudio(browser.devtools, activate).catch(() => null)
      if (rest) listening.inject(rest.samples, rest.rate)
      await sleep(300)
    }
    const finishing = performance.now()
    const bytes = await encoder.finish(end)
    const encodeMs = Math.round(performance.now() - finishing)
    const sound: RecordedSound = !encoder.audio || !listening ? 'none' : listening.peak() > SILENCE ? 'heard' : 'silent'
    if (bytes.length > MAX_BYTES) {
      throw new Error(`The recording came out larger than ${MAX_BYTES / 1024 / 1024} MB. Record fewer seconds or one panel, or use mp4, which is much smaller when a lot moves.`)
    }
    return {
      file: { mediaType: mediaTypeOf(format), data: toBase64(bytes) },
      stills: await Promise.all(taken.slice(-stills || taken.length).map(async ({ png, at }) => ({ mediaType: 'image/png', data: toBase64(await png), at: Math.round(at / 100) / 10 }))),
      width,
      height,
      frames,
      sound,
      seconds: Math.round(end / 100) / 10,
      grabMs: grabbed ? Math.round(grabTotal / grabbed) : 0,
      encodeMs,
    }
  } finally {
    clearInterval(pageSoundTimer)
    if (inBrowser) {
      void stopPageAudio(useBrowser().pageFor(chat).devtools)
      void useBrowser().pageFor(chat).stopFrames()
    }
    listening?.stop()
    staged?.release()
    if (staged && !wasVisible) plugins.setPanelVisible(panel!, false)
    recording = false
  }
}
