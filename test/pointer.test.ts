// Holding and moving the pointer: who may, and everything that lets go. The window and
// Rust are fakes here; the main process's own release rules are tested in electron/test.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { movePointer } from '../src/app/pointerTool'
import type { PluginManifest, PointerReleaseReason, Rect, TinkrApi } from '../src/plugins/api'
import { approvalPrompt } from '../src/plugins/approval'
import { createApi } from '../src/plugins/host'
import { PluginLoader, type PluginSource } from '../src/plugins/loader'
import { logUncaught } from '../src/plugins/uncaught'
import { setPointerControl } from '../src/pointer'
import { PointerController, type PointerPage } from '../src/pointer/controller'
import type { NativeEvent, PointerNative } from '../src/pointer/native'
import { usePlugins } from '../src/stores/plugins'
import { useSettings } from '../src/stores/settings'
import { FakeFs } from './fakeFs'

class FakeElement {
  className = ''
  dataset: Record<string, string> = {}
  textContent = ''
  remove() {}
}
const realDocument = (globalThis as { document?: unknown }).document
beforeAll(() => {
  Object.assign(globalThis, { document: { createElement: () => new FakeElement() } })
})
afterAll(() => {
  Object.assign(globalThis, { document: realDocument })
})

class FakeNative implements PointerNative {
  calls: string[] = []
  events: ((e: NativeEvent) => void) | null = null
  refuseHold: string | null = null
  refuseMove: string | null = null
  isSupported = true
  private next = 0
  supported = async () => this.isSupported
  async hold(area: Rect, scale: number, onEvent: (e: NativeEvent) => void) {
    if (this.refuseHold) throw this.refuseHold
    this.events = onEvent
    const id = ++this.next
    this.calls.push(`hold ${id} ${area.x},${area.y} ${area.width}x${area.height} @${scale}`)
    return id
  }
  async area(id: number, area: Rect) {
    this.calls.push(`area ${id} ${area.x},${area.y} ${area.width}x${area.height}`)
  }
  async alive(id: number) {
    this.calls.push(`alive ${id}`)
  }
  async release(id: number) {
    this.calls.push(`release ${id}`)
  }
  async move(x: number, y: number, _scale: number, hold: number | null) {
    if (this.refuseMove) throw this.refuseMove
    this.calls.push(`move ${x},${y} ${hold}`)
  }
}

class FakePage implements PointerPage {
  isFocused = true
  pressed: string | null = 'pet'
  presses = 1
  press = () => this.presses
  buttons = false
  buttonRects: Rect[] = [{ x: 900, y: 0, width: 100, height: 30 }]
  cards: Rect[] = []
  private end: ((reason: PointerReleaseReason) => void) | null = null
  private timers = new Set<() => void>()
  scale = () => 1.25
  viewport = () => ({ x: 0, y: 0, width: 1000, height: 800 })
  focused = () => this.isFocused
  pressedOn = (plugin: string) => this.pressed === plugin
  anyButtonDown = () => this.buttons
  windowButtons = () => this.buttonRects
  pendingCards = () => this.cards
  centreOf = () => ({ x: 50, y: 60 })
  watchEnd(end: (reason: PointerReleaseReason) => void) {
    this.end = end
    return () => (this.end = null)
  }
  every(_ms: number, run: () => void) {
    this.timers.add(run)
    return () => void this.timers.delete(run)
  }
  now = () => 5000
  /** The window saw something that ends a hold. */
  happens = (reason: PointerReleaseReason) => this.end?.(reason)
  tick = () => this.timers.forEach((run) => run())
  get watching() {
    return this.timers.size + (this.end ? 1 : 0)
  }
}

let native: FakeNative
let page: FakePage
let control: PointerController
const settle = () => new Promise((r) => setTimeout(r, 0))

beforeEach(async () => {
  setActivePinia(createPinia())
  native = new FakeNative()
  page = new FakePage()
  control = new PointerController(native, page)
  await control.init()
  setPointerControl(control)
})
afterEach(() => setPointerControl(null))

const area = { x: 10, y: 20, width: 200, height: 100 }
const origin = { x: 100, y: 50 }

function owner(plugin = 'pet', at: () => { x: number; y: number } | null = () => origin) {
  const errors: string[] = []
  const warnings: string[] = []
  return {
    plugin,
    origin: at,
    errors,
    warnings,
    warn: (m: string) => void warnings.push(m),
    guard:
      <A extends unknown[]>(what: string, fn: (...args: A) => unknown) =>
      (...args: A) => {
        try {
          fn(...args)
        } catch {
          errors.push(what)
          control.releasePlugin(plugin, 'error')
        }
      },
  }
}

/** A hold with its release reason recorded. */
function held(o = owner()) {
  const hold = control.confine(o, area)!
  const reasons: PointerReleaseReason[] = []
  hold.onRelease((r) => reasons.push(r))
  return { hold, reasons }
}

describe('holding the pointer', () => {
  test('the area is placed in the window, and moved or resized later', async () => {
    const { hold } = held()
    expect(hold.active).toBe(true)
    expect(hold.set({ x: 0, y: 0, width: 50, height: 50 })).toBe(true)
    hold.moveTo({ x: 5, y: 6 })
    await settle()
    expect(native.calls).toEqual(['hold 1 110,70 200x100 @1.25', 'area 1 100,50 50x50', 'move 105,56 1'])
  })

  test('the area is cut to the window', async () => {
    control.confine(owner(), { x: 800, y: 700, width: 500, height: 500 })
    await settle()
    expect(native.calls).toEqual(['hold 1 900,750 100x50 @1.25'])
  })

  test('only from a press on this plugin\'s own overlay', () => {
    page.pressed = null
    expect(control.confine(owner(), area)).toBeNull()
    page.pressed = 'another'
    expect(control.confine(owner(), area)).toBeNull()
  })

  test('refused with Tinkr behind, a card waiting, on the window buttons, outside, or unsupported', async () => {
    page.isFocused = false
    expect(control.confine(owner(), area)).toBeNull()
    page.isFocused = true
    page.cards = [{ x: 0, y: 700, width: 100, height: 50 }]
    expect(control.confine(owner(), area)).toBeNull()
    page.cards = []
    expect(control.confine(owner(), { x: 750, y: -50, width: 100, height: 50 })).toBeNull() // on the buttons
    expect(control.confine(owner(), { x: 2000, y: 0, width: 10, height: 10 })).toBeNull()
    expect(control.confine(owner(), { x: 0, y: 0, width: Number.NaN, height: 10 })).toBeNull()
    expect(control.confine(owner('pet', () => null), area)).toBeNull() // overlay off screen
    native.isSupported = false
    const other = new PointerController(native, page)
    await other.init()
    expect(other.confine(owner(), area)).toBeNull()
    expect(native.calls).toEqual([])
  })

  test('a held area can\'t be moved onto the window buttons', () => {
    const { hold } = held()
    expect(hold.set({ x: 750, y: -50, width: 100, height: 50 })).toBe(false)
    expect(hold.active).toBe(true)
  })

  test('attempted movement arrives on the page\'s clock', async () => {
    const { hold } = held()
    const pushes: unknown[] = []
    hold.onPush((p) => pushes.push(p))
    await settle()
    native.events!({ type: 'push', dx: 40, dy: -1, time: 1000 })
    native.events!({ type: 'push', dx: 30, dy: 0, time: 1016 })
    expect(pushes).toEqual([
      { dx: 40, dy: -1, time: 5000 },
      { dx: 30, dy: 0, time: 5016 },
    ])
  })

  test('the heartbeat tells Rust the page is alive', async () => {
    held()
    await settle()
    page.tick()
    page.tick()
    await settle()
    expect(native.calls.filter((c) => c === 'alive 1')).toHaveLength(2)
  })
})

describe('letting go', () => {
  const lettingGo = async (act: () => void, reason: PointerReleaseReason, tellsRust = true) => {
    const { hold, reasons } = held()
    await settle()
    act()
    await settle()
    expect(reasons).toEqual([reason])
    expect(hold.active).toBe(false)
    expect(native.calls.includes('release 1')).toBe(tellsRust)
    expect(page.watching).toBe(0)
  }

  for (const reason of ['buttonUp', 'blur', 'escape'] as const) {
    test(`when the window sees ${reason}`, () => lettingGo(() => page.happens(reason), reason))
  }
  for (const reason of ['buttonUp', 'blur', 'escape', 'noResponse', 'failed'] as const) {
    test(`when Rust says ${reason}`, () => lettingGo(() => native.events!({ type: 'released', reason }), reason, false))
  }
  test('when a card appears for the user', () => lettingGo(() => ((page.cards = [area]), page.tick()), 'card'))
  test('when the overlay goes away', async () => {
    let at: typeof origin | null = origin
    const { reasons } = held(owner('pet', () => at))
    await settle()
    at = null
    page.tick()
    expect(reasons).toEqual(['unloaded'])
  })
  test('when the plugin releases it', async () => {
    const { hold, reasons } = held()
    hold.release()
    hold.release()
    await settle()
    expect(reasons).toEqual(['released'])
    expect(native.calls.filter((c) => c === 'release 1')).toHaveLength(1)
  })
  test('when another hold takes its place', async () => {
    const { hold, reasons } = held()
    await settle()
    const next = control.confine(owner(), area)!
    await settle()
    expect(reasons).toEqual(['replaced'])
    expect(hold.active).toBe(false)
    expect(next.active).toBe(true)
    expect(native.calls).toContain('release 1')
  })
  test('when its onPush listener throws', async () => {
    const o = owner()
    const { hold, reasons } = held(o)
    hold.onPush(() => {
      throw new Error('boom')
    })
    await settle()
    native.events!({ type: 'push', dx: 1, dy: 0, time: 1 })
    expect(o.errors).toEqual(['a pointer onPush listener'])
    expect(reasons).toEqual(['error'])
  })
  test('when Rust refuses the hold after all', async () => {
    native.refuseHold = 'buttonUp'
    const o = owner()
    const { hold, reasons } = held(o)
    await settle()
    expect(reasons).toEqual(['refused'])
    expect(hold.active).toBe(false)
    expect(o.warnings[0]).toContain('no longer down')
    expect(page.watching).toBe(0)
  })
  test('a listener added after the end is still told', async () => {
    const { hold } = held()
    hold.release()
    const late: string[] = []
    hold.onRelease((r) => late.push(r))
    await settle()
    expect(late).toEqual(['released'])
  })
  test('after Tinkr ends a hold, it takes a new press to hold again', async () => {
    held()
    page.happens('escape')
    expect(control.confine(owner(), area)).toBeNull()
    page.presses++
    expect(control.confine(owner(), area)).not.toBeNull()
  })

  test('a plugin that let go itself may hold again in the same press', () => {
    held().hold.release()
    expect(control.confine(owner(), area)).not.toBeNull()
  })

  test("one plugin's trouble doesn't end another's hold", () => {
    const { hold } = held()
    control.releasePlugin('another', 'error')
    expect(hold.active).toBe(true)
  })
})

describe('through the plugin API', () => {
  const apiFor = (permissions: PluginManifest['permissions']) =>
    createApi({ name: 'pet', manifest: { name: 'pet', permissions }, dir: null, builtIn: false }, new FakeFs({}))

  test('"pointer" is needed to move it, and available() says without throwing', async () => {
    const without = apiFor([]).api
    expect(without.pointer.available()).toBe(false)
    expect(() => without.pointer.moveTo({ x: 1, y: 1 })).toThrow(/needs "pointer"/)
    const withIt = apiFor(['pointer']).api
    expect(withIt.pointer.available()).toBe(true)
    await withIt.pointer.moveTo({ x: 11, y: 12 })
    await withIt.pointer.moveTo('chat')
    expect(native.calls).toEqual(['move 11,12 null', 'move 50,60 null'])
  })

  test('moves are refused where they could do harm', async () => {
    const api = apiFor(['pointer']).api
    const move = (x = 5, y = 5) => api.pointer.moveTo({ x, y })
    await expect(move(-1, 0)).rejects.toThrow(/outside/)
    await expect(move(950, 10)).rejects.toThrow(/window buttons/)
    page.cards = [{ x: 0, y: 0, width: 10, height: 10 }]
    await expect(move()).rejects.toThrow(/card/)
    page.cards = []
    page.buttons = true
    await expect(move()).rejects.toThrow(/button is down/)
    page.buttons = false
    page.isFocused = false
    await expect(move()).rejects.toThrow(/in front/)
    page.isFocused = true
    native.refuseMove = 'userMoved'
    await expect(move()).rejects.toThrow(/user moved the mouse/)
    native.refuseMove = null
    held()
    await expect(move()).rejects.toThrow(/being held/)
  })

  test('the approval dialog says what "pointer" allows', () => {
    const { message } = approvalPrompt({ name: 'pet' }, '/p', { permissions: ['pointer'], again: false })
    expect(message).toContain('move your mouse pointer inside Tinkr')
    expect(message).toContain('hold it in an area')
  })

  // The loader releases through the same controller, whatever makes it unload.
  async function loadedHolding(deactivate?: () => Promise<void>) {
    const reasons: PointerReleaseReason[] = []
    let api: TinkrApi | undefined
    const source: PluginSource = {
      dir: '/plugins',
      list: async () => ['pet'],
      manifest: async () => ({ name: 'pet', permissions: ['pointer'] }),
      importModule: async () => ({ activate: (a: TinkrApi) => void (api = a), ...(deactivate ? { deactivate } : {}) }),
      readFile: async () => '',
      fileUrl: (_n: string, path: string) => path,
      watch: async () => () => {},
    } as PluginSource
    await useSettings().load(new FakeFs({ '/home/me/.config/tinkr': null }), '/home/me/.config/tinkr/settings.json')
    const loader = new PluginLoader(source, async () => true, 250, 5)
    await loader.loadFromDisk()
    await loader.askPending()
    expect(api).toBeDefined()
    held().hold.onRelease((r) => reasons.push(r))
    await settle()
    return { loader, reasons }
  }

  test('reloading the plugin lets go', async () => {
    const { loader, reasons } = await loadedHolding()
    await loader.reload('pet')
    expect(reasons).toEqual(['unloaded'])
  })

  test('turning it off lets go, even while its deactivate() hangs', async () => {
    const { loader, reasons } = await loadedHolding(() => new Promise(() => {}))
    const off = loader.setEnabled('pet', false)
    await settle()
    expect(reasons).toEqual(['unloaded'])
    await off
  })

  test('safe mode lets go', async () => {
    const { loader, reasons } = await loadedHolding()
    await loader.setSafeMode('asked')
    expect(reasons).toEqual(['unloaded'])
  })

  test("an error thrown by the plugin's own code lets go", async () => {
    const { reasons } = await loadedHolding()
    const error = new Error('boom')
    error.stack = 'Error: boom\n    at x (http://tinkr-plugin.localhost/pet/1/index.js:1:1)'
    logUncaught(error)
    expect(reasons).toEqual(['error'])
    expect(usePlugins().record('pet')).toBeDefined()
  })
})

describe("Claude's move_pointer", () => {
  test('moves to a spot, and says why when it can\'t', async () => {
    expect(await movePointer({ x: 30, y: 40 })).toMatchObject({ isError: false })
    expect(native.calls).toEqual(['move 30,40 null'])
    expect((await movePointer({})).text).toContain('Give `panel`')
    expect((await movePointer({ panel: 'chat', x: 1, y: 1 })).isError).toBe(true)
    expect((await movePointer({ panel: 'nope' })).text).toContain('no panel')
    page.isFocused = false
    expect((await movePointer({ x: 30, y: 40 })).text).toContain("wasn't moved")
  })
})
