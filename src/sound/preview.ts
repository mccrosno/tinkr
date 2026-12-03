// Tinkr's own use of its sounds: its player, and the sample played by the volume slider
// and the "Test" buttons in Settings. They go through the same path as a plugin's sound.

import { prefs } from '../app/preferences'
import type { SoundName } from '../plugins/api'
import { usePlugins } from '../stores/plugins'
import { BUILT_IN_SOUNDS, createSounds, type AudioOut, type Clip } from './player'
import { loadBytes, webAudio } from './webAudio'

export function tinkrPlayer(out: AudioOut = webAudio) {
  return createSounds({
    out,
    settings: { enabled: () => prefs.soundEnabled.get(), volume: () => prefs.soundVolume.get() / 100 },
    fileUrl: (path) => path,
    load: loadBytes,
    warn: (message) => usePlugins().addLog('tinkr', 'warn', message),
  })
}

let sounds: ReturnType<typeof createSounds> | null = null

export function playPreview(what: SoundName | Clip) {
  sounds ??= tinkrPlayer()
  // A new sample replaces the one still ringing.
  sounds.stopAll()
  sounds.playClip(typeof what === 'string' ? { tones: BUILT_IN_SOUNDS[what] } : what)
}
