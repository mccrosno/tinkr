import { describe, expect, test } from 'bun:test'
import { SpeechEngine, type WorkerLike } from '../src/voice/engine'
import { downloadPercent } from '../src/voice/models'
import type { FromWorker, ToWorker } from '../src/voice/workerProtocol'

/** A worker that records what it is sent and lets the test answer. */
function fakeWorker() {
  const sent: ToWorker[] = []
  let terminated = false
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (m) => void sent.push(m),
    terminate: () => (terminated = true),
  }
  const reply = (m: FromWorker) => worker.onmessage?.({ data: m } as MessageEvent<FromWorker>)
  return { worker, sent, reply, wasTerminated: () => terminated }
}

describe('speech engine', () => {
  test('loads the model, reporting download progress across its files', async () => {
    const w = fakeWorker()
    const engine = new SpeechEngine(() => w.worker)
    const seen: number[] = []
    const loading = engine.load('some/repo', (p) => seen.push(p))
    expect(w.sent[0]).toEqual({ type: 'load', repo: 'some/repo' })
    w.reply({ type: 'progress', file: 'a.onnx', loaded: 50, total: 100 })
    w.reply({ type: 'progress', file: 'b.onnx', loaded: 0, total: 100 })
    w.reply({ type: 'progress', file: 'b.onnx', loaded: 100, total: 100 })
    w.reply({ type: 'ready', threads: 8 })
    expect(await loading).toBe(8)
    expect(seen).toEqual([50, 25, 75])
    expect(engine.loaded).toBe(true)
  })

  test('answers each reading with its own result', async () => {
    const w = fakeWorker()
    const engine = new SpeechEngine(() => w.worker)
    const loading = engine.load('r')
    w.reply({ type: 'ready', threads: 1 })
    await loading
    const a = engine.transcribe(new Float32Array(4))
    const b = engine.transcribe(new Float32Array(4))
    const ids = w.sent.filter((m) => m.type === 'transcribe').map((m) => (m as { id: number }).id)
    w.reply({ type: 'result', id: ids[1]!, text: 'second' })
    w.reply({ type: 'result', id: ids[0]!, text: 'first' })
    expect(await a).toBe('first')
    expect(await b).toBe('second')
  })

  test('one failed reading rejects only itself', async () => {
    const w = fakeWorker()
    const engine = new SpeechEngine(() => w.worker)
    const loading = engine.load('r')
    w.reply({ type: 'ready', threads: 1 })
    await loading
    const a = engine.transcribe(new Float32Array(4))
    const b = engine.transcribe(new Float32Array(4))
    const [ia, ib] = w.sent.filter((m) => m.type === 'transcribe').map((m) => (m as { id: number }).id)
    w.reply({ type: 'error', id: ia!, message: 'bad audio' })
    w.reply({ type: 'result', id: ib!, text: 'fine' })
    await expect(a).rejects.toThrow('bad audio')
    expect(await b).toBe('fine')
  })

  test('a failed load rejects the load', async () => {
    const w = fakeWorker()
    const engine = new SpeechEngine(() => w.worker)
    const loading = engine.load('r')
    w.reply({ type: 'error', message: 'no network' })
    await expect(loading).rejects.toThrow('no network')
    expect(engine.loaded).toBe(false)
  })

  test('closing stops the worker and rejects what was waiting', async () => {
    const w = fakeWorker()
    const engine = new SpeechEngine(() => w.worker)
    const loading = engine.load('r')
    w.reply({ type: 'ready', threads: 1 })
    await loading
    const waiting = engine.transcribe(new Float32Array(4))
    engine.dispose()
    expect(w.wasTerminated()).toBe(true)
    await expect(waiting).rejects.toThrow('closed')
    await expect(engine.transcribe(new Float32Array(4))).rejects.toThrow('not loaded')
  })
})

describe('download progress', () => {
  test('is the share of all the bytes, and 0 before any size is known', () => {
    expect(downloadPercent(new Map())).toBe(0)
    expect(
      downloadPercent(
        new Map([
          ['a', { loaded: 10, total: 40 }],
          ['b', { loaded: 40, total: 60 }],
        ]),
      ),
    ).toBe(50)
    expect(downloadPercent(new Map([['a', { loaded: 200, total: 100 }]]))).toBe(100)
  })
})
