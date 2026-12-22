// A way to hear what Tinkr's own page plays, for recordings (the `record` tool). Only what the
// page itself plays: Web Audio contexts (sounds, plugins' games) and audio or video elements.
// Nothing outside Tinkr (music, a call, another window) is ever in it.
//
// Every Web Audio node that is connected to a context's speakers is also connected to a
// MediaStream tap for that context. A tap makes nothing audible by itself and costs next to
// nothing while nobody listens. `listen` mixes the taps, and the media elements that play
// meanwhile, into one stream.

/** The speakers of each context, and where a copy of what goes to them is kept. */
const taps = new Map<BaseAudioContext, MediaStreamAudioDestinationNode>()
const watchers = new Set<(tap: MediaStreamAudioDestinationNode) => void>()
let installed = false

/** Does `node` belong to a real context's speakers? */
const isSpeakers = (node: unknown): node is AudioDestinationNode => typeof AudioDestinationNode !== 'undefined' && node instanceof AudioDestinationNode

/** The tap for a context, made the first time something is sent to its speakers. */
function tapOf(ctx: BaseAudioContext): MediaStreamAudioDestinationNode | null {
  const known = taps.get(ctx)
  if (known) return known
  // An offline context renders to a buffer, not to speakers.
  if (typeof AudioContext === 'undefined' || !(ctx instanceof AudioContext)) return null
  const tap = ctx.createMediaStreamDestination()
  taps.set(ctx, tap)
  for (const watcher of watchers) watcher(tap)
  return tap
}

/** Start copying what is sent to any context's speakers. Safe to call twice. */
export function installAudioTap() {
  if (installed || typeof AudioNode === 'undefined') return
  installed = true
  const connect = AudioNode.prototype.connect as (this: AudioNode, ...args: unknown[]) => unknown
  AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
    const result = connect.apply(this, args)
    try {
      const [target] = args
      if (isSpeakers(target) && this.context !== undefined) {
        const tap = tapOf(this.context)
        // Not the tap itself, or the copy would feed on its own tail.
        if (tap && (this as unknown) !== tap) connect.call(this, tap)
      }
    } catch {
      /* the real connection is made; the copy is only for recordings */
    }
    return result
  } as typeof AudioNode.prototype.connect
}

export interface Listening {
  /** The mixed sound, one audio track. */
  track: MediaStreamTrack
  /** How loud the loudest moment so far was, 0 to 1. Zero means nothing was played. */
  peak(): number
  /** Add sound that was played somewhere else (another page): 16-bit mono samples, played into the mix as they come. */
  inject(samples: Int16Array, rate: number): void
  stop(): void
}

type Capturable = HTMLMediaElement & { captureStream?: () => MediaStream; mozCaptureStream?: () => MediaStream }

/**
 * Mix what the page plays from now on. Null where this webview can't (no Web Audio).
 * The caller must `stop` it: that releases the mixing context.
 */
export function listen(): Listening | null {
  if (typeof AudioContext === 'undefined') return null
  const mixer = new AudioContext()
  const out = mixer.createMediaStreamDestination()
  const meter = mixer.createAnalyser()
  meter.fftSize = 1024
  const mix = mixer.createGain()
  mix.connect(out)
  mix.connect(meter)
  const sources: AudioNode[] = []
  const add = (stream: MediaStream) => {
    if (!stream.getAudioTracks().length) return
    const source = mixer.createMediaStreamSource(stream)
    source.connect(mix)
    sources.push(source)
  }

  // Contexts already playing, and ones that start meanwhile.
  for (const tap of taps.values()) add(tap.stream)
  const watcher = (tap: MediaStreamAudioDestinationNode) => add(tap.stream)
  watchers.add(watcher)

  // Elements: those playing now, and any that start. One that is routed through Web Audio is
  // in the taps already (and an element's own stream is silent then), so each is taken once.
  const heard = new WeakSet<HTMLMediaElement>()
  const hear = (el: HTMLMediaElement) => {
    if (heard.has(el)) return
    heard.add(el)
    const stream = ((el as Capturable).captureStream ?? (el as Capturable).mozCaptureStream)?.call(el)
    if (stream) add(stream)
  }
  for (const el of document.querySelectorAll<HTMLMediaElement>('audio, video')) if (!el.paused) hear(el)
  const onPlay = (e: Event) => {
    if (e.target instanceof HTMLMediaElement) hear(e.target)
  }
  document.addEventListener('play', onPlay, true)

  // The loudest the mix has been: sampled while it runs.
  const samples = new Float32Array(meter.fftSize)
  let peak = 0
  const timer = setInterval(() => {
    meter.getFloatTimeDomainData(samples)
    for (const s of samples) peak = Math.max(peak, Math.abs(s))
  }, 50)

  // Where the next piece of injected sound goes, so pieces follow one another without gaps.
  let playhead = 0
  void mixer.resume().catch(() => {})
  return {
    track: out.stream.getAudioTracks()[0],
    peak: () => peak,
    inject(samples, rate) {
      if (!samples.length) return
      const buffer = mixer.createBuffer(1, samples.length, rate)
      const channel = buffer.getChannelData(0)
      for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768
      const source = mixer.createBufferSource()
      source.buffer = buffer
      source.connect(mix)
      const at = Math.max(playhead, mixer.currentTime + 0.05)
      source.start(at)
      playhead = at + buffer.duration
    },
    stop() {
      clearInterval(timer)
      watchers.delete(watcher)
      document.removeEventListener('play', onPlay, true)
      for (const source of sources) source.disconnect()
      void mixer.close().catch(() => {})
    },
  }
}

/** Below this, a recording's sound counts as silence. */
export const SILENCE = 0.002
