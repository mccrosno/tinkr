// Pixels in and out of Electron: window icons (`set_window_icon`) and window pictures (`capture_window`, `capture_frame`).
// Electron's bitmaps are BGRA; the page's are RGBA.

/** The side of a square RGBA picture, if the bytes are one of a believable size (a port of `side` in window_icon.rs). */
function iconSide(rgba) {
  const n = rgba && typeof rgba.length === 'number' ? rgba.length : -1
  const pixels = Math.floor(n / 4)
  const side = Math.floor(Math.sqrt(pixels))
  if (n < 0 || n % 4 !== 0 || side * side !== pixels || side < 8 || side > 256) throw 'not a square RGBA icon'
  return side
}

/** RGBA bytes (any array of numbers) -> the BGRA Buffer `nativeImage.createFromBitmap` wants. */
function rgbaToBgra(rgba) {
  const out = Buffer.alloc(rgba.length)
  for (let i = 0; i < rgba.length; i += 4) { out[i] = rgba[i + 2]; out[i + 1] = rgba[i + 1]; out[i + 2] = rgba[i]; out[i + 3] = rgba[i + 3] }
  return out
}

/** The frame `capture_frame` returns: width and height (4 bytes each, smallest first), then RGBA pixels, not premultiplied. `bgra` is premultiplied, as Skia makes it. */
function rawFrame(width, height, bgra) {
  const out = Buffer.alloc(8 + width * height * 4)
  out.writeUInt32LE(width, 0); out.writeUInt32LE(height, 4)
  for (let i = 0, o = 8; i < width * height * 4; i += 4, o += 4) {
    const a = bgra[i + 3]
    const un = a === 255 || a === 0 ? (v) => v : (v) => Math.min(255, Math.round((v * 255) / a))
    out[o] = un(bgra[i + 2]); out[o + 1] = un(bgra[i + 1]); out[o + 2] = un(bgra[i]); out[o + 3] = a
  }
  return out
}

module.exports = { iconSide, rgbaToBgra, rawFrame }
