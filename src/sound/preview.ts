// Tinkr's own use of its sounds: the sample played by the volume slider and the "Test"
// button in Settings. It goes through the same path as a plugin's sound.

import { prefs } from '../app/preferences'
import type { SoundName } from '../plugins/api'
import { usePlugins } from '../stores/plugins'
import { createSounds } from './player'
import { loadBytes, webAudio } from './webAudio'

let sounds: ReturnType<typeof createSounds> | null = null

export function playPreview(name: SoundName) {
  sounds ??= createSounds({
    out: webAudio,
    settings: { enabled: () => prefs.soundEnabled.get(), volume: () => prefs.soundVolume.get() / 100 },
    fileUrl: (path) => path,
    load: loadBytes,
    warn: (message) => usePlugins().addLog('tinkr', 'warn', message),
  })
  // A new sample replaces the one still ringing.
  sounds.stopAll()
  sounds.api.play(name)
}
