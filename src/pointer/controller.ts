// The page's rules for holding and moving the pointer: who may start a hold, and what
// ends one. Rust enforces the rules that matter if the page is stuck (see pointer.rs);
// these add what only the page knows, such as plugins and Claude's cards.
//
// Nothing here touches the DOM (it's handed a `PointerPage`), so every rule is tested.

import type { Disposable, PointerHold, PointerReleaseReason, Rect, Target } from '../plugins/api'
import { intersect } from '../ui/geometry'
import type { NativeEvent, PointerNative } from './native'

/** How often a hold tells Rust the page is alive. Rust lets go after 600 ms of silence. */
export const HEARTBEAT_MS = 100

/** What the controller needs to know about the window. See page.ts. */
export interface PointerPage {
  scale(): number
  viewport(): Rect
  focused(): boolean
  /** Is the main button down, from a press that started on this plugin's overlay? */
  pressedOn(plugin: string): boolean
  /** A number that changes with every press of the main button. */
  press(): number
  anyButtonDown(): boolean
  /** The window's minimize, maximize and close buttons. */
  windowButtons(): Rect[]
  /** The cards on screen that are waiting for the user's answer. */
  pendingCards(): Rect[]
  /** The middle of the visible part of the first match, or null. */
  centreOf(target: Target): { x: number; y: number } | null
  /** Call `end` when something happens that frees the pointer; returns how to stop. */
  watchEnd(end: (reason: PointerReleaseReason) => void): () => void
  every(ms: number, run: () => void): () => void
  now(): number
}

/** What a hold needs from the overlay it was made on. */
export interface HoldOwner {
  plugin: string
  /** The overlay's place in the window, or null once it has gone or is off screen. */
  origin(): { x: number; y: number } | null
  /** A plugin callback wrapped so that it throwing is logged and reported to `failed`. */
  guard<A extends unknown[]>(what: string, fn: (...args: A) => unknown): (...args: A) => void
  warn(message: string): void
}

/** Why a move or hold was refused, in words. */
const REFUSALS: Record<string, string> = {
  unsupported: "this system can't do it",
  blur: "Tinkr isn't the window in front",
  buttonUp: 'the mouse button is no longer down',
  buttonDown: 'a mouse button is down',
  held: 'the pointer is being held',
  outside: "that's outside Tinkr's window",
  userMoved: 'the user moved the mouse, so Tinkr leaves it alone for a few seconds',
  card: 'a card is waiting for the user, or that spot is on one',
  windowButtons: "that's on the window buttons",
  noTarget: "there's nothing there on screen",
  released: 'the hold has ended',
}

export const refusal = (reason: string) => REFUSALS[reason] ?? reason

const overlaps = (a: Rect, others: Rect[]) => others.some((b) => !!intersect(a, b))
const contains = (r: Rect, x: number, y: number) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height

class Hold {
  private ended: PointerReleaseReason | null = null
  private pushListeners = new Set<(e: { dx: number; dy: number; time: number }) => void>()
  private releaseListeners = new Set<(reason: PointerReleaseReason) => void>()
  /** Rust's id for the hold; null if it refused. Calls wait their turn behind it. */
  private id: Promise<number | null>
  private stops: (() => void)[] = []
  /** Turns Windows' event clock into the page's (`event.timeStamp`). */
  private clockOffset: number | null = null

  constructor(
    private native: PointerNative,
    private page: PointerPage,
    readonly owner: HoldOwner,
    area: Rect,
    private onEnd: (reason: PointerReleaseReason) => void,
  ) {
    this.stops.push(page.watchEnd((reason) => this.end(reason)))
    this.stops.push(page.every(HEARTBEAT_MS, () => this.beat()))
    this.id = native.hold(area, page.scale(), (e) => this.receive(e)).catch((e) => {
      owner.warn(`the pointer wasn't held: ${refusal(String(e))}`)
      this.end('refused', false)
      return null
    })
  }

  get active() {
    return this.ended === null
  }

  /** Run `call` with Rust's id, once there is one. */
  private withId(call: (id: number) => Promise<void>) {
    void this.id.then((id) => (id === null ? undefined : call(id))).catch((e) => this.owner.warn(`pointer: ${refusal(String(e))}`))
  }

  private beat() {
    if (!this.owner.origin()) this.end('unloaded')
    else if (this.page.pendingCards().length) this.end('card')
    else this.withId((id) => (this.active ? this.native.alive(id) : Promise.resolve()))
  }

  private receive(event: NativeEvent) {
    if (!this.active) return
    if (event.type === 'released') {
      this.end(event.reason as PointerReleaseReason, false)
      return
    }
    this.clockOffset ??= this.page.now() - event.time
    const push = { dx: event.dx, dy: event.dy, time: event.time + this.clockOffset }
    for (const listener of [...this.pushListeners]) listener(push)
  }

  /** `tellRust` is false when Rust ended it, or never started it. */
  end(reason: PointerReleaseReason, tellRust = true) {
    if (this.ended !== null) return
    this.ended = reason
    for (const stop of this.stops.splice(0)) stop()
    if (tellRust) this.withId((id) => this.native.release(id))
    this.pushListeners.clear()
    const listeners = [...this.releaseListeners]
    this.releaseListeners.clear()
    this.onEnd(reason)
    for (const listener of listeners) listener(reason)
  }

  /** The plugin's area (overlay coordinates) in the window, or null if it can't be held. */
  place(rect: Rect): Rect | null {
    return placeArea(this.page, this.owner, rect)
  }

  api(): PointerHold {
    const hold = this
    return {
      get active() {
        return hold.active
      },
      set(rect) {
        const area = hold.active ? hold.place(rect) : null
        if (!area) return false
        hold.withId((id) => (hold.active ? hold.native.area(id, area, hold.page.scale()) : Promise.resolve()))
        return true
      },
      moveTo(point) {
        const origin = hold.owner.origin()
        if (!hold.active || !origin) return
        const x = origin.x + point.x
        const y = origin.y + point.y
        hold.withId((id) => (hold.active ? hold.native.move(x, y, hold.page.scale(), id) : Promise.resolve()))
      },
      onPush(listener) {
        const tell = hold.owner.guard('a pointer onPush listener', listener)
        if (hold.active) hold.pushListeners.add(tell)
        return { dispose: () => void hold.pushListeners.delete(tell) }
      },
      onRelease(listener): Disposable {
        const tell = hold.owner.guard('a pointer onRelease listener', listener)
        if (hold.ended === null) hold.releaseListeners.add(tell)
        // Already over: say so soon, so the plugin doesn't wait for ever.
        else queueMicrotask(() => tell(hold.ended!))
        return { dispose: () => void hold.releaseListeners.delete(tell) }
      },
      release: () => hold.end('released'),
    }
  }
}

/** An area in overlay coordinates, cut to the window; null if a hold may not use it. */
function placeArea(page: PointerPage, owner: HoldOwner, rect: Rect): Rect | null {
  const origin = owner.origin()
  if (!origin || !rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return null
  const area = intersect({ x: origin.x + rect.x, y: origin.y + rect.y, width: rect.width, height: rect.height }, page.viewport())
  if (!area || area.width < 1 || area.height < 1) return null
  if (overlaps(area, page.windowButtons())) {
    owner.warn(`the pointer wasn't held: ${refusal('windowButtons')}`)
    return null
  }
  return area
}

/** The plugin ended its own hold, so it may take another during the same press. */
const OWN_ENDS: PointerReleaseReason[] = ['released', 'replaced']

export class PointerController {
  private current: Hold | null = null
  /** A press whose hold Tinkr ended: it can't be used for another. */
  private spent: number | null = null
  private isSupported = false

  constructor(
    private native: PointerNative,
    private page: PointerPage,
  ) {}

  /** Ask Rust whether this system can do it. Before plugins load. */
  async init() {
    this.isSupported = await this.native.supported().catch(() => false)
  }

  get supported() {
    return this.isSupported
  }

  /** Hold the pointer for a plugin, or null if the rules don't allow it now. */
  confine(owner: HoldOwner, rect: Rect): PointerHold | null {
    if (!this.isSupported || !this.page.focused() || !this.page.pressedOn(owner.plugin)) return null
    // Escape and the rest are the user's way out: a plugin can't just take the pointer back.
    const press = this.page.press()
    if (press === this.spent) return null
    // A card waiting for an answer must never be out of reach.
    if (this.page.pendingCards().length) return null
    const area = placeArea(this.page, owner, rect)
    if (!area) return null
    this.current?.end('replaced')
    const hold: Hold = new Hold(this.native, this.page, owner, area, (reason) => {
      if (!OWN_ENDS.includes(reason)) this.spent = press
      if (this.current === hold) this.current = null
    })
    this.current = hold
    return hold.api()
  }

  /** Move the pointer to a spot in the window. Rejects with the reason it couldn't. */
  async move(to: { x: number; y: number } | Target): Promise<void> {
    if (!this.isSupported) throw new Error(refusal('unsupported'))
    const isPoint = typeof to === 'object' && to !== null && 'x' in to && 'y' in to && !('getBoundingClientRect' in to)
    const point = isPoint ? (to as { x: number; y: number }) : this.page.centreOf(to as Target)
    if (!point) throw new Error(refusal('noTarget'))
    const { x, y } = point
    if (!Number.isFinite(x) || !Number.isFinite(y) || !contains(this.page.viewport(), x, y)) throw new Error(refusal('outside'))
    if (!this.page.focused()) throw new Error(refusal('blur'))
    if (this.current) throw new Error(refusal('held'))
    if (this.page.anyButtonDown()) throw new Error(refusal('buttonDown'))
    // Never onto something the user's next click would answer or close.
    if (this.page.pendingCards().some((r) => contains(r, x, y))) throw new Error(refusal('card'))
    if (this.page.windowButtons().some((r) => contains(r, x, y))) throw new Error(refusal('windowButtons'))
    await this.native.move(x, y, this.page.scale(), null).catch((e) => {
      throw new Error(refusal(String(e)))
    })
  }

  /** Free the pointer if this plugin holds it (it was unloaded, or it threw). */
  releasePlugin(plugin: string, reason: PointerReleaseReason) {
    if (this.current?.owner.plugin === plugin) this.current.end(reason)
  }
}
