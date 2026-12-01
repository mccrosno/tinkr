// A ball in the conversation that bounces off its lines of text. The lines are read when
// something changes, and the ball is moved every frame.

const RADIUS = 10
const MAX_SPEED = 600
/** How much speed a bounce keeps. */
const BOUNCE = 0.9

export function activate(api) {
  const overlay = api.ui.overlay({ over: 'chat.messages' })
  const ball = { x: 40, y: 40, vx: 180, vy: 0 }
  let lines = []
  let wasDown = false

  overlay.onDidChange(() => (lines = overlay.textRects('chat.messages')))

  /** Bounce off a rectangle: away from the point of it nearest the ball's middle. */
  function hit(rect) {
    const nearX = Math.max(rect.x, Math.min(ball.x, rect.x + rect.width))
    const nearY = Math.max(rect.y, Math.min(ball.y, rect.y + rect.height))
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
    if (towards < 0) {
      ball.vx -= (1 + BOUNCE) * towards * nx
      ball.vy -= (1 + BOUNCE) * towards * ny
    }
  }

  function move(seconds) {
    ball.vy += api.settings.get('gravity') * seconds
    ball.vx = Math.max(-MAX_SPEED, Math.min(ball.vx, MAX_SPEED))
    ball.vy = Math.max(-MAX_SPEED, Math.min(ball.vy, MAX_SPEED))
    ball.x += ball.vx * seconds
    ball.y += ball.vy * seconds
    for (const line of lines) hit(line)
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

    if (!api.app.reducedMotion()) {
      // Small steps, so a fast ball doesn't pass through a thin line.
      const steps = Math.ceil((MAX_SPEED * seconds) / (RADIUS / 2)) || 1
      for (let i = 0; i < steps; i++) move(seconds / steps)
    }

    const ctx = overlay.canvas()
    ctx.clearRect(0, 0, overlay.width, overlay.height)
    ctx.fillStyle = api.themes.token('accent')
    ctx.beginPath()
    ctx.arc(ball.x, ball.y, RADIUS, 0, Math.PI * 2)
    ctx.fill()
  })
}
