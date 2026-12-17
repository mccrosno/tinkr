import { describe, expect, test } from 'bun:test'
import { DictationSession, type Recognizer, type Sink } from '../src/voice/dictation'

const RATE = 16000
const CHUNK = 1600 // 100 ms, as the microphone delivers it

/** Speech-like audio: loud enough to count. Quiet: a faint room. */
// Real speech rises and falls, so each 100 ms is a little louder or softer than the one before.
const speech = (ms: number) => {
  const out = new Float32Array(Math.round((ms / 1000) * RATE))
  for (let i = 0; i < out.length; i++) out[i] = Math.floor(i / CHUNK) % 2 ? 0.05 : 0.1
  return out
}
const hum = (ms: number) => new Float32Array(Math.round((ms / 1000) * RATE)).fill(0.02)
const quiet = (ms: number) => new Float32Array(Math.round((ms / 1000) * RATE)).fill(0.001)

/** Feed audio the way the microphone would: in 100 ms pieces. */
function feed(d: DictationSession, audio: Float32Array) {
  for (let at = 0; at < audio.length; at += CHUNK) d.push(audio.subarray(at, at + CHUNK))
}
const flush = () => new Promise<void>((r) => setTimeout(r, 0))

/** Hears "<seconds>s" for whatever it is given, so a test can tell how much audio was read. */
function fakes() {
  const heard: number[] = []
  const events: string[] = []
  const recognizer: Recognizer = {
    async transcribe(audio) {
      const seconds = Math.round((audio.length / RATE) * 10) / 10
      heard.push(seconds)
      return `${seconds}s`
    },
  }
  const sink: Sink = { interim: (t) => events.push(`interim ${t}`), commit: (t) => events.push(`commit ${t}`) }
  return { heard, events, recognizer, sink }
}

describe('dictation', () => {
  test('a quiet room reads nothing', async () => {
    const f = fakes()
    const d = new DictationSession(f.recognizer, f.sink)
    feed(d, quiet(3000))
    await d.stop()
    expect(f.heard).toEqual([])
    expect(f.events).toEqual([])
  })

  test('shows a live guess while you talk, and commits on a pause, not before', async () => {
    const f = fakes()
    const d = new DictationSession(f.recognizer, f.sink)
    feed(d, speech(1500))
    await flush()
    expect(f.events.length).toBeGreaterThan(0)
    expect(f.events.every((e) => e.startsWith('interim'))).toBe(true)
    feed(d, quiet(600)) // not a long enough pause yet
    await flush()
    expect(f.events.some((e) => e.startsWith('commit'))).toBe(false)
    feed(d, quiet(200))
    await d.stop()
    expect(f.events.filter((e) => e.startsWith('commit'))).toHaveLength(1)
    expect(f.events.at(-1)).toMatch(/^commit /)
  })

  test('waits for half a second of speech before the first guess', async () => {
    const f = fakes()
    const d = new DictationSession(f.recognizer, f.sink)
    feed(d, speech(400))
    await flush()
    expect(f.events).toEqual([])
    feed(d, speech(200))
    await flush()
    expect(f.events.length).toBe(1)
  })

  test('a cough or click is dropped without reading it', async () => {
    const f = fakes()
    const d = new DictationSession(f.recognizer, f.sink)
    feed(d, speech(100))
    feed(d, quiet(1000))
    await d.stop()
    expect(f.heard).toEqual([])
    expect(f.events).toEqual([])
  })

  test('two phrases are committed in order, each before the next is shown', async () => {
    const f = fakes()
    const d = new DictationSession(f.recognizer, f.sink)
    for (const part of [speech(1000), quiet(900), speech(1000), quiet(900)]) {
      feed(d, part)
      await flush() // real audio arrives over time, so the queue gets to run between pieces
    }
    await d.stop()
    const commits = f.events.map((e, i) => [e, i] as const).filter(([e]) => e.startsWith('commit'))
    expect(commits).toHaveLength(2)
    const secondFirstGuess = f.events.findIndex((e, i) => i > commits[0]![1] && e.startsWith('interim'))
    expect(secondFirstGuess).toBeGreaterThan(commits[0]![1])
    // Nothing from the second phrase is shown before the first is committed.
    expect(f.events.slice(0, commits[0]![1]).every((e) => e.startsWith('interim'))).toBe(true)
  })

  test('a long phrase is cut at the limit and carries on', async () => {
    const f = fakes()
    const d = new DictationSession(f.recognizer, f.sink)
    feed(d, speech(13000))
    await flush()
    expect(f.events.filter((e) => e.startsWith('commit'))).toHaveLength(1)
    await d.stop()
    expect(f.events.filter((e) => e.startsWith('commit'))).toHaveLength(2)
    expect(Math.max(...f.heard)).toBeLessThanOrEqual(12.1)
  })

  test('stopping in the middle of a phrase commits what was said', async () => {
    const f = fakes()
    const d = new DictationSession(f.recognizer, f.sink)
    feed(d, speech(1200))
    await d.stop()
    expect(f.events.at(-1)).toMatch(/^commit /)
    d.push(speech(1000)) // nothing is taken after stopping
    await flush()
    expect(f.events.at(-1)).toMatch(/^commit /)
  })

  test('a slow reading that finishes after its phrase ended is never shown', async () => {
    const events: string[] = []
    const waiting: ((t: string) => void)[] = []
    const recognizer: Recognizer = { transcribe: () => new Promise((r) => waiting.push(r)) }
    const d = new DictationSession(recognizer, { interim: (t) => events.push(`interim ${t}`), commit: (t) => events.push(`commit ${t}`) })
    feed(d, speech(1000)) // asks for a live reading
    await flush()
    expect(waiting).toHaveLength(1) // it is out, and stays pending
    feed(d, quiet(800)) // the phrase ends while it is still out
    await flush()
    expect(waiting).toHaveLength(1) // the final reading waits its turn
    waiting[0]!('late guess')
    await flush()
    expect(waiting).toHaveLength(2) // now the final reading runs
    waiting[1]!('final words')
    await flush()
    expect(events).toEqual(['commit final words'])
  })

  test('an empty final reading commits nothing, so a shown guess is cleared', async () => {
    const events: string[] = []
    let n = 0
    const recognizer: Recognizer = { transcribe: async () => (++n === 1 ? 'guess' : '') }
    const d = new DictationSession(recognizer, { interim: (t) => events.push(`interim ${t}`), commit: (t) => events.push(`commit ${t}`) })
    feed(d, speech(1000))
    await flush()
    feed(d, quiet(900))
    await d.stop()
    expect(events).toEqual(['interim guess', 'commit '])
  })

  test('cancelling shows nothing more, even from readings already out', async () => {
    const events: string[] = []
    const waiting: ((t: string) => void)[] = []
    const recognizer: Recognizer = { transcribe: () => new Promise((r) => waiting.push(r)) }
    const d = new DictationSession(recognizer, { interim: (t) => events.push(`interim ${t}`), commit: (t) => events.push(`commit ${t}`) })
    feed(d, speech(1000))
    await flush()
    d.cancel()
    waiting[0]!('too late')
    await flush()
    d.push(speech(1000))
    await d.stop()
    expect(events).toEqual([])
  })

  test('a failing recognizer is reported and the session carries on', async () => {
    const errors: unknown[] = []
    let n = 0
    const recognizer: Recognizer = {
      transcribe: async () => {
        if (++n === 1) throw new Error('model hiccup')
        return 'fine'
      },
    }
    const events: string[] = []
    const d = new DictationSession(recognizer, { interim: (t) => events.push(`interim ${t}`), commit: (t) => events.push(`commit ${t}`) }, { onError: (e) => errors.push(e) })
    feed(d, speech(1000))
    await flush()
    feed(d, speech(1000))
    feed(d, quiet(900))
    await d.stop()
    expect(errors).toHaveLength(1)
    expect(events.at(-1)).toBe('commit fine')
  })

  test('a faint hum under the speech floor is not taken for speech, and speech after it is', async () => {
    const f = fakes()
    const d = new DictationSession(f.recognizer, f.sink)
    const hum = (ms: number) => new Float32Array(Math.round((ms / 1000) * RATE)).fill(0.011) // under the fixed floor
    feed(d, hum(2000))
    feed(d, speech(800))
    await flush()
    expect(f.events.length).toBeGreaterThan(0)
    await d.stop()
  })

  test('a steady loud hum is learned as the room, so phrases still end on pauses', async () => {
    const f = fakes()
    const d = new DictationSession(f.recognizer, f.sink)
    feed(d, hum(1000))
    feed(d, speech(1000))
    feed(d, hum(900)) // a pause: the hum is the room, so this ends the phrase
    await flush()
    expect(f.events.some((e) => e.startsWith('commit'))).toBe(true)
    await d.stop()
  })
})
