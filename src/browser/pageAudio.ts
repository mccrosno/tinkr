// The sound of the Browser panel's page, for a recording. The page is another process, so
// its sound can't be tapped from Tinkr's own page (sound/tap.ts). Instead a small script is
// run in it (through the same devtools commands Claude's browser tools use) that copies what
// the page plays into a mixer, and keeps the mix as PCM. The recording asks for it a few
// times a second, and plays it into its own mix, so it ends up in the video.
//
// Only what the page plays after the script runs is heard (a context already playing was
// connected before the copy could be made), and a page that only plays after a click needs
// one (`click`) or to be marked as used (`activate`): Chromium keeps such a page silent.

import type { Devtools } from './control'

/** The script. It has no backslashes and no outside inputs: it is run as it is. */
export const SCRIPT = `(() => {
  if (window.__tinkrTap) { window.__tinkrTap.reset(); return 'again' }
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) return 'no audio'
  const mixer = new Ctx()
  const mix = mixer.createGain()
  const proc = mixer.createScriptProcessor(4096, 1, 1)
  proc.channelCount = 1
  proc.channelCountMode = 'explicit'
  mix.connect(proc)
  // Makes no sound itself: the processor writes silence.
  proc.connect(mixer.destination)
  const state = { chunks: [], peak: 0, taps: new Map(), media: new WeakSet(), on: true }
  proc.onaudioprocess = (e) => {
    if (!state.on) return
    const data = e.inputBuffer.getChannelData(0)
    const out = new Int16Array(data.length)
    for (let i = 0; i < data.length; i++) {
      const v = Math.max(-1, Math.min(1, data[i]))
      if (Math.abs(v) > state.peak) state.peak = Math.abs(v)
      out[i] = v * 32767
    }
    state.chunks.push(out)
  }
  const join = (stream) => {
    if (!stream || !stream.getAudioTracks().length) return
    try { mixer.createMediaStreamSource(stream).connect(mix) } catch (e) {}
  }
  const connect = AudioNode.prototype.connect
  AudioNode.prototype.connect = function (target) {
    const result = connect.apply(this, arguments)
    try {
      if (target instanceof AudioDestinationNode && this.context !== mixer && this.context instanceof Ctx) {
        let tap = state.taps.get(this.context)
        if (!tap) {
          tap = this.context.createMediaStreamDestination()
          state.taps.set(this.context, tap)
          join(tap.stream)
        }
        if (this !== tap) connect.call(this, tap)
      }
    } catch (e) {}
    return result
  }
  const hear = (el) => {
    if (state.media.has(el)) return
    state.media.add(el)
    try { join((el.captureStream || el.mozCaptureStream).call(el)) } catch (e) {}
  }
  document.querySelectorAll('audio, video').forEach((el) => { if (!el.paused) hear(el) })
  document.addEventListener('play', (e) => { if (e.target instanceof HTMLMediaElement) hear(e.target) }, true)
  window.__tinkrTap = {
    reset() { state.chunks = []; state.peak = 0; state.on = true; if (mixer.state === 'suspended') mixer.resume() },
    resume() { if (mixer.state === 'suspended') mixer.resume() },
    drain() {
      const chunks = state.chunks
      state.chunks = []
      let length = 0
      for (const c of chunks) length += c.length
      const all = new Int16Array(length)
      let at = 0
      for (const c of chunks) { all.set(c, at); at += c.length }
      let text = ''
      const bytes = new Uint8Array(all.buffer)
      for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192))
      return { rate: mixer.sampleRate, peak: state.peak, pcm: btoa(text) }
    },
    stop() { state.on = false; state.chunks = [] },
  }
  if (mixer.state === 'suspended') mixer.resume()
  return 'started'
})()`

type Evaluated = { result?: { value?: unknown }; exceptionDetails?: unknown }

async function evaluate(devtools: Devtools, expression: string, activate: boolean): Promise<unknown> {
  const answer = (await devtools('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: false, userGesture: activate })) as Evaluated
  if (answer.exceptionDetails) throw new Error('The page refused the sound tap.')
  return answer.result?.value
}

/** Start copying the page's sound. With `activate` the page counts as having been used, so it may play sound. */
export async function startPageAudio(devtools: Devtools, activate: boolean): Promise<void> {
  await evaluate(devtools, SCRIPT, activate)
}

/** What the page played since the last call: 16-bit mono samples, their rate, and the loudest moment so far (0 to 1). */
export async function drainPageAudio(devtools: Devtools, activate: boolean): Promise<{ rate: number; peak: number; samples: Int16Array } | null> {
  const got = (await evaluate(devtools, 'window.__tinkrTap ? (window.__tinkrTap.resume(), window.__tinkrTap.drain()) : null', activate)) as { rate: number; peak: number; pcm: string } | null
  if (!got) return null
  const text = atob(got.pcm)
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  return { rate: got.rate, peak: got.peak, samples: new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2)) }
}

/** Stop copying. The page's own sound is untouched. */
export async function stopPageAudio(devtools: Devtools): Promise<void> {
  await evaluate(devtools, 'window.__tinkrTap && window.__tinkrTap.stop()', false).catch(() => {})
}

/** A real click at a point of the page (CSS pixels from its top-left corner), which the page sees as the user's. */
export async function clickAt(devtools: Devtools, x: number, y: number): Promise<void> {
  const at = { x, y, button: 'left', clickCount: 1 }
  await devtools('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await devtools('Input.dispatchMouseEvent', { type: 'mousePressed', ...at })
  await devtools('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at })
}
