// The parts of `api.ui` and `api.app` that don't need a page: geometry, targets, grouping
// words into lines, the frame loop, change filtering, slots, permissions and app events.
// What needs a real page is checked in the running app (e2e/ui.e2e.ts).

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import type { AgentEvent, AgentProvider } from '../src/agent/types'
import type { PluginManifest } from '../src/plugins/api'
import { createApi } from '../src/plugins/host'
import { useChat } from '../src/stores/chat'
import { usePlugins } from '../src/stores/plugins'
import { useUiSlots } from '../src/stores/uiSlots'
import { isOurs, type ChangedNode } from '../src/ui/changes'
import { FrameLoop, MAX_DELTA, type FrameClock, type FrameListener } from '../src/ui/frame'
import { clipAround, intersect, relativeTo, subtract, union } from '../src/ui/geometry'
import { findElements, parseTarget } from '../src/ui/targets'
import { seeThrough, toLines, type Word } from '../src/ui/textRects'
import { FakeFs } from './fakeFs'

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })

describe('geometry', () => {
  test('overlap, union and local coordinates', () => {
    expect(intersect(rect(0, 0, 10, 10), rect(5, 8, 10, 10))).toEqual(rect(5, 8, 5, 2))
    expect(intersect(rect(0, 0, 10, 10), rect(10, 0, 5, 5))).toBeNull() // touching isn't overlapping
    expect(union(rect(0, 0, 2, 2), rect(5, 5, 1, 1))).toEqual(rect(0, 0, 6, 6))
    expect(relativeTo(rect(15, 25, 3, 4), { x: 10, y: 20 })).toEqual(rect(5, 5, 3, 4))
  })

  test('cutting a hole leaves rectangles that cover the rest exactly once', () => {
    const area = (pieces: ReturnType<typeof subtract>) => pieces.reduce((n, p) => n + p.width * p.height, 0)
    const whole = rect(0, 0, 100, 100)
    const middle = subtract([whole], rect(40, 40, 20, 20))
    expect(area(middle)).toBe(10_000 - 400)
    for (const a of middle) for (const b of middle) if (a !== b) expect(intersect(a, b)).toBeNull()
    // A second hole overlapping the first one isn't counted twice.
    expect(area(subtract(middle, rect(50, 50, 20, 20)))).toBe(10_000 - 400 - 300)
    expect(subtract([whole], rect(200, 200, 5, 5))).toEqual([whole])
    expect(subtract([whole], rect(-5, -5, 200, 200))).toEqual([])
  })

  test('the clip path stays out of the holes, in the frame’s own coordinates', () => {
    const frame = rect(100, 100, 50, 50)
    expect(clipAround(frame, [rect(0, 0, 10, 10)])).toBe('none')
    expect(clipAround(frame, [rect(100, 100, 50, 20)])).toBe("path('M0 20h50v30h-50Z')")
    expect(clipAround(frame, [rect(0, 0, 500, 500)])).toBe('inset(50% 50% 50% 50%)')
  })
})

describe('targets', () => {
  test('a part name, narrowed by role or panel', () => {
    expect(parseTarget('chat.send')).toEqual({ selector: '[data-tk-part~="chat.send"]' })
    expect(parseTarget({ part: 'chat.message', role: 'user' })).toEqual({ selector: '[data-tk-part~="chat.message"][data-tk-role="user"]' })
    expect(parseTarget({ part: 'tab', panel: 'a"b' })).toEqual({ selector: '[data-tk-part~="tab"]', panel: 'a"b' })
    expect(parseTarget({ part: 'chat.message', role: 'x"]' })).toEqual({ selector: '[data-tk-part~="chat.message"][data-tk-role="x\\"]"]' })
  })

  test('a typo fails loudly', () => {
    expect(() => parseTarget('chat.sendbutton' as 'chat.send')).toThrow('there\'s no part called "chat.sendbutton"')
    expect(() => parseTarget({ part: 'toString' as 'chat' })).toThrow('no part called')
    expect(() => parseTarget(undefined as unknown as 'chat')).toThrow('a target is')
  })

  test('`panel` keeps what is in (or is) that panel’s element', () => {
    const el = (panel: string | undefined) => ({ closest: () => (panel === undefined ? null : { dataset: { tkPanel: panel } }) })
    const found = [el('chat'), el('files'), el(undefined)]
    const root = { querySelectorAll: () => found as unknown as Element[] }
    expect(findElements({ selector: 'x' }, root)).toHaveLength(3)
    expect(findElements({ selector: 'x', panel: 'files' }, root) as unknown[]).toEqual([found[1]])
  })

  test('an element given directly is used while it’s in the page', () => {
    const element = { getBoundingClientRect() {}, isConnected: true } as unknown as HTMLElement
    const query = parseTarget(element)
    const root = { querySelectorAll: () => [] }
    expect(findElements(query, root)).toEqual([element])
    ;(element as { isConnected: boolean }).isConnected = false
    expect(findElements(query, root)).toEqual([])
  })
})

describe('text', () => {
  const block = {}
  const word = (text: string, x: number, y: number, more: Partial<Word> = {}): Word => ({ text, x, y, width: text.length * 10, height: 16, block, spaced: true, ...more })

  test('words become one box per line, keeping the spaces that were there', () => {
    const lines = toLines([word('Hello', 0, 0), word('big', 60, 1), word('world', 90, 0, { spaced: false }), word('again', 0, 20)])
    expect(lines.map((l) => l.text)).toEqual(['Hello bigworld', 'again'])
    expect(lines[0]).toEqual({ text: 'Hello bigworld', x: 0, y: 0, width: 140, height: 17 })
  })

  test('different paragraphs and columns stay apart', () => {
    expect(toLines([word('a', 0, 0), word('b', 20, 0, { block: {} })])).toHaveLength(2)
    expect(toLines([word('right', 200, 0), word('left', 0, 0)])).toHaveLength(2)
  })

  test('invisible colors are recognised', () => {
    for (const c of ['transparent', 'rgba(0, 0, 0, 0)', 'color(srgb 1 0 0 / 0)']) expect(seeThrough(c)).toBe(true)
    for (const c of ['rgb(0, 0, 0)', 'rgba(10, 0, 0, 0.5)', 'rgb(255, 255, 0)']) expect(seeThrough(c)).toBe(false)
  })
})

describe('the frame loop', () => {
  /** A clock that draws a frame when asked. */
  function fakeClock() {
    let waiting: ((time: number) => void) | null = null
    let time = 0
    let cost = 0
    const clock: FrameClock = {
      request: (callback) => ((waiting = callback), 1),
      cancel: () => (waiting = null),
      now: () => (time += cost),
    }
    return {
      clock,
      waiting: () => !!waiting,
      frame(at: number) {
        const callback = waiting
        waiting = null
        callback?.(at)
      },
      costs: (ms: number) => (cost = ms),
    }
  }
  const listener = (over: Partial<FrameListener> = {}) => ({ active: () => true, run: () => {}, failed: () => {}, slow: () => {}, ...over })

  test('hands out the time since the last frame, never more than the cap', () => {
    const fake = fakeClock()
    const loop = new FrameLoop(fake.clock)
    const deltas: number[] = []
    loop.add(listener({ run: (d) => void deltas.push(d) }))
    for (const at of [1000, 1016, 9000]) fake.frame(at)
    expect(deltas).toEqual([0, 0.016, MAX_DELTA])
  })

  test('runs only while someone listens, and skips the inactive', () => {
    const fake = fakeClock()
    const loop = new FrameLoop(fake.clock)
    expect(fake.waiting()).toBe(false)
    let ran = 0
    let active = false
    const stop = loop.add(listener({ active: () => active, run: () => void ran++ }))
    fake.frame(1)
    active = true
    fake.frame(2)
    expect(ran).toBe(1)
    stop()
    expect(fake.waiting()).toBe(false)
  })

  test('stops a listener that keeps throwing, and reports it twice at most', () => {
    const fake = fakeClock()
    const loop = new FrameLoop(fake.clock)
    const reports: boolean[] = []
    let ran = 0
    let others = 0
    loop.add(listener({
      run: () => {
        ran++
        throw new Error('boom')
      },
      failed: (_, stopped) => void reports.push(stopped),
    }))
    loop.add(listener({ run: () => void others++ }))
    for (let at = 1; at <= 8; at++) fake.frame(at)
    expect(ran).toBe(5)
    expect(others).toBe(8)
    expect(reports).toEqual([false, true])
  })

  test('warns once about a slow listener', () => {
    const fake = fakeClock()
    const loop = new FrameLoop(fake.clock)
    const warned: number[] = []
    loop.add(listener({ slow: (ms) => void warned.push(ms) }))
    fake.costs(20)
    for (let at = 1; at <= 100; at++) fake.frame(at)
    expect(warned).toEqual([20])
  })
})

describe('noticing changes', () => {
  /** An element that is, or is inside, one of the marked holders. */
  const element = (ours: boolean): ChangedNode => ({ nodeType: 1, closest: () => (ours ? {} : null), matches: () => ours })

  test('what plugins put on screen through the API is ignored', () => {
    expect(isOurs({ type: 'attributes', target: element(true) })).toBe(true)
    expect(isOurs({ type: 'characterData', target: { nodeType: 3, parentElement: element(true) } })).toBe(true)
    expect(isOurs({ type: 'childList', target: element(false), addedNodes: [element(true)] })).toBe(true)
    expect(isOurs({ type: 'childList', target: element(false), removedNodes: [element(true)] })).toBe(true)
  })

  test('everything else counts', () => {
    expect(isOurs({ type: 'attributes', target: element(false) })).toBe(false)
    expect(isOurs({ type: 'childList', target: element(false), addedNodes: [element(false)] })).toBe(false)
    expect(isOurs({ type: 'childList', target: element(false), addedNodes: [element(true)], removedNodes: [element(false)] })).toBe(false)
    expect(isOurs({ type: 'childList', target: element(false), addedNodes: [{ nodeType: 3 }] })).toBe(false)
  })
})

describe('plugins', () => {
  beforeEach(() => setActivePinia(createPinia()))

  const plugin = (manifest: Partial<PluginManifest> = {}) =>
    createApi({ name: 'pet', manifest: { name: 'pet', ...manifest }, dir: null, builtIn: false }, new FakeFs({}))

  test('api.ui needs the "ui" permission; api.app doesn’t', () => {
    const { api } = plugin()
    for (const call of [() => api.ui.overlay(), () => api.ui.findAll('chat'), () => api.ui.watch('chat', () => {}), () => api.ui.mount('chat.aboveComposer', () => {})]) {
      expect(call).toThrow('needs "ui" in the "permissions" list of pet/plugin.json')
    }
    expect(api.app.activity()).toMatchObject({ kind: 'idle', agent: 'claude' })
  })

  test('a slot holds the content until the plugin is unloaded; its errors are logged', () => {
    const { api, disposeAll } = plugin({ permissions: ['ui'] })
    const done: string[] = []
    api.ui.mount('chat.aboveComposer', () => () => void done.push('cleaned'))
    api.ui.mount('chat.aboveComposer', () => {
      throw new Error('no room')
    })
    expect(() => api.ui.mount('titlebar' as 'chat.aboveComposer', () => {})).toThrow('there\'s no slot called "titlebar"')
    const slots = useUiSlots()
    expect(slots.entries.map((e) => e.slot)).toEqual(['chat.aboveComposer', 'chat.aboveComposer'])
    const el = { replaceChildren: () => void done.push('emptied') } as unknown as HTMLElement
    for (const entry of slots.entries) entry.mount(el, {})()
    expect(done).toEqual(['cleaned', 'emptied', 'emptied'])
    expect(usePlugins().log.some((l) => l.plugin === 'pet' && l.text.includes('no room'))).toBe(true)
    disposeAll()
    expect(slots.entries).toEqual([])
    api.ui.mount('chat.aboveComposer', () => {})
    expect(slots.entries).toEqual([])
  })

  test('activity and finished turns are reported, without anything that was said', async () => {
    let emit: (e: AgentEvent) => void = () => {}
    const provider = {
      onEvent: (listener: (e: AgentEvent) => void) => ((emit = listener), () => {}),
      connect: async () => {},
      send: async () => 't1',
    } as unknown as AgentProvider
    const chat = useChat()
    await chat.connect(provider)
    emit({ type: 'connected' })
    emit({ type: 'status', cli: { state: 'ok', path: 'claude', version: '1' }, auth: { state: 'signedIn' }, models: [] } as unknown as AgentEvent)
    const { api, disposeAll } = plugin()
    const seen: unknown[] = []
    api.app.onDidChangeActivity((a) => seen.push(a))
    api.app.onDidFinishTurn((t) => seen.push(t))

    await chat.send('a secret')
    await nextTick()
    emit({ type: 'toolUse', turnId: 't1', toolUseId: 'u', name: 'Bash', summary: 'cat secret' })
    await nextTick()
    emit({ type: 'toolResult', turnId: 't1', toolUseId: 'u', isError: false })
    emit({ type: 'text', turnId: 't1', text: 'the secret reply' })
    await nextTick()
    emit({ type: 'turnFinished', turnId: 't1', sessionId: 's', outcome: 'success', durationMs: 1 })
    await nextTick()
    const chatId = api.app.chat().id
    const activity = (kind: string, more = {}) => ({ kind, ...more, chatId, agent: 'claude' })
    expect(seen).toEqual([activity('thinking'), activity('tool', { tool: 'Bash' }), activity('replying'), { outcome: 'success', onScreen: true, turnId: 't1', chatId, agent: 'claude', sessionId: 's' }, activity('idle')])
    expect(JSON.stringify(seen) + JSON.stringify(api.app.chat())).not.toContain('secret')

    disposeAll()
    await chat.send('again')
    await nextTick()
    expect(seen).toHaveLength(5)
  })
})

