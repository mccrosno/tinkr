// Dictation: turns a stream of microphone audio into text that appears as you talk.
//
// Nothing here touches the page, the microphone or the speech model, so it can be tested with
// fake audio. It is given audio in small pieces (`push`), a recognizer (audio in, text out) and
// a sink (where the words go).
//
// How it works. Speech is cut into phrases at pauses. While you are in a phrase, the whole
// phrase so far is re-read every half second or so and the sink is shown the newest guess
// (`interim`: the faded words). When you pause, or the phrase gets long, it is read once more
// and the sink is told the final words (`commit`: they become ordinary text). The recognizer
// costs more for more audio, so keeping phrases short keeps the live reading quick. Pauses in
// the audio are never shown: they only decide where one phrase ends.
//
// Time is counted in samples, not by a clock, so the same audio always gives the same result.

export interface Recognizer {
  /** The words in `audio` (mono, 16 kHz). */
  transcribe(audio: Float32Array): Promise<string>
}

export interface Sink {
  /** The newest guess for the phrase being spoken. Replaces the one before. */
  interim(text: string): void
  /** The phrase is over: these are its words, as ordinary text. Empty means there was nothing to keep. */
  commit(text: string): void
}

export interface DictationOptions {
  sampleRate: number
  /** Loudness (RMS, 0..1) that always counts as speech, however quiet the room. */
  minSpeechLevel: number
  /** Speech must be this many times louder than the room's background to count. */
  roomMargin: number
  /** Quiet for this long ends a phrase. */
  pauseMs: number
  /** A phrase is ended after this long even without a pause, so reading it stays quick. */
  longestPhraseMs: number
  /** How much new audio to wait for before reading the phrase again. */
  refreshMs: number
  /** A phrase with less speech than this (a click, a cough) is dropped. */
  minSpeechMs: number
  /** Audio kept from just before speech was noticed, so the first word isn't clipped. */
  leadInMs: number
  onError?: (error: unknown) => void
}

export const DEFAULTS: DictationOptions = {
  sampleRate: 16000,
  minSpeechLevel: 0.012,
  roomMargin: 3,
  pauseMs: 700,
  longestPhraseMs: 12000,
  refreshMs: 500,
  minSpeechMs: 300,
  leadInMs: 300,
}

const rms = (a: Float32Array) => {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i]! * a[i]!
  return a.length ? Math.sqrt(sum / a.length) : 0
}

function join(parts: Float32Array[], length: number): Float32Array {
  const out = new Float32Array(length)
  let at = 0
  for (const p of parts) {
    if (at >= length) break
    out.set(p.length > length - at ? p.subarray(0, length - at) : p, at)
    at += p.length
  }
  return out
}

/** How many pieces (about half a second) are listened to before deciding what the room sounds like. */
const STARTUP_PIECES = 5

export class DictationSession {
  private readonly o: DictationOptions
  private ms = (samples: number) => (samples / this.o.sampleRate) * 1000
  private samples = (ms: number) => Math.round((ms / 1000) * this.o.sampleRate)

  /** The room's background loudness, learned from the quiet between phrases. */
  private room = 0
  /** The first pieces of audio, held back until we know whether the room has a steady hum. */
  private startup: Float32Array[] | null = []
  /** Recent audio from before a phrase, kept so its first word isn't cut. */
  private leadIn: Float32Array[] = []
  private leadInLength = 0

  private phrase: Float32Array[] | null = null
  private phraseLength = 0
  private speechSamples = 0
  private quietSamples = 0
  private readAt = 0
  /** Which phrase this is, so a late reading of an old one is never shown. */
  private phraseId = 0
  private shown = false

  private queue: Promise<void> = Promise.resolve()
  /** The phrase that has a live reading waiting in the queue (one is enough: it reads everything so far). */
  private queuedFor: number | null = null
  private stopped = false
  private dead = false

  constructor(
    private readonly recognizer: Recognizer,
    private readonly sink: Sink,
    options: Partial<DictationOptions> = {},
  ) {
    this.o = { ...DEFAULTS, ...options }
  }

  /** Is a phrase being spoken right now? */
  get speaking(): boolean {
    return this.phrase !== null
  }

  /** The next piece of microphone audio. */
  push(chunk: Float32Array): void {
    if (this.stopped || !chunk.length) return
    if (this.startup) {
      this.startup.push(chunk)
      if (this.startup.length < STARTUP_PIECES) return
      const held = this.startup
      this.startup = null
      this.learnHum(held)
      for (const piece of held) this.push(piece)
      return
    }
    const level = rms(chunk)
    const loud = level > Math.max(this.o.minSpeechLevel, this.room * this.o.roomMargin)

    if (!this.phrase) {
      if (!loud) {
        // Quiet: learn the room, and keep a little audio in case speech starts next.
        this.room = this.room ? this.room * 0.95 + level * 0.05 : level
        this.leadIn.push(chunk)
        this.leadInLength += chunk.length
        const keep = this.samples(this.o.leadInMs)
        while (this.leadInLength - (this.leadIn[0]?.length ?? 0) >= keep) this.leadInLength -= this.leadIn.shift()!.length
        return
      }
      this.phrase = [...this.leadIn]
      this.phraseLength = this.leadInLength
      this.leadIn = []
      this.leadInLength = 0
      this.speechSamples = 0
      this.quietSamples = 0
      this.readAt = this.phraseLength
    }

    this.phrase.push(chunk)
    this.phraseLength += chunk.length
    if (loud) {
      this.speechSamples += chunk.length
      this.quietSamples = 0
    } else {
      this.quietSamples += chunk.length
    }

    if (this.ms(this.quietSamples) >= this.o.pauseMs || this.ms(this.phraseLength) >= this.o.longestPhraseMs) {
      this.endPhrase()
    } else if (this.ms(this.speechSamples) >= this.o.minSpeechMs && this.ms(this.phraseLength - this.readAt) >= this.o.refreshMs) {
      this.readLive()
    }
  }

  /**
   * A fan or an air conditioner is loud but never changes. If the first half second is that steady,
   * it is the room, not speech; without this, the hum would count as one endless phrase.
   */
  private learnHum(pieces: Float32Array[]): void {
    const levels = pieces.map(rms)
    const low = Math.min(...levels)
    const mean = levels.reduce((a, b) => a + b, 0) / levels.length
    if (mean > this.o.minSpeechLevel && low > 0 && Math.max(...levels) / low < 1.4) this.room = mean
  }

  /** Finish: the phrase being spoken (if any) is read and committed, then this stops taking audio. */
  async stop(): Promise<void> {
    if (this.stopped) return this.queue
    if (this.startup) {
      // Stopped within the first half second: nothing was held for a hum check that matters now.
      const held = this.startup
      this.startup = null
      for (const piece of held) this.push(piece)
    }
    if (this.phrase) this.endPhrase()
    this.stopped = true
    await this.queue
  }

  /** Stop at once and show nothing more, for when the box was emptied (a message was sent) and any words would land in the next one. */
  cancel(): void {
    this.stopped = true
    this.dead = true
    this.phrase = null
  }

  /** Read the phrase so far and show the guess, unless a reading is already waiting or it has ended. */
  private readLive(): void {
    const id = this.phraseId
    if (!this.phrase || this.queuedFor === id) return
    this.readAt = this.phraseLength
    this.queuedFor = id
    this.run(async () => {
      if (this.queuedFor === id) this.queuedFor = null
      if (id !== this.phraseId || this.phrase === null) return // it ended while this waited
      // Taken when the reading starts, not when it was asked for: it then holds the audio up to now.
      const audio = join(this.phrase, this.phraseLength)
      const text = (await this.recognizer.transcribe(audio)).trim()
      if (id !== this.phraseId || this.phrase === null || this.dead) return
      if (text) {
        this.shown = true
        this.sink.interim(text)
      }
    })
  }

  private endPhrase(): void {
    const parts = this.phrase
    if (!parts) return
    const enough = this.ms(this.speechSamples) >= this.o.minSpeechMs
    // Trailing quiet only slows reading down; a little is kept so the last word isn't clipped.
    const trim = Math.max(0, this.quietSamples - this.samples(200))
    const audio = join(parts, this.phraseLength - trim)
    this.phrase = null
    this.phraseLength = 0
    this.speechSamples = 0
    this.quietSamples = 0
    this.phraseId++
    const showing = this.shown
    this.shown = false

    if (!enough) {
      if (showing) this.run(async () => void (this.dead || this.sink.commit('')))
      return
    }
    this.run(async () => {
      if (this.dead) return
      const text = (await this.recognizer.transcribe(audio)).trim()
      if (!this.dead) this.sink.commit(text)
    })
  }

  /** One recognizer call at a time, in order: a phrase is committed before the next one is shown. */
  private run(job: () => Promise<void>): void {
    this.queue = this.queue.then(job).catch((e) => this.o.onError?.(e))
  }
}
