// `api.sounds`: short sounds for plugins, with Web Audio. A built-in sound or a list of
// notes is generated here; a file in the plugin's folder is fetched and decoded (so the
// type the file is served as doesn't matter). The user's switch and volume apply to
// all of them. Everything about the machine's audio is behind `AudioOut`, so the rules
// are tested without it (test/sound.test.ts); `webAudio.ts` is the real one.

import type { Sound, SoundName, SoundNote, SoundSource, SoundsApi } from '../plugins/api'

/** The longest a sound may last, and the most notes and file bytes it may have. */
export const MAX_SECONDS = 30
export const MAX_NOTES = 64
export const MAX_FILE_BYTES = 5 * 1024 * 1024
/** A plugin's sounds playing at once; one more stops its oldest. */
export const MAX_AT_ONCE = 4

/** A note with every part filled in. Times are in seconds. */
export interface Tone {
  frequency: number
  start: number
  length: number
  wave: 'sine' | 'square' | 'triangle' | 'sawtooth'
  volume: number
  /**
   * Struck and left to ring, with overtones, rather than held at one loudness. For the
   * built-in sounds; a plugin's notes are held.
   */
  struck?: boolean
}

/** A struck note: `at` and `ms` in milliseconds. */
const struck = (frequency: number, at: number, ms: number, volume = 1): Tone => ({ frequency, start: at / 1000, length: ms / 1000, wave: 'sine', volume, struck: true })

/**
 * Soft mallet notes, made to be told apart without looking: "info" is one short drop,
 * "done" rises and settles on a chord, "attention" knocks twice and lifts, "error" falls
 * and stays low.
 */
export const BUILT_IN_SOUNDS: Record<SoundName, Tone[]> = {
  // A5
  info: [struck(880, 0, 320, 0.8)],
  // E5, B5, with G#5 under the second to make the chord
  done: [struck(659.25, 0, 420, 0.8), struck(830.61, 95, 600, 0.35), struck(987.77, 95, 750, 0.85)],
  // D6, D6, then A5 up to F#6
  attention: [struck(1174.66, 0, 200, 0.7), struck(1174.66, 130, 200, 0.7), struck(880, 330, 600, 0.35), struck(1479.98, 330, 600, 0.65)],
  // G4 down to D#4
  error: [struck(392, 0, 300), struck(196, 0, 300, 0.4), struck(311.13, 150, 650), struck(155.56, 150, 650, 0.4)],
}

export interface AudioOut {
  /** Can sound be heard now? False if the webview is still holding it back. */
  ready(): Promise<boolean>
  decode(bytes: ArrayBuffer): Promise<unknown>
  /** Start playing; `ended` is called once when it stops by itself or is stopped. Returns "stop". */
  tones(tones: Tone[], volume: number, ended: () => void): () => void
  clip(decoded: unknown, volume: number, ended: () => void): () => void
}

const WAVES = ['sine', 'square', 'triangle', 'sawtooth']
const between = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && value >= min && value <= max

/** A plugin's notes, checked. Throws, saying what's wrong. */
export function tonesOf(notes: SoundNote[]): Tone[] {
  if (!Array.isArray(notes) || !notes.length || notes.length > MAX_NOTES) throw new Error(`a sound's "notes" is a list of 1 to ${MAX_NOTES} notes`)
  return notes.map((note, i) => {
    const { frequency, duration, at = 0, wave = 'sine', volume = 1 } = note ?? {}
    const wrong = (what: string) => new Error(`note ${i + 1}: ${what}`)
    if (!between(frequency, 20, 20_000)) throw wrong('"frequency" is a number of hertz from 20 to 20000')
    if (!between(duration, 1, MAX_SECONDS * 1000)) throw wrong('"duration" is a number of milliseconds, more than 0')
    if (!between(at, 0, MAX_SECONDS * 1000 - duration)) throw wrong(`"at" is milliseconds from the start; a sound ends within ${MAX_SECONDS} seconds`)
    if (!WAVES.includes(wave)) throw wrong(`"wave" is one of ${WAVES.join(', ')}`)
    if (!between(volume, 0, 1)) throw wrong('"volume" is from 0 to 1')
    return { frequency, start: at / 1000, length: duration / 1000, wave, volume }
  })
}

/** What to play, checked: tones, or the path of a file in the plugin's folder. */
export function readSource(source: SoundSource): { tones: Tone[] } | { file: string } {
  if (typeof source === 'string') {
    if (!Object.hasOwn(BUILT_IN_SOUNDS, source)) {
      throw new Error(`there's no built-in sound "${source}" (there are ${Object.keys(BUILT_IN_SOUNDS).join(', ')}; for a file, use { file: "..." })`)
    }
    return { tones: BUILT_IN_SOUNDS[source] }
  }
  if (source && 'notes' in source) return { tones: tonesOf(source.notes) }
  const file = source?.file
  // Inside the plugin's folder only: no address ("https:", "data:"), no "..", no leading slash.
  if (typeof file !== 'string' || !file || /^[\\/]|:|(^|[\\/])\.\.([\\/]|$)/.test(file)) {
    throw new Error('a sound is a built-in name, { notes: [...] } or { file: "path/in/this/plugin.wav" }')
  }
  return { file }
}

/** A sound ready for any player: its tones, or where its file is. */
export type Clip = { tones: Tone[] } | { url: string; name: string }

/** A source checked, with a file's path turned into its address. Throws like `readSource`. */
export function toClip(source: SoundSource, fileUrl: (path: string) => string): Clip {
  const what = readSource(source)
  return 'file' in what ? { url: fileUrl(what.file), name: what.file } : what
}

export interface SoundSettings {
  enabled(): boolean
  /** 0 to 1. */
  volume(): number
}

export interface SoundOptions {
  out: AudioOut
  settings: SoundSettings
  /** The URL of a file in the plugin's folder. */
  fileUrl(path: string): string
  load(url: string): Promise<ArrayBuffer>
  warn(message: string): void
}

/** One plugin's (or Tinkr's) player, and the means to silence it when it unloads. */
export function createSounds({ out, settings, fileUrl, load, warn }: SoundOptions): {
  api: Pick<SoundsApi, 'play'>
  playClip(clip: Clip, options?: { volume?: number }): Sound
  stopAll(): void
} {
  const playing = new Set<Sound>()
  let warnedHeld = false

  async function decode({ url, name }: { url: string; name: string }) {
    const bytes = await load(url)
    if (bytes.byteLength > MAX_FILE_BYTES) throw new Error(`${name} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`)
    return out.decode(bytes)
  }

  function playClip(clip: Clip, options: { volume?: number } = {}): Sound {
    const own = between(options.volume, 0, 1) ? options.volume : 1
    let stopped = false
    /** Set once it's audible. */
    let halt: (() => void) | null = null
    let finish!: (heard: boolean) => void
    const done = new Promise<boolean>((resolve) => (finish = resolve))
    const sound: Sound = {
      done,
      stop() {
        if (stopped) return
        stopped = true
        if (halt) halt()
        else end(false) // still loading
      },
    }
    function end(heard: boolean) {
      playing.delete(sound)
      finish(heard)
    }

    async function start() {
      const volume = settings.volume() * own
      if (!settings.enabled() || volume <= 0) return end(false)
      const decoded = 'url' in clip ? await decode(clip) : null
      const ready = await out.ready()
      if (stopped) return
      if (!ready) {
        // Dropped, not kept for later: a "done" chime minutes late would mislead.
        if (!warnedHeld) warn("a sound couldn't play: the window holds sound back until it has been clicked or typed in")
        warnedHeld = true
        return end(false)
      }
      const ended = () => end(true)
      halt = 'url' in clip ? out.clip(decoded, volume, ended) : out.tones(clip.tones, volume, ended)
    }

    for (const oldest of [...playing].slice(0, Math.max(0, playing.size - MAX_AT_ONCE + 1))) oldest.stop()
    playing.add(sound)
    start().catch((e) => {
      warn(`a sound couldn't play: ${e instanceof Error ? e.message : String(e)}`)
      end(false)
    })
    return sound
  }

  return {
    // A mistake in the call is thrown to the caller.
    api: { play: (source, options) => playClip(toClip(source, fileUrl), options) },
    playClip,
    stopAll: () => [...playing].forEach((s) => s.stop()),
  }
}
