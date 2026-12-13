// Arming and the pending watch, for protected targets: the Stop button now, the permission
// and question cards in step 5 (docs/design/skins-3.1.0.md §3.2).
//
//  - Arming. An action's handlers don't run, and its element says aria-disabled="true" and
//    data-tk-state="checking", until the first geometric check passes (one frame). So a
//    covered or shrunk button is never live, not even for that frame.
//  - The pending watch. While the target is on screen, any change to what the skin drew that
//    Tinkr didn't make disarms the actions and checks again: the structure at once, the
//    geometry on the next frame. A skin that changes the button after it was checked is
//    caught, which a one-off check would miss. Every 2 s the geometry is checked again too
//    (a theme's CSS can change without touching the skin's elements).
//  - Settling. A geometric failure keeps the actions off and checks again, and only counts
//    once it has lasted `settleMs`: a row fading in or a panel sliding open is passing, not a
//    skin hiding the button. An action scrolled out of view is waiting, never a failure; it is
//    checked again whenever anything scrolls. So is one whose card is still animating (a
//    theme's rows rising in, which stand still at their first frame while the window is in
//    the background, found in the app).

import type { Bundle } from '../model/bundle'
import { WAITING, type SkinProblem } from './conformance'

/** The attributes Tinkr owns on an action while it is checked. */
const GATE: Record<string, string> = { 'aria-disabled': 'true', 'data-tk-state': 'checking' }
export const RECHECK_MS = 2000
/** How long a geometric failure has to last before it counts (the host's default). */
export const SETTLE_MS = 400
const RETRY_MS = 100

export interface ProtectOptions {
  root: Element
  /** The action bundles' keys, now. */
  keys(): readonly string[]
  bundle(key: string): Bundle | undefined
  el(key: string): Element | undefined
  structural(): SkinProblem[]
  geometric(): SkinProblem[]
  frame(fn: () => void): () => void
  /** A check failed: the host falls back (or, already on Tinkr's look, keeps the actions inert). */
  fail(problems: SkinProblem[]): void
  signal: AbortSignal
  /** How long a geometric failure must last to count; 0 fails at once (tests). */
  settleMs?: number
  /** Still animating (Geometry.moving): a failure now waits, like one scrolled out of view. */
  moving?(): boolean
}

export interface Protection {
  /** May this key's handlers run now? */
  armed(key: string): boolean
  /** The host itself just changed the DOM (a patch): not the skin's doing. Checks again. */
  ownWrites(): void
  /** Attributes the structural check should leave to Tinkr while disarmed. */
  owned(key: string, attr: string): boolean
  /** Check the geometry again on the next frame (the plain look was just put on). */
  recheck(): void
  readonly isArmed: boolean
}

export function protect(o: ProtectOptions): Protection {
  let armed = false
  let cancelFrame: (() => void) | null = null
  const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => changed())

  function write(on: boolean) {
    for (const key of o.keys()) {
      const el = o.el(key)
      if (!el) continue
      for (const [name, value] of Object.entries(GATE)) {
        const want = on ? (o.bundle(key)?.attrs[name] ?? null) : value
        if (want === null) el.removeAttribute(name)
        else if (el.getAttribute(name) !== want) el.setAttribute(name, want)
      }
    }
    observer?.takeRecords() // our own writes
  }

  function disarm() {
    armed = false
    write(false)
  }

  let failingSince: number | null = null
  let retry: ReturnType<typeof setTimeout> | null = null
  let waitingForScroll = false
  const onScroll = () => later()
  function waitForScroll(on: boolean) {
    if (on === waitingForScroll || typeof document === 'undefined') return
    waitingForScroll = on
    if (on) document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    else document.removeEventListener('scroll', onScroll, { capture: true })
  }

  function check() {
    cancelFrame = null
    if (o.signal.aborted) return
    // Not in the page (a panel kept alive while closed): nothing to measure, and nothing anyone
    // can click. It stays unarmed until it is shown again.
    if (!o.root.isConnected) return disarm()
    const problems = o.geometric()
    const real = problems.filter((p) => !WAITING.has(p.check))
    waitForScroll(problems.length > 0 && real.length < problems.length)
    if (!problems.length) {
      failingSince = null
      if (!armed) {
        armed = true
        write(true)
      }
      return
    }
    disarm()
    if (!real.length) return void (failingSince = null)
    if (o.moving?.()) {
      // On its way in: not a failure yet, and the settling starts once it has stopped.
      failingSince = null
      if (retry === null) retry = setTimeout(() => ((retry = null), later()), RETRY_MS)
      return
    }
    const now = Date.now()
    failingSince ??= now
    if (now - failingSince < (o.settleMs ?? SETTLE_MS)) {
      if (retry === null) retry = setTimeout(() => ((retry = null), later()), RETRY_MS)
      return
    }
    failingSince = null
    o.fail(real)
  }

  function later() {
    cancelFrame?.()
    cancelFrame = o.frame(check)
  }

  function changed() {
    if (o.signal.aborted) return
    disarm()
    const problems = o.structural()
    if (problems.length) o.fail(problems)
    else later()
  }

  disarm()
  later()
  observer?.observe(o.root, { attributes: true, childList: true, subtree: true, characterData: true })
  // Every 2 s, armed or not: a check that failed may pass once the cause is gone, and the
  // host only escalates (the plain look, then the dialog) once each.
  const timer = setInterval(check, RECHECK_MS)
  o.signal.addEventListener('abort', () => {
    observer?.disconnect()
    clearInterval(timer)
    if (retry !== null) clearTimeout(retry)
    waitForScroll(false)
    cancelFrame?.()
  }, { once: true })

  return {
    armed: () => armed,
    get isArmed() {
      return armed
    },
    ownWrites() {
      observer?.takeRecords()
      // A patch rewrote the bundles' attributes: put the gate back until the geometry is checked again.
      if (!armed) write(false)
      later()
    },
    owned: (_key, attr) => !armed && attr in GATE,
    recheck: () => later(),
  }
}
