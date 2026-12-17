// The speech model, in a worker so reading never freezes the page. Moonshine through transformers.js,
// on WebAssembly. The runtime's own files are bundled with Tinkr (not fetched from a CDN); only the
// model's files are downloaded, once, and kept by the browser's cache.
import { env, pipeline } from '@huggingface/transformers'
import runtimeScript from '../../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.mjs?url'
import runtimeWasm from '../../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm?url'
import type { FromWorker, ToWorker } from './workerProtocol'

const send = (m: FromWorker) => postMessage(m)
const here = (path: string) => new URL(path, self.location.href).href

// Several threads need the page to be cross-origin isolated (electron/src/isolation.cjs); without it, one.
const threads = self.crossOriginIsolated ? Math.max(1, Math.min(8, navigator.hardwareConcurrency || 4)) : 1
env.allowLocalModels = false // no probing of the app's own address for model files
env.backends.onnx.wasm!.numThreads = threads
env.backends.onnx.wasm!.wasmPaths = { mjs: here(runtimeScript), wasm: here(runtimeWasm) }

type Recognizer = (audio: Float32Array) => Promise<{ text: string } | { text: string }[]>
let recognizer: Recognizer | null = null

async function load(repo: string) {
  try {
    recognizer = (await pipeline('automatic-speech-recognition', repo, {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status === 'progress' && p.file && p.total) send({ type: 'progress', file: p.file, loaded: p.loaded ?? 0, total: p.total })
      },
    })) as unknown as Recognizer
    send({ type: 'ready', threads })
  } catch (e) {
    send({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}

async function transcribe(id: number, audio: Float32Array) {
  try {
    if (!recognizer) throw new Error('The speech model is not loaded.')
    const out = await recognizer(audio)
    send({ type: 'result', id, text: (Array.isArray(out) ? out[0]?.text : out.text) ?? '' })
  } catch (e) {
    send({ type: 'error', id, message: e instanceof Error ? e.message : String(e) })
  }
}

onmessage = (e: MessageEvent<ToWorker>) => {
  if (e.data.type === 'load') void load(e.data.repo)
  else void transcribe(e.data.id, e.data.audio)
}
