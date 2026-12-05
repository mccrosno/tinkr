// Watching a window: what happens around getDisplayMedia (with a fake in its place) and
// the "capture" permission.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { captureSupported, pickNative, pickWindow, type DisplayMedia } from '../src/capture/capture'
import type { FrameSink, NativeCapture, NativeMessage } from '../src/capture/native'
import { createApi } from '../src/plugins/host'
import { FakeFs } from './fakeFs'

function fakeStream() {
  const track = Object.assign(new EventTarget(), {
    stopped: 0,
    stop() {
      this.stopped++
    },
    getSettings: () => ({ displaySurface: 'window' }),
  })
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] }
  return { track, stream: stream as unknown as MediaStream }
}

const giving = (stream: MediaStream): DisplayMedia => ({ getDisplayMedia: async () => stream })
const failing = (name: string): DisplayMedia => ({
  getDisplayMedia: async () => {
    throw Object.assign(new Error('no'), { name })
  },
})

describe('picking a window', () => {
  test('stopping ends the tracks and tells listeners once', async () => {
    const { track, stream } = fakeStream()
    const session = (await pickWindow(giving(stream)))!
    let told = 0
    session.onDidStop(() => told++)
    expect(session.surface).toBe('window')
    expect(session.active).toBe(true)
    session.stop()
    session.stop()
    expect([session.active, track.stopped, told]).toEqual([false, 1, 1])
  })

  test('the system ending it is heard', async () => {
    const { track, stream } = fakeStream()
    const session = (await pickWindow(giving(stream)))!
    let told = 0
    session.onDidStop(() => told++)
    track.dispatchEvent(new Event('ended'))
    expect([session.active, told]).toEqual([false, 1])
  })

  test('closing the picker is not an error; other failures are', async () => {
    expect(await pickWindow(failing('NotAllowedError'))).toBeNull()
    expect(pickWindow(failing('NotReadableError'))).rejects.toThrow('no')
  })

  test('without screen sharing', () => {
    expect(captureSupported({} as DisplayMedia)).toBe(false)
    expect(pickWindow({} as DisplayMedia)).rejects.toThrow("isn't supported")
  })
})

describe('the native way (Linux)', () => {
  function fake(id: number | null) {
    const calls: string[] = []
    let send: (message: NativeMessage) => void = () => {}
    const host: NativeCapture = {
      async start(onMessage) {
        send = onMessage
        // A frame before the id is known.
        if (id !== null) send([1, 2, 3])
        await new Promise((resolve) => setTimeout(resolve, 5))
        return id
      },
      ack: (n) => void calls.push(`ack ${n}`),
      stop: (n) => void calls.push(`stop ${n}`),
    }
    const drawn: number[] = []
    const sink: FrameSink = { stream: fakeStream().stream, draw: async (frame) => void drawn.push(frame.length) }
    return { host, sink, calls, drawn, send: (m: NativeMessage) => send(m) }
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

  test('every frame is drawn and acknowledged, and stopping tells Rust once', async () => {
    const f = fake(7)
    const session = (await pickNative(f.host, f.sink))!
    f.send(new ArrayBuffer(10))
    await settle()
    expect(f.drawn).toEqual([3, 10])
    expect(f.calls).toEqual(['ack 7', 'ack 7'])
    session.stop()
    session.stop()
    expect(f.calls.slice(2)).toEqual(['stop 7'])
  })

  test('ending by itself says why', async () => {
    const f = fake(7)
    const session = (await pickNative(f.host, f.sink))!
    f.send('the window is no longer shared')
    expect([session.active, session.reason]).toEqual([false, 'the window is no longer shared'])
  })

  test('a closed picker is not a session', async () => {
    const f = fake(null)
    expect(await pickNative(f.host, f.sink)).toBeNull()
  })
})

describe('api.capture', () => {
  beforeEach(() => setActivePinia(createPinia()))

  const api = (permissions: string[]) =>
    createApi({ name: 'p', manifest: { name: 'p', permissions: permissions as never }, dir: null, builtIn: false }, new FakeFs({}))

  test('needs the "capture" permission', () => {
    expect(() => api([]).api.capture.pickWindow()).toThrow('"capture"')
    expect(typeof api([]).api.capture.supported()).toBe('boolean')
  })

  test('unloading stops what the plugin was watching', async () => {
    const { track, stream } = fakeStream()
    const before = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: giving(stream) })
    try {
      const handle = api(['capture'])
      const session = (await handle.api.capture.pickWindow())!
      handle.disposeAll()
      expect([session.active, track.stopped]).toEqual([false, 1])
      expect(await handle.api.capture.pickWindow()).toBeNull()
    } finally {
      if (before) Object.defineProperty(navigator, 'mediaDevices', before)
      else delete (navigator as { mediaDevices?: unknown }).mediaDevices
    }
  })
})
