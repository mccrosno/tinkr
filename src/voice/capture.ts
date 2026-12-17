// The microphone: audio as mono 16 kHz pieces of 100 ms, which is what the speech model and the
// dictation session want. Nothing is recorded to disk or sent anywhere.

export const SAMPLE_RATE = 16000
const PIECE = 1600

// An AudioWorklet runs on the audio thread and needs its code as a file; this is made into a blob.
const WORKLET = `
class Grab extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${PIECE}); this.n = 0 }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (!ch) return true
    for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i]
      if (this.n === ${PIECE}) { this.port.postMessage(this.buf.slice()); this.n = 0 }
    }
    return true
  }
}
registerProcessor('tk-grab', Grab)
`

export interface Capture {
  stop(): void
}

/** Words for what went wrong, in the person's terms. */
export function micProblem(e: unknown): string {
  const name = e instanceof DOMException ? e.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return "Tinkr isn't allowed to use the microphone. Allow it in your system's privacy settings, then try again."
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No microphone was found.'
  if (name === 'NotReadableError' || name === 'AbortError') return 'The microphone is busy or unavailable. Close whatever else is using it and try again.'
  return e instanceof Error ? e.message : String(e)
}

/** Start listening. Rejects (with `micProblem`'s words available) if there is no microphone or it isn't allowed. */
export async function startCapture(onPiece: (audio: Float32Array) => void): Promise<Capture> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This window cannot use a microphone.')
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  })
  let context: AudioContext | null = null
  let url = ''
  try {
    context = new AudioContext({ sampleRate: SAMPLE_RATE })
    url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))
    await context.audioWorklet.addModule(url)
    const source = context.createMediaStreamSource(stream)
    const node = new AudioWorkletNode(context, 'tk-grab', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 })
    node.port.onmessage = (e: MessageEvent<Float32Array>) => onPiece(e.data)
    // Connected to the speakers through a muted gain, because an unconnected node may not be run.
    const mute = context.createGain()
    mute.gain.value = 0
    source.connect(node).connect(mute).connect(context.destination)
    await context.resume()
    return {
      stop() {
        node.port.onmessage = null
        for (const t of stream.getTracks()) t.stop()
        void context?.close()
        URL.revokeObjectURL(url)
      },
    }
  } catch (e) {
    for (const t of stream.getTracks()) t.stop()
    void context?.close()
    if (url) URL.revokeObjectURL(url)
    throw e
  }
}
