// The speech models dictation can use. Both run on this computer; the files are downloaded once,
// from Hugging Face, the first time dictation is turned on, and kept for later.

export const VOICE_MODELS = ['moonshine-base', 'moonshine-tiny'] as const
export type VoiceModel = (typeof VOICE_MODELS)[number]

export const VOICE_MODEL_INFO: Record<VoiceModel, { repo: string; label: string; note: string }> = {
  'moonshine-base': { repo: 'onnx-community/moonshine-base-ONNX', label: 'Moonshine base', note: 'Most accurate; a larger download.' },
  'moonshine-tiny': { repo: 'onnx-community/moonshine-tiny-ONNX', label: 'Moonshine tiny', note: 'Smaller and a little quicker; makes more mistakes.' },
}

/** How much of the download is done, 0..100, from the per-file progress a model download reports. */
export function downloadPercent(files: Map<string, { loaded: number; total: number }>): number {
  let loaded = 0
  let total = 0
  for (const f of files.values()) {
    loaded += f.loaded
    total += f.total
  }
  return total > 0 ? Math.min(100, Math.floor((loaded / total) * 100)) : 0
}
