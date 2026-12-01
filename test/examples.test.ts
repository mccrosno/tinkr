// The example plugins that draw over Tinkr, run for a few frames against a stand-in
// window. They ship to plugin authors inside the kit, so they have to keep working; how
// they look is checked in the running app.

import { beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Overlay, PluginManifest, PluginModule, Rect, TinkrApi } from '../src/plugins/api'
import { permissionsOf } from '../src/plugins/approval'
import { examplesDoc } from '../src/plugins/authoring/examples'
import { versionProblem } from '../src/plugins/version'

const folder = (name: string) => join(import.meta.dir, '..', 'examples', 'plugins', name)
const manifestOf = (name: string) => JSON.parse(readFileSync(join(folder(name), 'plugin.json'), 'utf8')) as PluginManifest

/** A 600 by 400 overlay with a message box at the bottom and one line of text. */
function stage() {
  const drawn: number[][] = []
  const ctx = {
    clearRect: () => {},
    fillRect: (...a: number[]) => void drawn.push(a),
    beginPath: () => {},
    arc: (...a: number[]) => void drawn.push(a),
    fill: () => {},
  }
  let change: () => void = () => {}
  let frame: (seconds: number) => void = () => {}
  const line = { x: 50, y: 200, width: 500, height: 20, text: 'a-word' }
  /** The word while it's grabbed: the copy's style, and the way Tinkr would let go. */
  let held: { style: { translate?: string }; release(): void } | null = null
  let grabs = 0
  const overlay = {
    width: 600,
    height: 400,
    visible: true,
    rect: (): Rect => ({ x: 40, y: 300, width: 520, height: 80 }),
    textRects: () => (held ? [] : [line]),
    grab: () => {
      const style: { translate?: string } = {}
      let released = () => {}
      grabs++
      held = { style, release: () => ((held = null), released()) }
      return { el: { style }, home: line, onDidRelease: (f: () => void) => (released = f), dispose: () => (held = null) }
    },
    pointer: () => null,
    canvas: () => ctx,
    onDidChange: (listener: () => void) => ((change = listener), { dispose() {} }),
    onFrame: (listener: (seconds: number) => void) => ((frame = listener), { dispose() {} }),
  } as unknown as Overlay
  let still = false
  const api = (manifest: PluginManifest) =>
    ({
      ui: { overlay: () => overlay },
      app: { activity: () => ({ kind: 'idle' }), reducedMotion: () => still },
      themes: { token: () => 'rgba(1, 2, 3, 1)' },
      settings: { get: (key: string) => manifest.settings!.find((s) => s.key === key)!.default },
    }) as unknown as TinkrApi
  return {
    api,
    drawn,
    line,
    held: () => held,
    grabs: () => grabs,
    holdStill: () => (still = true),
    /** One frame, returning what was drawn in it. */
    step(seconds = 1 / 60) {
      drawn.length = 0
      change()
      frame(seconds)
      return [...drawn]
    },
  }
}

describe.each(['pet', 'bouncing-ball'])('the %s example', (name) => {
  const manifest = manifestOf(name)
  let world: ReturnType<typeof stage>
  beforeEach(async () => {
    world = stage()
    const module = (await import(join(folder(name), 'index.js'))) as PluginModule
    await module.activate(world.api(manifest))
  })

  test('says what it needs', () => {
    expect(manifest.name).toBe(name)
    expect(permissionsOf(manifest)).toEqual(['ui'])
    expect(versionProblem(manifest.minTinkr)).toBeNull()
  })

  test('draws inside the overlay, and holds still when asked to', () => {
    for (let i = 0; i < 600; i++) {
      for (const [x, y] of world.step(i % 50 ? 1 / 60 : 0.1)) {
        expect(x).toBeGreaterThanOrEqual(0)
        expect(x).toBeLessThanOrEqual(600)
        expect(y).toBeGreaterThanOrEqual(0)
        expect(y).toBeLessThanOrEqual(400)
      }
    }
    world.holdStill()
    const first = world.step()
    expect(first.length).toBeGreaterThan(0)
    expect(world.step()).toEqual(first)
  })
})

describe('the ball and a word', () => {
  let world: ReturnType<typeof stage>
  beforeEach(async () => {
    world = stage()
    const module = (await import(join(folder('bouncing-ball'), 'index.js'))) as PluginModule
    await module.activate(world.api(manifestOf('bouncing-ball')))
  })

  test('stays out of the word while it is in its place', () => {
    const { line } = world
    for (let i = 0; i < 600; i++) {
      const [x, y, radius] = world.step()[0]
      if (world.held()) continue
      const dx = x - Math.max(line.x, Math.min(x, line.x + line.width))
      const dy = y - Math.max(line.y, Math.min(y, line.y + line.height))
      expect(Math.hypot(dx, dy)).toBeGreaterThan(radius - 1)
    }
  })

  test('knocks it loose, and it drifts back to where it was', () => {
    while (!world.held()) world.step()
    const { style } = world.held()!
    let farthest = 0
    let last = 0
    for (let i = 0; i < 600 && world.held(); i++) {
      world.step()
      if (!world.held()) break
      const [x, y] = (style.translate ?? '0px 0px').split(' ').map(parseFloat)
      last = Math.hypot(x, y)
      farthest = Math.max(farthest, last)
    }
    expect(farthest).toBeGreaterThan(10)
    // Put back, from close enough that nothing is seen to jump.
    expect(world.held()).toBeNull()
    expect(last).toBeLessThan(2)
  })

  test('forgets a word Tinkr put back', () => {
    while (!world.held()) world.step()
    const { style, release } = world.held()!
    release()
    delete style.translate
    world.step()
    expect(style.translate).toBeUndefined()
  })

  test('puts the words back when asked to hold still', () => {
    while (!world.held()) world.step()
    world.holdStill()
    world.step()
    expect(world.held()).toBeNull()
  })
})

test('the kit’s examples file holds each plugin as written, marked as Tinkr’s', () => {
  const doc = examplesDoc('Written by Tinkr.', [{ name: 'pet', manifest: '{ "name": "pet" }\n', code: 'export function activate() {}\n' }])
  expect(doc).toContain('Written by Tinkr')
  expect(doc).toContain('```json\n{ "name": "pet" }\n```')
  expect(doc).toContain('`pet/index.js`:\n\n```js\nexport function activate() {}\n```')
})
