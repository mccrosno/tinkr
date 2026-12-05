// Watching a window: what happens around getDisplayMedia (with a fake in its place) and
// the "capture" permission.

import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { captureSupported, pickWindow, type DisplayMedia } from '../src/capture/capture'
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
