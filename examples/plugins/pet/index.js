// A pixel cat on the message box. It uses an overlay on the chat: everything the overlay
// measures is in the same coordinates as its canvas.

const BODY = [
  '..........X.X',
  '..........XXX',
  'X.........XoX',
  'X.........XXX',
  '.XXXXXXXXXXX.',
  '..XXXXXXXXXX.',
]
// Two pairs of legs, swapped while walking.
const FRAMES = [
  [...BODY, '..X.X...X.X..', '..X.X...X.X..'],
  [...BODY, '...X.X.X.X...', '..X...X...X..'],
]
const PIXEL = 3
const WIDTH = FRAMES[0][0].length * PIXEL
const HEIGHT = FRAMES[0].length * PIXEL

export function activate(api) {
  const overlay = api.ui.overlay({ over: 'chat' })
  /** The top of the message box, in the overlay's coordinates. */
  let floor = null
  let x = 0
  let direction = 1
  let walked = 0

  overlay.onDidChange(() => (floor = overlay.rect('chat.composer')))

  overlay.onFrame((seconds) => {
    const ctx = overlay.canvas()
    ctx.clearRect(0, 0, overlay.width, overlay.height)
    if (!floor) return

    const hurry = api.app.activity().kind === 'idle' ? 1 : 3
    const step = api.app.reducedMotion() ? 0 : api.settings.get('speed') * hurry * seconds
    x += direction * step
    walked += step
    const furthest = floor.width - WIDTH
    if (x >= furthest) direction = -1
    if (x <= 0) direction = 1
    x = Math.max(0, Math.min(x, furthest))

    const frame = FRAMES[Math.floor(walked / 8) % FRAMES.length]
    const left = Math.round(floor.x + x)
    const top = Math.round(floor.y - HEIGHT)
    ctx.fillStyle = api.themes.token('accent')
    frame.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) {
        // The art faces right: mirror it to walk left.
        const pixel = row[direction > 0 ? c : row.length - 1 - c]
        if (pixel === 'X') ctx.fillRect(left + c * PIXEL, top + r * PIXEL, PIXEL, PIXEL)
      }
    })
  })
}
