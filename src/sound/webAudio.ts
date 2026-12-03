// The real `AudioOut`: one Web Audio context for the window.

import { MAX_SECONDS, type AudioOut, type Tone } from './player'

let shared: AudioContext | null = null
// Made on first use, so nothing touches audio until something plays.
const context = () => (shared ??= new AudioContext())

/** How long a note takes to fade in and out; without it each one clicks. */
const FADE = 0.008
/** The loudest a generated tone gets: a full-scale wave is far louder than a recording. */
const TONE_PEAK = 0.3

/** A struck note's overtones: [times the frequency, loudness, share of the note it rings for]. */
const OVERTONES = [
  [1, 1, 1],
  [2, 0.22, 0.5],
  [3.01, 0.07, 0.28],
] as const

/** One oscillator: its frequency, and how its loudness goes from `start` to `stop`. */
function voice(ctx: BaseAudioContext, tone: Tone, frequency: number, peak: number, start: number, stop: number) {
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  const fade = Math.min(FADE, (stop - start) / 2)
  osc.type = tone.wave
  osc.frequency.value = frequency
  gain.gain.setValueAtTime(0, start)
  gain.gain.linearRampToValueAtTime(peak, start + fade)
  if (tone.struck) {
    // Dies away from the strike. An exponential ramp can't reach 0, so the last step is straight.
    gain.gain.exponentialRampToValueAtTime(peak / 1000, stop - fade)
  } else {
    gain.gain.setValueAtTime(peak, stop - fade)
  }
  gain.gain.linearRampToValueAtTime(0, stop)
  osc.connect(gain).connect(ctx.destination)
  osc.start(start)
  osc.stop(stop)
  return { osc, gain }
}

/** Set tones going on `ctx`; `ended` is called once they've all finished. Returns "stop". */
export function schedule(ctx: BaseAudioContext, tones: Tone[], volume: number, ended: () => void) {
  const now = ctx.currentTime
  const voices = tones.flatMap((tone) => {
    const start = now + tone.start
    const parts = tone.struck ? OVERTONES : ([[1, 1, 1]] as const)
    return parts.map(([times, loudness, share]) => voice(ctx, tone, tone.frequency * times, TONE_PEAK * tone.volume * volume * loudness, start, start + tone.length * share))
  })
  let left = voices.length
  for (const { osc, gain } of voices) {
    osc.onended = () => {
      gain.disconnect()
      if (--left === 0) ended()
    }
  }
  return () => voices.forEach(({ osc }) => osc.stop())
}

export const webAudio: AudioOut = {
  async ready() {
    const ctx = context()
    // `resume` stays pending while the webview holds sound back, so don't wait for long.
    if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((resolve) => setTimeout(resolve, 300))])
    return ctx.state === 'running'
  },

  decode: (bytes) => context().decodeAudioData(bytes),

  tones: (tones, volume, ended) => schedule(context(), tones, volume, ended),

  clip(decoded, volume, ended) {
    const ctx = context()
    const source = ctx.createBufferSource()
    const gain = ctx.createGain()
    source.buffer = decoded as AudioBuffer
    gain.gain.value = volume
    source.connect(gain).connect(ctx.destination)
    source.onended = () => {
      gain.disconnect()
      ended()
    }
    source.start()
    source.stop(ctx.currentTime + MAX_SECONDS)
    return () => source.stop()
  },
}

export async function loadBytes(url: string) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} couldn't be read (${response.status})`)
  return response.arrayBuffer()
}
