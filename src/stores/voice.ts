// Dictation: the state of the microphone button and the work behind it (the speech model, the
// microphone, and the session that turns audio into words). The words go to whichever message box
// is the target: the box registers itself with `setTarget` (see ChatView.vue).
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { prefs } from '../app/preferences'
import { micProblem, startCapture, type Capture } from '../voice/capture'
import { DictationSession, type Sink } from '../voice/dictation'
import { SpeechEngine } from '../voice/engine'
import { VOICE_MODEL_INFO, type VoiceModel } from '../voice/models'

/** Where dictated words go. */
export interface VoiceTarget extends Sink {
  /** Called when dictation starts, to put the caret in the box. */
  focus?(): void
}

export type VoiceStatus = 'off' | 'loading' | 'listening' | 'stopping'

/** The speech model is freed this long after dictation stops (it takes memory), and loaded again from its cache next time. */
const KEEP_MS = 2 * 60 * 1000

export const useVoice = defineStore('voice', () => {
  const status = ref<VoiceStatus>('off')
  /** 0..100 while the model downloads or loads. */
  const progress = ref(0)
  /** Why dictation couldn't start or stopped, in words for the person. Cleared by the next start. */
  const error = ref<string | null>(null)
  /** Threads the model runs on: more is faster, and needs the page to be cross-origin isolated. */
  const threads = ref(0)
  const active = computed(() => status.value === 'loading' || status.value === 'listening')
  const available = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia

  let target: VoiceTarget | null = null
  let engine: SpeechEngine | null = null
  let loadedModel: VoiceModel | null = null
  let session: DictationSession | null = null
  let capture: Capture | null = null
  let idle: ReturnType<typeof setTimeout> | null = null
  /** Bumped by every start and stop, so a start that is overtaken (stopped while loading) quietly gives up. */
  let turn = 0

  function setTarget(t: VoiceTarget) {
    target = t
  }

  /** A message box is going away: if it was the target, dictation into it ends (nothing is left to receive the words). */
  function clearTarget(t: VoiceTarget) {
    if (target !== t) return
    target = null
    if (status.value !== 'off') void stop(false)
  }

  function release() {
    if (idle) clearTimeout(idle)
    idle = setTimeout(() => {
      engine?.dispose()
      engine = null
      loadedModel = null
      threads.value = 0
    }, KEEP_MS)
  }

  async function loadModel(model: VoiceModel): Promise<SpeechEngine> {
    if (idle) clearTimeout(idle)
    if (engine?.loaded && loadedModel === model) return engine
    engine ??= new SpeechEngine()
    progress.value = 0
    threads.value = await engine.load(VOICE_MODEL_INFO[model].repo, (p) => (progress.value = p))
    loadedModel = model
    return engine
  }

  async function start() {
    if (status.value !== 'off') return
    if (!target) return void (error.value = 'Open a chat to dictate into.')
    const mine = ++turn
    const sink = target
    error.value = null
    status.value = 'loading'
    try {
      const recognizer = await loadModel(prefs.voiceModel.get())
      if (mine !== turn) return
      const fresh = new DictationSession(recognizer, sink, {
        longestPhraseMs: prefs.voiceLongestPhrase.get() * 1000,
        onError: (e) => {
          // One reading failing is not worth stopping for; a model that has gone away is.
          if (session === fresh) error.value = micProblem(e)
        },
      })
      session = fresh
      capture = await startCapture((piece) => fresh.push(piece))
      if (mine !== turn) return void teardown(false)
      status.value = 'listening'
      sink.focus?.()
    } catch (e) {
      if (mine !== turn) return
      error.value = micProblem(e)
      teardown(false)
    }
  }

  /** Stop listening. What is being said is finished first and kept, unless `keep` is false. */
  async function stop(keep = true) {
    if (status.value === 'off' || status.value === 'stopping') return
    ++turn
    status.value = 'stopping'
    capture?.stop()
    capture = null
    const done = session
    session = null
    if (keep) await done?.stop().catch(() => {})
    else done?.cancel()
    status.value = 'off'
    release()
  }

  function teardown(keep: boolean) {
    capture?.stop()
    capture = null
    if (keep) void session?.stop()
    else session?.cancel()
    session = null
    status.value = 'off'
    release()
  }

  const toggle = () => (active.value ? stop() : start())

  return { status, progress, error, threads, active, available, setTarget, clearTarget, start, stop, toggle }
})
