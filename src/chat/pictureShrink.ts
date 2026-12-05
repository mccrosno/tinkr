// Shrinking a picture to what Claude takes, in the webview (a canvas does the work, so
// nothing extra is installed). Used for pictures `needsShrinking` says are too big.

import { claudeSize, PICTURE_BASE64_MOST, base64Length, type PictureSize } from './pictureSize'

export interface ShrunkPicture {
  bytes: Uint8Array
  mediaType: 'image/png' | 'image/jpeg'
  size: PictureSize
  /** The picture's own size, before shrinking. */
  from: PictureSize
}

/** The picture drawn, turned upright by its EXIF orientation as the API would. */
async function decode(file: Blob): Promise<{ source: CanvasImageSource; size: PictureSize; done(): void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      return { source: bitmap, size: { width: bitmap.width, height: bitmap.height }, done: () => bitmap.close() }
    } catch {
      // Some engines can't take every format here; an <img> can.
    }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return { source: img, size: { width: img.naturalWidth, height: img.naturalHeight }, done: () => URL.revokeObjectURL(url) }
  } catch (e) {
    URL.revokeObjectURL(url)
    throw e
  }
}

function canvas({ width, height }: PictureSize) {
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  return c
}

/**
 * Draw `source` at `size`. A big reduction is done in halves, as one step from far bigger
 * skips pixels and makes fine lines and text shimmer.
 */
function drawAt(source: CanvasImageSource, from: PictureSize, size: PictureSize) {
  let current: CanvasImageSource = source
  let at = from
  while (at.width >= size.width * 2 && at.height >= size.height * 2) {
    const half = { width: Math.ceil(at.width / 2), height: Math.ceil(at.height / 2) }
    const step = canvas(half)
    const ctx = step.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(current, 0, 0, half.width, half.height)
    current = step
    at = half
  }
  const out = canvas(size)
  const ctx = out.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(current, 0, 0, size.width, size.height)
  return out
}

function encode(c: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Uint8Array>((resolve, reject) =>
    c.toBlob(
      (blob) => (blob ? blob.arrayBuffer().then((b) => resolve(new Uint8Array(b)), reject) : reject(new Error('the picture could not be encoded'))),
      type,
      quality,
    ),
  )
}

const fits = (bytes: Uint8Array) => base64Length(bytes.length) <= PICTURE_BASE64_MOST

/**
 * The picture at the size Claude would shrink it to, in at most `PICTURE_BASE64_MOST` of
 * base64. Screenshots and drawings (PNG, GIF, WebP) stay PNG, which keeps text sharp, unless
 * that is still too big; photos (JPEG), and PNGs that are too big, become JPEG. Throws if the
 * picture can't be read.
 */
export async function shrinkPicture(file: Blob, mediaType: string): Promise<ShrunkPicture> {
  const picture = await decode(file).catch(() => {
    throw new Error("couldn't be read as a picture.")
  })
  try {
    const size = claudeSize(picture.size.width, picture.size.height)
    const drawn = drawAt(picture.source, picture.size, size)
    if (mediaType !== 'image/jpeg') {
      const png = await encode(drawn, 'image/png')
      if (fits(png)) return { bytes: png, mediaType: 'image/png', size, from: picture.size }
    }
    // JPEG has no transparency: what was see-through comes out white, not black.
    const flat = canvas(size)
    const ctx = flat.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, size.width, size.height)
    ctx.drawImage(drawn, 0, 0)
    for (const quality of [0.92, 0.85, 0.75, 0.6, 0.45]) {
      const jpeg = await encode(flat, 'image/jpeg', quality)
      if (fits(jpeg)) return { bytes: jpeg, mediaType: 'image/jpeg', size, from: picture.size }
    }
    throw new Error("couldn't be made small enough for Claude.")
  } finally {
    picture.done()
  }
}
