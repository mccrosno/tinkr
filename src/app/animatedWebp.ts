// Building an animated WebP from still ones. The webview can encode a WebP picture but not
// an animation; the animation format is only a container around those pictures, so it is
// put together here (https://developers.google.com/speed/webp/docs/riff_container).
// Pure: tested in test/recording.test.ts.

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * The part of the picture that differs between two frames of `width` x `height` pixels (one
 * number per pixel), or null if nothing does. Its left and top are even, which is all an
 * animated WebP can place a frame at.
 */
export function changedRect(before: Uint32Array, after: Uint32Array, width: number, height: number): Rect | null {
  let left = width
  let right = -1
  let top = -1
  let bottom = -1
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      if (before[row + x] === after[row + x]) continue
      if (top < 0) top = y
      bottom = y
      if (x < left) left = x
      if (x > right) right = x
    }
  }
  if (top < 0) return null
  const x = left - (left % 2)
  const y = top - (top % 2)
  return { x, y, w: right + 1 - x, h: bottom + 1 - y }
}

export interface Frame {
  /** The changed part, encoded as a still WebP file of exactly `rect`'s size. */
  webp: Uint8Array
  rect: Rect
  /** How long it stays before the next one, in milliseconds. */
  ms: number
}

const text = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
/** A number as `bytes` bytes, smallest first. */
const number = (value: number, bytes: number) => Uint8Array.from({ length: bytes }, (_, i) => (value >>> (8 * i)) & 0xff)

function join(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** A RIFF chunk: name, length, content, and a zero byte if the length is odd. */
const chunk = (name: string, content: Uint8Array) => join([text(name), number(content.length, 4), content, new Uint8Array(content.length % 2)])

/** The chunks of a still WebP that hold its pixels (not its header or color profile). */
function pixelChunks(webp: Uint8Array) {
  const name = (at: number) => String.fromCharCode(...webp.subarray(at, at + 4))
  if (name(0) !== 'RIFF' || name(8) !== 'WEBP') throw new Error("This system can't encode WebP pictures.")
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength)
  const found: Uint8Array[] = []
  for (let at = 12; at + 8 <= webp.length; ) {
    const length = view.getUint32(at + 4, true)
    const end = at + 8 + length + (length % 2)
    if (['ALPH', 'VP8 ', 'VP8L'].includes(name(at))) found.push(chunk(name(at), webp.subarray(at + 8, at + 8 + length)))
    at = end
  }
  return join(found)
}

/** An animation that loops for ever. The first frame must cover the whole picture. */
export function animatedWebp(frames: Frame[], width: number, height: number): Uint8Array {
  // Flags: 0x02 = animated. Sizes are stored as one less than they are.
  const header = chunk('VP8X', join([number(0x02, 4), number(width - 1, 3), number(height - 1, 3)]))
  // A background color (unused, as the first frame covers everything) and 0 = loop for ever.
  const animation = chunk('ANIM', join([number(0, 4), number(0, 2)]))
  const body = frames.map(({ webp, rect, ms }) =>
    // Last byte 0x02: replace the pixels under the frame rather than blending over them.
    chunk('ANMF', join([number(rect.x / 2, 3), number(rect.y / 2, 3), number(rect.w - 1, 3), number(rect.h - 1, 3), number(ms, 3), number(0x02, 1), pixelChunks(webp)])),
  )
  const content = join([text('WEBP'), header, animation, ...body])
  return join([text('RIFF'), number(content.length, 4), content])
}
