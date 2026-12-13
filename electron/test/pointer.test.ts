// The rules of src-tauri/src/pointer.rs, run against a fake Win32 (the real one, pointerWin32.cjs, only loads on Windows).
import { beforeEach, describe, expect, test } from 'bun:test'
/* eslint-disable @typescript-eslint/ban-ts-comment */
// @ts-ignore plain CommonJS
import { Moves, USER_WINS_MS, createPointer, whyEnd } from '../src/pointer.cjs'

const WINDOW = 77
function rig() {
  let time = 1000
  const keys: Record<string, boolean> = { left: true, right: false, escape: false }
  const w = {
    client: [100, 50, 1100, 850] as number[] | null, // 1000 x 800 at (100, 50)
    at: [500, 400], clipped: null as number[] | null, front: WINDOW, swappedMouse: false,
    onMove: null as null | ((x: number, y: number, t: number) => void), onUp: null as null | (() => void), hooked: 0, unhooked: 0, hookFails: false, clipFails: false, setFails: false,
    clientRect: () => w.client, cursor: () => [...w.at], clip(r: number[]) { if (w.clipFails) return false; w.clipped = [...r]; return true }, unclip() { w.clipped = null },
    clipNow: () => w.clipped ?? [0, 0, 2560, 1440], setCursor(x: number, y: number) { if (w.setFails) return false; w.at = [x, y]; return true },
    isDown: (k: string) => (k === 'primary' ? (w.swappedMouse ? keys.right : keys.left) : keys[k]), swapped: () => w.swappedMouse, foreground: () => w.front,
    hook(m: (x: number, y: number, t: number) => void, u: () => void) { if (w.hookFails) return null; w.hooked++; w.onMove = m; w.onUp = u; return () => { w.unhooked++ } },
  }
  let tickFn: (() => void) | null = null
  const events: any[] = []
  const p = createPointer({ win32: w, hwndOf: () => WINDOW, now: () => time, setInterval: (f: () => void) => { tickFn = f; return 1 }, clearInterval: () => { tickFn = null } })
  const hold = (area = { x: 10, y: 10, width: 100, height: 50 }, scale = 1) => p.hold({ area, scale, events: (e: any) => events.push(e) })
  return { p, w, keys, events, hold, advance: (ms: number) => { time += ms }, tick: () => tickFn?.(), hasTimer: () => tickFn !== null }
}

describe('release rules', () => {
  test('each condition ends a hold', () => {
    expect(whyEnd(true, false, true, 100)).toBeNull()
    expect(whyEnd(false, false, true, 100)).toBe('blur')
    expect(whyEnd(true, true, true, 100)).toBe('escape')
    expect(whyEnd(true, false, false, 100)).toBe('buttonUp')
    expect(whyEnd(true, false, true, 601)).toBe('noResponse')
    expect(whyEnd(true, false, true, 600)).toBeNull()
  })
  test('the user wins over repeated moves', () => {
    const m = new Moves()
    expect(m.allow([5, 5], 0)).toBe(true)
    m.last = [[100, 100], 0]
    expect(m.allow([101, 99], 16)).toBe(true)
    expect(m.allow([200, 100], 32)).toBe(false)
    expect(m.allow([200, 100], 3000)).toBe(false)
    expect(m.allow([200, 100], 3100)).toBe(true)
    m.last = [[100, 100], 0]
    expect(m.allow([500, 500], 10_000)).toBe(true)
    expect(USER_WINS_MS).toBe(3000)
  })
})

describe('unsupported', () => {
  test('without Win32 every command refuses and nothing throws on the quiet ones', () => {
    const p = createPointer({ win32: null, hwndOf: () => 1 })
    expect(p.supported()).toBe(false)
    for (const call of [() => p.hold({ area: { x: 0, y: 0, width: 1, height: 1 }, scale: 1, events: () => {} }), () => p.area({ id: 1, area: { x: 0, y: 0, width: 1, height: 1 }, scale: 1 }), () => p.move({ x: 1, y: 1, scale: 1, hold: null })]) expect(call).toThrow('unsupported')
    expect(() => { p.alive({ id: 1 }); p.release({ id: 1 }); p.releaseAll() }).not.toThrow()
  })
})

describe('hold', () => {
  let r: ReturnType<typeof rig>
  beforeEach(() => { r = rig() })

  test('starts only in front, with the primary button down, over a visible area', () => {
    r.w.front = 1; expect(() => r.hold()).toThrow('blur'); r.w.front = WINDOW
    r.keys.left = false; expect(() => r.hold()).toThrow('buttonUp'); r.keys.left = true
    r.w.client = null; expect(() => r.hold()).toThrow('noWindow'); r.w.client = [100, 50, 1100, 850]
    expect(() => r.hold({ x: 2000, y: 0, width: 10, height: 10 })).toThrow('outside')
    expect(() => r.hold({ x: 0, y: 0, width: 10, height: 10 }, 0)).toThrow('outside')
    expect(() => r.hold({ x: 0, y: 0, width: Number.NaN, height: 10 })).toThrow('outside')
    r.w.clipFails = true; expect(() => r.hold()).toThrow('failed'); r.w.clipFails = false
    expect(r.p._state().hold).toBeNull()
  })
  test('the area is clipped to the window, in screen pixels, scaled', () => {
    r.hold({ x: 10, y: 10, width: 100, height: 50 }, 1.5)
    expect(r.w.clipped).toEqual([115, 65, 265, 140])
    r.p.release({ id: 1 }); r.hold({ x: -50, y: 700, width: 2000, height: 500 })
    expect(r.w.clipped).toEqual([100, 750, 1100, 850]) // only the part inside the window
  })
  test('a half pixel rounds away from zero, as Rust does', () => {
    r.hold({ x: 0.5, y: 0.5, width: 10, height: 10 })
    expect(r.w.clipped?.slice(0, 2)).toEqual([101, 51])
  })
  test('the page is told what the user tried, in CSS pixels, and a hold ends when the button comes up', () => {
    r.hold({ x: 10, y: 10, width: 100, height: 50 }, 2)
    r.w.at = [300, 300]
    r.w.onMove!(310, 296, 42)
    expect(r.events).toEqual([{ type: 'push', dx: 5, dy: -2, time: 42 }])
    r.w.onUp!()
    expect(r.events[1]).toEqual({ type: 'released', reason: 'buttonUp' })
    expect(r.w.clipped).toBeNull()
    expect([r.w.hooked, r.w.unhooked, r.hasTimer()]).toEqual([1, 1, false])
  })
  test('the timer ends it on blur, Escape, the button, and a page that stopped answering; heartbeats keep it', () => {
    for (const [name, trip, reason] of [['blur', () => { r.w.front = 1 }, 'blur'], ['escape', () => { r.keys.escape = true }, 'escape'], ['button', () => { r.keys.left = false }, 'buttonUp'], ['silence', () => r.advance(601), 'noResponse']] as const) {
      r = rig(); const id = r.hold()
      r.advance(300); r.p.alive({ id }); r.advance(300); r.tick()
      expect(r.p._state().hold, `${name}: a heartbeat keeps it`).not.toBeNull()
      trip(); r.tick()
      expect(r.events.at(-1), name).toEqual({ type: 'released', reason })
      expect(r.p._state().hold).toBeNull()
    }
  })
  test('the restriction is put back if something removed it', () => {
    r.hold(); const want = [...r.w.clipped!]
    r.w.clipped = null; r.tick()
    expect(r.w.clipped).toEqual(want)
  })
  test('a second hold replaces the first, and is told "replaced"', () => {
    const first = r.hold(); const second = r.hold({ x: 20, y: 20, width: 30, height: 30 })
    expect(second).toBe(first + 1)
    expect(r.events).toEqual([{ type: 'released', reason: 'replaced' }])
    expect(r.w.unhooked).toBe(1)
  })
  test('a hook that cannot be installed ends the hold with "failed"', () => {
    r.w.hookFails = true
    r.hold()
    expect(r.events).toEqual([{ type: 'released', reason: 'failed' }])
    expect([r.p._state().hold, r.w.clipped]).toEqual([null, null])
  })
  test('release by the page tells nobody; releasing another id does nothing; releaseAll frees the pointer', () => {
    const id = r.hold()
    r.p.release({ id: id + 5 }); expect(r.p._state().hold).not.toBeNull()
    r.p.release({ id }); expect(r.events).toEqual([]); expect(r.w.clipped).toBeNull()
    r.hold(); r.p.releaseAll(); expect([r.p._state().hold, r.w.clipped]).toEqual([null, null])
  })
  test('a left-handed mouse: the right button is the primary one', () => {
    r.w.swappedMouse = true
    expect(() => r.hold()).toThrow('buttonUp') // physical right is up
    r.keys.right = true
    expect(() => r.hold()).not.toThrow()
    r.keys.right = false; r.tick()
    expect(r.events.at(-1)).toEqual({ type: 'released', reason: 'buttonUp' })
  })
  test('the area can change during a hold, and only for the hold that exists', () => {
    const id = r.hold()
    r.p.area({ id, area: { x: 0, y: 0, width: 50, height: 50 }, scale: 1 })
    expect(r.w.clipped).toEqual([100, 50, 150, 100])
    expect(() => r.p.area({ id: id + 1, area: { x: 0, y: 0, width: 50, height: 50 }, scale: 1 })).toThrow('released')
    expect(() => r.p.area({ id, area: { x: 5000, y: 0, width: 5, height: 5 }, scale: 1 })).toThrow('outside')
  })
})

describe('move', () => {
  let r: ReturnType<typeof rig>
  beforeEach(() => { r = rig(); r.keys.left = false })
  const to = (x: number, y: number, hold: number | null = null) => r.p.move({ x, y, scale: 1, hold })

  test('moves inside the window when nothing is held and no button is down', () => {
    to(200, 100); expect(r.w.at).toEqual([300, 150])
  })
  test('refuses outside the window, without focus, with a button down, or while a hold exists', () => {
    expect(() => to(5000, 10)).toThrow('outside'); expect(() => to(-1, 10)).toThrow('outside')
    expect(() => r.p.move({ x: Number.NaN, y: 0, scale: 1, hold: null })).toThrow('outside')
    expect(() => r.p.move({ x: 1, y: 1, scale: 0, hold: null })).toThrow('outside')
    r.w.front = 1; expect(() => to(10, 10)).toThrow('blur'); r.w.front = WINDOW
    r.keys.left = true; expect(() => to(10, 10)).toThrow('buttonDown'); r.keys.left = false
    r.keys.right = true; expect(() => to(10, 10)).toThrow('buttonDown'); r.keys.right = false
    r.w.setFails = true; expect(() => to(10, 10)).toThrow('failed'); r.w.setFails = false
    r.w.client = null; expect(() => to(10, 10)).toThrow('noWindow')
  })
  test('the user wins: moved away from where we put it, moves are refused for three seconds', () => {
    to(200, 100)
    r.w.at = [900, 700] // the user moved it
    expect(() => to(210, 100)).toThrow('userMoved')
    r.advance(2999); expect(() => to(210, 100)).toThrow('userMoved')
    r.advance(1100); expect(() => to(210, 100)).not.toThrow()
  })
  test('during a hold, moves are for that hold and stay inside its area', () => {
    r.keys.left = true
    const id = r.p.hold({ area: { x: 10, y: 10, width: 100, height: 50 }, scale: 1, events: () => {} })
    expect(() => to(10, 10)).toThrow('held')
    to(5000, 5000, id); expect(r.w.at).toEqual([209, 109]) // clamped to the last pixel of the area
    to(0, 0, id); expect(r.w.at).toEqual([110, 60])
    expect(() => to(10, 10, id + 1)).toThrow('released')
    expect(r.p._state().moves.last).toBeNull() // a held move is not remembered for "the user wins"
  })
})
