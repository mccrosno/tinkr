// A theme's own icon, used instead of Tinkr's mark (mark.ts). The picture is loaded
// before anything shows it, so the logo and the window's icon change together, and one
// that can't be loaded leaves both with the mark.

/**
 * Where a `width` x `height` picture goes on a `size` square: whole, centered, not
 * stretched. Pixel art is only enlarged by whole multiples, so its pixels stay even.
 */
export function fitIcon(width: number, height: number, size: number, pixelated = false) {
  // An SVG with no size of its own reports 0: fill the square.
  let scale = width > 0 && height > 0 ? size / Math.max(width, height) : 0
  if (pixelated && scale > 1) scale = Math.floor(scale)
  const w = scale ? width * scale : size
  const h = scale ? height * scale : size
  const x = (size - w) / 2
  const y = (size - h) / 2
  // Whole pixels for pixel art: half a pixel off would blur or unevenly double a row.
  return { x: pixelated ? Math.floor(x) : x, y: pixelated ? Math.floor(y) : y, width: w, height: h }
}

/** The picture at `url`, ready to draw on a canvas. */
export function loadIcon(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    // Without this a plugin's picture can be shown but its pixels can't be read back.
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('the picture could not be loaded'))
    image.src = url
  })
}

/**
 * Keep up with the theme's icon: call the returned function with each theme's URL (or
 * nothing). `show` gets the picture once it's loaded, or nulls for Tinkr's mark. Only the
 * newest call counts, however long an older picture takes.
 */
export function iconFollower<T>(
  load: (url: string) => Promise<T>,
  show: (url: string | null, picture: T | null) => void,
  report: (message: string) => void,
) {
  let wanted: string | null = null
  let ready: { url: string; picture: T } | null = null
  let latest = 0
  return async (url: string | null | undefined) => {
    wanted = url || null
    const call = ++latest
    if (wanted && ready?.url !== wanted) {
      try {
        const picture = await load(wanted)
        if (call !== latest) return
        ready = { url: wanted, picture }
      } catch (error) {
        if (call !== latest) return
        report(`theme icon: ${error instanceof Error ? error.message : String(error)}`)
        wanted = null
      }
    }
    show(wanted, wanted && ready ? ready.picture : null)
  }
}
