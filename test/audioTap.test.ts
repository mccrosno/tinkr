// The tap that lets a recording hear what Tinkr's page plays: what goes to a context's
// speakers is also copied to a stream, and `listen` mixes those streams.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

const globals = globalThis as Record<string, unknown>
const saved: Record<string, unknown> = {}
const names = ['AudioNode', 'AudioDestinationNode', 'AudioContext', 'document']

class FakeNode {
  connected: unknown[] = []
  constructor(public context: unknown) {}
  connect(target: unknown) {
    this.connected.push(target)
    return target
  }
  disconnect() {}
}
class FakeDestination extends FakeNode {}
class FakeContext {
  constructor() {
    lastContext = this
  }
  destination = new FakeDestination(this)
  closed = false
  createMediaStreamDestination() {
    const node = new FakeNode(this) as FakeNode & { stream: MediaStream }
    node.stream = { getAudioTracks: () => [{ kind: 'audio' }] } as unknown as MediaStream
    return node
  }
  createMediaStreamSource() {
    return new FakeNode(this)
  }
  createGain() {
    return new FakeNode(this)
  }
  createAnalyser() {
    const node = new FakeNode(this) as FakeNode & { fftSize: number; getFloatTimeDomainData(a: Float32Array): void }
    node.fftSize = 8
    node.getFloatTimeDomainData = (a) => a.fill(loud ? 0.5 : 0)
    return node
  }
  currentTime = 0
  resume() {
    return Promise.resolve()
  }
  buffers: Float32Array[] = []
  starts: number[] = []
  createBuffer(_channels: number, length: number, rate: number) {
    const data = new Float32Array(length)
    this.buffers.push(data)
    return { duration: length / rate, getChannelData: () => data }
  }
  createBufferSource() {
    const node = new FakeNode(this) as FakeNode & { buffer: unknown; start(at: number): void }
    node.start = (at) => this.starts.push(at)
    return node
  }
  close() {
    this.closed = true
    return Promise.resolve()
  }
}
let lastContext: FakeContext | null = null
let loud = false

beforeAll(() => {
  for (const n of names) saved[n] = globals[n]
  Object.assign(globals, {
    AudioNode: FakeNode,
    AudioDestinationNode: FakeDestination,
    AudioContext: FakeContext,
    document: { querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} },
  })
})
afterAll(() => {
  for (const n of names) globals[n] = saved[n]
})

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('the audio tap', () => {
  test('what is sent to the speakers is copied to a stream, once per connection', async () => {
    const { installAudioTap } = await import('../src/sound/tap')
    installAudioTap()
    installAudioTap()
    const ctx = new FakeContext()
    const voice = new FakeNode(ctx)
    voice.connect(ctx.destination)
    // The speakers, and one copy.
    expect(voice.connected.length).toBe(2)
    expect(voice.connected[0]).toBe(ctx.destination)
    // Other connections are left alone.
    const other = new FakeNode(ctx)
    voice.connect(other)
    expect(voice.connected.length).toBe(3)
  })

  test('listening mixes the taps, notices sound and silence, and lets go of its context', async () => {
    const { listen, SILENCE } = await import('../src/sound/tap')
    loud = false
    const quiet = listen()!
    expect(quiet.track).toEqual({ kind: 'audio' } as never)
    await wait(120)
    expect(quiet.peak()).toBeLessThan(SILENCE)
    quiet.stop()
    loud = true
    const heard = listen()!
    await wait(120)
    expect(heard.peak()).toBeGreaterThan(SILENCE)
    heard.stop()
  })

  test('sound from another page is played into the mix, piece after piece', async () => {
    const { listen } = await import('../src/sound/tap')
    const mix = listen()!
    const context = lastContext!
    mix.inject(Int16Array.from([16384, -16384]), 2)
    mix.inject(Int16Array.from([32767]), 2)
    mix.inject(new Int16Array(0), 2)
    expect([...context.buffers[0]]).toEqual([0.5, -0.5])
    // The second piece starts when the first ends: no gap and no overlap.
    expect(context.starts[1]).toBeCloseTo(context.starts[0] + 1, 5)
    expect(context.starts.length).toBe(2)
    mix.stop()
  })
})

describe('the Browser page’s sound', () => {
  type Call = { method: string; params: Record<string, unknown> }
  const fake = (value: unknown = 'started') => {
    const calls: Call[] = []
    const devtools = async (method: string, params: object) => {
      calls.push({ method, params: params as Record<string, unknown> })
      return { result: { value } }
    }
    return { calls, devtools }
  }

  test('the script that runs in the page is valid, and has nothing that needs escaping', async () => {
    const { SCRIPT } = await import('../src/browser/pageAudio')
    expect(() => new Function(`return ${SCRIPT}`)).not.toThrow()
    expect(SCRIPT.includes(String.fromCharCode(92))).toBe(false)
  })

  test('is started, and the page marked as used, only when asked', async () => {
    const { startPageAudio } = await import('../src/browser/pageAudio')
    const plain = fake()
    await startPageAudio(plain.devtools, false)
    expect(plain.calls[0].method).toBe('Runtime.evaluate')
    expect(plain.calls[0].params.userGesture).toBe(false)
    const used = fake()
    await startPageAudio(used.devtools, true)
    expect(used.calls[0].params.userGesture).toBe(true)
  })

  test('is fetched as samples, 16-bit and mono', async () => {
    const { drainPageAudio } = await import('../src/browser/pageAudio')
    const pcm = btoa(String.fromCharCode(1, 0, 255, 127, 0, 128))
    const got = await drainPageAudio(fake({ rate: 48000, peak: 0.5, pcm }).devtools, false)
    expect(got?.rate).toBe(48000)
    expect([...got!.samples]).toEqual([1, 32767, -32768])
    expect(await drainPageAudio(fake(null).devtools, false)).toBeNull()
  })

  test('a click is a move, a press and a release at the point', async () => {
    const { clickAt } = await import('../src/browser/pageAudio')
    const f = fake()
    await clickAt(f.devtools, 40, 30)
    expect(f.calls.map((c) => c.params.type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased'])
    expect(f.calls[1].params).toMatchObject({ x: 40, y: 30, button: 'left', clickCount: 1 })
  })
})
