// The real `AudioOut`: one Web Audio context for the window.

import { MAX_SECONDS, type AudioOut, type Tone } from './player'

let shared: AudioContext | null = null
// Made on first use, so nothing touches audio until something plays.
const context = () => (shared ??= new AudioContext())

/** How long a note takes to fade in and out; without it each one clicks. */
const FADE = 0.008
/** The loudest a generated tone gets: a full-scale wave is far louder than a recording. */
const TONE_PEAK = 0.3

export const webAudio: AudioOut = {
  async ready() {
    const ctx = context()
    // `resume` stays pending while the webview holds sound back, so don't wait for long.
    if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((resolve) => setTimeout(resolve, 300))])
    return ctx.state === 'running'
  },

  decode: (bytes) => context().decodeAudioData(bytes),

  tones(tones: Tone[], volume, ended) {
    const ctx = context()
    const now = ctx.currentTime
    let left = tones.length
    const sources = tones.map((tone) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      const start = now + tone.start
      const stop = start + tone.length
      const fade = Math.min(FADE, tone.length / 2)
      const peak = TONE_PEAK * tone.volume * volume
      osc.type = tone.wave
      osc.frequency.value = tone.frequency
      gain.gain.setValueAtTime(0, start)
      gain.gain.linearRampToValueAtTime(peak, start + fade)
      gain.gain.setValueAtTime(peak, stop - fade)
      gain.gain.linearRampToValueAtTime(0, stop)
      osc.connect(gain).connect(ctx.destination)
      osc.onended = () => {
        gain.disconnect()
        if (--left === 0) ended()
      }
      osc.start(start)
      osc.stop(stop)
      return osc
    })
    return () => sources.forEach((osc) => osc.stop())
  },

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
