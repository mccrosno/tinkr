// Holding the mouse pointer in a rectangle, and moving it, for plugins and Claude (port of src-tauri/src/pointer.rs;
// SPEC.md "Pointer notes"). Windows only: elsewhere the commands say it isn't supported.
//
// A *hold* only exists while the primary mouse button is down. The rules that end one live in the main process, not in the
// page, so they work when the page's JavaScript is stuck: the button comes up, Tinkr loses focus, Escape is pressed, or the page
// stops saying it is alive. All of the rules are here, written against a small `win32` interface so they run (and are tested)
// without Windows; `pointerWin32.cjs` is the real one.
//
// win32 = {
//   clientRect(hwnd) -> [left, top, right, bottom] in screen pixels | null     cursor() -> [x, y]
//   clip([l, t, r, b]) -> bool     unclip()     clipNow() -> [l, t, r, b]      setCursor(x, y) -> bool
//   isDown('primary' | 'left' | 'right' | 'escape') -> bool                   swapped() -> bool (left-handed mouse)
//   foreground() -> hwnd number                                              hook(onMove(x, y, time), onPrimaryUp) -> unhook()
// }

/** The page sends a heartbeat every 100 ms; this long without one means it's stuck. */
const SILENCE_MS = 600
/** If the user moves the mouse away from where we put it, no more moves for this long. */
const USER_WINS_MS = 3000
const TICK_MS = 30

/** Why a hold must end now, if it must. Checked every 30 ms. */
function whyEnd(focused, escape, buttonDown, silentForMs) {
  if (!focused) return 'blur'
  if (escape) return 'escape'
  if (!buttonDown) return 'buttonUp'
  if (silentForMs > SILENCE_MS) return 'noResponse'
  return null
}

/**
 * Remembers moves made outside a hold, so the user always wins: if they moved the mouse away from where the last move put it,
 * moves are refused for a while, and nothing can keep dragging the pointer back.
 */
class Moves {
  constructor() { this.last = null; this.blockedUntil = null } // last = [[x, y], time]
  allow(at, now) {
    if (this.blockedUntil !== null && now < this.blockedUntil) return false
    const takenBack = this.last !== null && now - this.last[1] < USER_WINS_MS && (Math.abs(at[0] - this.last[0][0]) > 2 || Math.abs(at[1] - this.last[0][1]) > 2)
    if (takenBack) { this.last = null; this.blockedUntil = now + USER_WINS_MS }
    return !takenBack
  }
}

const usable = (scale) => Number.isFinite(scale) && scale > 0
/** Rust's `f64::round`: halves go away from zero (Math.round sends -2.5 to -2). */
const round = (v) => Math.sign(v) * Math.round(Math.abs(v))
const isArea = (a) => !!a && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(a[k]))

/**
 * `win32` is null where holding isn't supported. `hwndOf()` gives Tinkr's window handle as a number. `now` is injectable for tests.
 * `setInterval` / `clearInterval` too. `send(channel, message)` delivers a hold's events to the page.
 */
function createPointer({ win32, hwndOf, now = Date.now, setInterval: every = setInterval, clearInterval: stop = clearInterval }) {
  let state = { hold: null, lastId: 0, moves: new Moves() }
  const unsupported = () => { throw 'unsupported' }

  /** The part of `area` inside the window, in screen pixels. */
  function toScreen(window, area, scale) {
    if (!isArea(area)) throw 'outside'
    const r = win32.clientRect(window)
    if (!r) throw 'noWindow'
    if (!usable(scale)) throw 'outside'
    const [left, top, right, bottom] = r
    const px = (v) => round(v * scale)
    const rect = [Math.max(left + px(area.x), left), Math.max(top + px(area.y), top), Math.min(left + px(area.x + area.width), right), Math.min(top + px(area.y + area.height), bottom)]
    if (rect[2] <= rect[0] || rect[3] <= rect[1]) throw 'outside'
    return rect
  }
  const primary = () => (win32.swapped() ? 'right' : 'left')

  /**
   * End the hold `id` (or whichever there is, for undefined) and free the pointer. With a `reason`, the page is told; without
   * one, the page asked for it.
   */
  function release(id, reason) {
    const h = state.hold
    if (!h || (id !== undefined && id !== null && id !== h.id)) return
    win32.unclip()
    state.hold = null
    h.stopWatching()
    if (reason) { try { h.events({ type: 'released', reason }) } catch { /* the page is gone: nobody to tell */ } }
  }

  /** One hold's checks, every 30 ms: the release rules, and putting the restriction back if something removed it. */
  function tick(id) {
    const h = state.hold
    if (!h || h.id !== id) return
    const reason = whyEnd(win32.foreground() === h.window, win32.isDown('escape'), win32.isDown('primary'), now() - h.alive)
    if (reason) return release(id, reason)
    const c = win32.clipNow()
    if (c.some((v, i) => v !== h.rect[i])) win32.clip(h.rect) // the windowing library removes restrictions it didn't set
  }

  return {
    supported: () => !!win32,

    hold({ area, scale, events }) {
      if (!win32) unsupported()
      const window = hwndOf()
      if (win32.foreground() !== window) throw 'blur'
      if (!win32.isDown('primary')) throw 'buttonUp'
      const rect = toScreen(window, area, scale)
      release(undefined, 'replaced')
      const id = ++state.lastId
      if (!win32.clip(rect)) throw 'failed'
      const hold = { id, window, rect, scale, alive: now(), events, stopWatching: () => {} }
      state.hold = hold
      // Sees every mouse event on the computer while a hold lasts, and nothing otherwise. It does very little: Windows waits for it.
      let unhook
      try {
        unhook = win32.hook(
          (x, y, time) => {
            // (x, y) is where the movement would put the pointer; the pointer is still at its old (held) place. The difference is what the user tried.
            const h = state.hold
            if (!h || h.id !== id) return
            const at = win32.cursor()
            try { h.events({ type: 'push', dx: (x - at[0]) / h.scale, dy: (y - at[1]) / h.scale, time }) } catch { /* the page is gone */ }
          },
          () => release(id, 'buttonUp'),
        )
      } catch { unhook = null }
      if (!unhook) { release(id, 'failed'); return id } // Rust starts the hold, then ends it with "failed" from its thread
      const timer = every(() => tick(id), TICK_MS)
      hold.stopWatching = () => { stop(timer); try { unhook() } catch { /* already removed */ } }
      return id
    },

    area({ id, area, scale }) {
      if (!win32) unsupported()
      const rect = toScreen(hwndOf(), area, scale)
      const h = state.hold
      if (!h || h.id !== id) throw 'released'
      h.rect = rect; h.scale = scale
      win32.clip(rect)
    },

    /** The page's heartbeat for a hold. */
    alive({ id }) { if (win32 && state.hold && state.hold.id === id) state.hold.alive = now() },

    release({ id }) { if (win32) release(id) },
    releaseAll() { if (win32) release(undefined) },

    move({ x, y, scale, hold }) {
      if (!win32) unsupported()
      const window = hwndOf()
      if (win32.foreground() !== window) throw 'blur'
      const r = win32.clientRect(window)
      if (!r) throw 'noWindow'
      if (!Number.isFinite(x) || !Number.isFinite(y) || !usable(scale)) throw 'outside'
      const [left, top, right, bottom] = r
      let to = [left + round(x * scale), top + round(y * scale)]
      if (hold !== null && hold !== undefined) {
        // The user is holding the button on the plugin's element: stay in the area.
        const held = state.hold && state.hold.id === hold ? state.hold : null
        if (!held) throw 'released'
        to = [Math.min(Math.max(to[0], held.rect[0]), held.rect[2] - 1), Math.min(Math.max(to[1], held.rect[1]), held.rect[3] - 1)]
      } else {
        if (to[0] < left || to[0] >= right || to[1] < top || to[1] >= bottom) throw 'outside'
        if (state.hold) throw 'held'
        // Never turn the user's click or drag into one somewhere else.
        if (win32.isDown('left') || win32.isDown('right')) throw 'buttonDown'
        if (!state.moves.allow(win32.cursor(), now())) throw 'userMoved'
      }
      if (!win32.setCursor(to[0], to[1])) throw 'failed'
      // Read it back: Windows may have adjusted it.
      if (hold === null || hold === undefined) state.moves.last = [win32.cursor(), now()]
    },
    // For tests.
    _state: () => state,
  }
}

module.exports = { createPointer, whyEnd, Moves, SILENCE_MS, USER_WINS_MS, TICK_MS }
