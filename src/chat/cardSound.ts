// What the chat's sound players share: one volume (remembered), and only one playing.

import { computed } from 'vue'
import { useSettings } from '../stores/settings'

const KEY = 'chat.cardVolume'

export function useCardVolume() {
  const settings = useSettings()
  return computed({
    get: () => Math.min(100, Math.max(0, Number(settings.appValue(KEY, 100)) || 0)),
    set: (v: number) => settings.setAppValue(KEY, v === 100 ? undefined : v),
  })
}

let playing: HTMLMediaElement | null = null
export function onlyThis(audio: HTMLMediaElement) {
  if (playing !== audio) playing?.pause()
  playing = audio
}

export const clock = (seconds: number) => {
  const s = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) : 0
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
