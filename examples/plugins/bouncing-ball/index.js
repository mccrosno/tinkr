// A ball in the conversation that bounces off its words, and knocks them loose when it
// hits hard. A loose word flies off, then drifts back to where it came from. The words
// are read when something changes; the ball and the loose words move every frame.

const RADIUS = 10
const MAX_SPEED = 600
/** How much speed a bounce keeps. */
const BOUNCE = 0.9
/** Hitting a word this fast (pixels a second) knocks it loose. */
const KNOCK = 150
/** Seconds a loose word flies before it starts back. */
const FLY = 0.8
/** The spring that pulls it home, and how much it's slowed so it settles without swinging. */
const PULL = 30
const DRAG = 11
const MAX_LOOSE = 30

export function activate(api) {
  const overlay = api.ui.overlay({ over: 'chat.messages' })
  const ball = { x: 40, y: 40, vx: 180, vy: 0 }
  let words = []
  let wasDown = false
  /** Words knocked loose: each with its grab, how far it is from home and how it moves. */
  const loose = new Set()

  overlay.onDidChange(() => (words = overlay.textRects('chat.messages', { by: 'word' })))

  function knock(word, vx, vy) {
    if (loose.size >= MAX_LOOSE) return
    const grab = overlay.grab(word)
    if (!grab) return
    const piece = { grab, x: 0, y: 0, vx, vy, age: 0 }
    loose.add(piece)
    // Tinkr puts a word back itself if, say, its message changes.
    grab.onDidRelease(() => loose.delete(piece))
    words = words.filter((w) => w !== word)
  }

  function drift(piece, seconds) {
    piece.age += seconds
    if (piece.age < FLY) piece.vy += api.settings.get('gravity') * seconds
    else {
      piece.vx -= (PULL * piece.x + DRAG * piece.vx) * seconds
      piece.vy -= (PULL * piece.y + DRAG * piece.vy) * seconds
    }
    piece.x += piece.vx * seconds
    piece.y += piece.vy * seconds
    if (piece.age > FLY && Math.hypot(piece.x, piece.y) < 0.5 && Math.hypot(piece.vx, piece.vy) < 5) putBack(piece)
    // The copy stays on the word's own place by itself; this moves it away from there.
    else piece.grab.el.style.translate = `${piece.x}px ${piece.y}px`
  }

  function putBack(piece) {
    piece.grab.dispose()
    loose.delete(piece)
  }

  /** Bounce off a word: away from the point of it nearest the ball's middle. */
  function hit(word) {
    const nearX = Math.max(word.x, Math.min(ball.x, word.x + word.width))
    const nearY = Math.max(word.y, Math.min(ball.y, word.y + word.height))
    let dx = ball.x - nearX
    let dy = ball.y - nearY
    let distance = Math.hypot(dx, dy)
    if (distance >= RADIUS) return
    // The middle is inside (text appeared on top of the ball): leave upwards.
    if (distance === 0) [dx, dy, distance] = [0, -1, 1]
    const nx = dx / distance
    const ny = dy / distance
    ball.x = nearX + nx * RADIUS
    ball.y = nearY + ny * RADIUS
    const towards = ball.vx * nx + ball.vy * ny
    if (towards >= 0) return
    if (-towards > KNOCK) knock(word, ball.vx * 0.6, ball.vy * 0.6)
    ball.vx -= (1 + BOUNCE) * towards * nx
    ball.vy -= (1 + BOUNCE) * towards * ny
  }

  function move(seconds) {
    ball.vy += api.settings.get('gravity') * seconds
    ball.vx = Math.max(-MAX_SPEED, Math.min(ball.vx, MAX_SPEED))
    ball.vy = Math.max(-MAX_SPEED, Math.min(ball.vy, MAX_SPEED))
    ball.x += ball.vx * seconds
    ball.y += ball.vy * seconds
    for (const word of words) hit(word)
    // The walls.
    if (ball.x < RADIUS) [ball.x, ball.vx] = [RADIUS, Math.abs(ball.vx)]
    if (ball.x > overlay.width - RADIUS) [ball.x, ball.vx] = [overlay.width - RADIUS, -Math.abs(ball.vx)]
    if (ball.y < RADIUS) [ball.y, ball.vy] = [RADIUS, Math.abs(ball.vy)]
    if (ball.y > overlay.height - RADIUS) [ball.y, ball.vy] = [overlay.height - RADIUS, -Math.abs(ball.vy) * BOUNCE]
  }

  overlay.onFrame((seconds) => {
    const mouse = overlay.pointer()
    if (mouse?.down && !wasDown && Math.hypot(mouse.x - ball.x, mouse.y - ball.y) < 60) {
      ball.vx = (ball.x - mouse.x) * 12
      ball.vy = -450
    }
    wasDown = !!mouse?.down

    if (api.app.reducedMotion()) for (const piece of loose) putBack(piece)
    else {
      // Small steps, so a fast ball doesn't pass through a thin word.
      const steps = Math.ceil((MAX_SPEED * seconds) / (RADIUS / 2)) || 1
      for (let i = 0; i < steps; i++) move(seconds / steps)
      for (const piece of loose) drift(piece, seconds)
    }

    const ctx = overlay.canvas()
    ctx.clearRect(0, 0, overlay.width, overlay.height)
    ctx.fillStyle = api.themes.token('accent')
    ctx.beginPath()
    ctx.arc(ball.x, ball.y, RADIUS, 0, Math.PI * 2)
    ctx.fill()
  })
}
