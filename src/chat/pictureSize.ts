// How big a picture is, and the size Claude would shrink it to. No decoding here: the size
// comes from the file's header, so a picture that is already small enough is sent as it is
// without being drawn. `pictureShrink.ts` does the drawing for the rest.

/**
 * What Claude sees of a picture, on its high-resolution models (Claude 4.7 and later): at most
 * 2576 px on a side and 4784 visual tokens of 28 × 28 px (about 3.75 megapixels). The API
 * shrinks anything bigger to fit, so a picture shrunk to this size first loses nothing Claude
 * would have seen. Older models shrink further on their own.
 */
export const CLAUDE_PICTURE = { edge: 2576, tokens: 4784 }

/**
 * The most base64 one picture may be sent as. The Claude API takes 10 MB, but 5 MB is what
 * Claude Code itself keeps pictures under, and what Bedrock and Google Cloud take.
 */
export const PICTURE_BASE64_MOST = 5 * 1024 * 1024

export interface PictureSize {
  width: number
  height: number
}

/** Visual tokens a picture costs: one for each 28 × 28 px patch. */
export const pictureTokens = (width: number, height: number) => Math.ceil(width / 28) * Math.ceil(height / 28)

/** Round half to even, as the API does (Math.round rounds halves up). */
function roundHalfEven(value: number) {
  const floor = Math.floor(value)
  if (value - floor !== 0.5) return Math.round(value)
  return floor % 2 === 0 ? floor : floor + 1
}

/**
 * The size Claude shrinks a picture to: the largest with the same proportions within both
 * limits. Unchanged if it already fits. The API's reference implementation, from
 * https://platform.claude.com/docs/en/build-with-claude/vision-coordinates.
 */
export function claudeSize(width: number, height: number, limits = CLAUDE_PICTURE): PictureSize {
  const fits = (w: number, h: number) => Math.ceil(w / 28) * 28 <= limits.edge && Math.ceil(h / 28) * 28 <= limits.edge && pictureTokens(w, h) <= limits.tokens
  if (fits(width, height)) return { width, height }
  if (height > width) {
    const turned = claudeSize(height, width, limits)
    return { width: turned.height, height: turned.width }
  }
  // Search along the long side for the largest size that fits.
  const aspect = width / height
  let lo = 1 // always fits
  let hi = width // never fits
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (fits(mid, Math.max(roundHalfEven(mid / aspect), 1))) lo = mid
    else hi = mid
  }
  return { width: lo, height: Math.max(roundHalfEven(lo / aspect), 1) }
}

/** Base64 length of `bytes` bytes. */
export const base64Length = (bytes: number) => Math.ceil(bytes / 3) * 4

/**
 * Must this picture be shrunk before it goes to Claude? Yes if it's bigger than Claude sees
 * or than it may be sent as. A picture whose size can't be read from its header goes as it
 * is when small enough (Claude says so if it can't read it either).
 */
export function needsShrinking(size: PictureSize | null, bytes: number) {
  if (base64Length(bytes) > PICTURE_BASE64_MOST) return true
  if (!size) return false
  const fitted = claudeSize(size.width, size.height)
  return fitted.width !== size.width || fitted.height !== size.height
}

const u16be = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!
const u16le = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8)
const u24le = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16)
const u32be = (b: Uint8Array, i: number) => ((b[i]! << 24) >>> 0) + ((b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!)
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n))

/**
 * A PNG, JPEG, GIF or WebP picture's size in pixels, read from its header; null if the
 * bytes aren't one of those. A JPEG turned by its EXIF orientation reports its stored size,
 * which is the same for the limits: they don't care which side is the long one.
 */
export function pictureSize(b: Uint8Array): PictureSize | null {
  const valid = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null)
  if (b.length >= 24 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && ascii(b, 12, 4) === 'IHDR') return valid(u32be(b, 16), u32be(b, 20))
  if (b.length >= 10 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) return valid(u16le(b, 6), u16le(b, 8))
  if (b.length >= 30 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') {
    const chunk = ascii(b, 12, 4)
    if (chunk === 'VP8 ') return valid(u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff)
    if (chunk === 'VP8L' && b[20] === 0x2f) {
      const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24)
      return valid((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
    }
    if (chunk === 'VP8X') return valid(u24le(b, 24) + 1, u24le(b, 27) + 1)
    return null
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // Walk the segments to the frame header (SOF0 to SOF15, except DHT, JPG and DAC).
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null
      const marker = b[i + 1]!
      if (marker === 0xff) {
        i++ // fill byte
        continue
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2 // no length
        continue
      }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return valid(u16be(b, i + 7), u16be(b, i + 5))
      if (marker === 0xd9 || marker === 0xda) return null // the end, or the picture data, before any frame header
      i += 2 + u16be(b, i + 2)
    }
  }
  return null
}
