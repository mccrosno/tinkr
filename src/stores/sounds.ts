// The sounds and sound events there are: Tinkr's own, plus what plugins added while
// they're loaded. And which sound each event plays: the user's choice if they made one,
// else a plugin's suggestion, else the event's own. Plugins never write the user's
// choices, so unloading one only takes its entries out of here.

import { defineStore } from 'pinia'
import { computed, markRaw, shallowRef, type ShallowRef } from 'vue'
import { soundEventPrefs } from '../app/preferences'
import type { Disposable, SoundName } from '../plugins/api'
import { BUILT_IN_EVENTS, SOUND_TITLES } from '../sound/catalog'
import { BUILT_IN_SOUNDS, type Clip } from '../sound/player'
import { usePlugins } from './plugins'

export interface SoundEntry {
  id: string
  title: string
  /** The plugin's display name; null for Tinkr's own. */
  from: string | null
  clip: Clip
}

export interface EventEntry {
  id: string
  title: string
  description?: string
  from: string | null
  /** What it plays by itself. */
  clip: Clip
  defaultOn: boolean
}

/** A plugin's suggestion for what an event plays. */
export interface Override {
  event: string
  plugin: string
  from: string
  clip: Clip
}

/** The saved choice that means "whatever the event plays by default". */
export const DEFAULT_SOUND = 'default'

const builtInSounds: SoundEntry[] = (Object.keys(BUILT_IN_SOUNDS) as SoundName[]).map((id) => ({ id, title: SOUND_TITLES[id], from: null, clip: { tones: BUILT_IN_SOUNDS[id] } }))
const builtInEvents: EventEntry[] = Object.entries(BUILT_IN_EVENTS).map(([id, e]) => ({
  id,
  title: e.title,
  description: e.description,
  from: null,
  clip: { tones: BUILT_IN_SOUNDS[e.sound] },
  defaultOn: e.defaultOn,
}))

export const useSounds = defineStore('sounds', () => {
  // Shallow: entries are never changed, only added and removed.
  const addedSounds = shallowRef<SoundEntry[]>([])
  const addedEvents = shallowRef<EventEntry[]>([])
  const overrides = shallowRef<Override[]>([])

  const sounds = computed(() => [...builtInSounds, ...addedSounds.value])
  const events = computed(() => [...builtInEvents, ...addedEvents.value])

  /** Put `entry` in `list`; disposing takes out that very entry, whatever has its id by then. */
  function add<T extends object>(list: ShallowRef<T[]>, entry: T): Disposable {
    const raw = markRaw(entry)
    list.value = [...list.value, raw]
    return { dispose: () => void (list.value = list.value.filter((x) => x !== raw)) }
  }

  const event = (id: string) => events.value.find((e) => e.id === id) ?? null
  const sound = (id: string) => sounds.value.find((s) => s.id === id) ?? null

  function addSound(entry: SoundEntry) {
    if (sound(entry.id)) throw new Error(`a sound with id "${entry.id}" is already registered`)
    return add(addedSounds, entry)
  }

  function addEvent(entry: EventEntry) {
    if (event(entry.id)) throw new Error(`a sound event with id "${entry.id}" is already registered`)
    return add(addedEvents, entry)
  }

  /**
   * Whose suggestion counts: the plugin whose name sorts first, so it's the same after
   * every restart and hot reload. A plugin's newer suggestion replaces its older one.
   */
  function overrideFor(id: string): Override | null {
    let found: Override | null = null
    for (const o of overrides.value) if (o.event === id && (!found || o.plugin <= found.plugin)) found = o
    return found
  }

  function addOverride(override: Override): Disposable {
    const before = overrideFor(override.event)
    const handle = add(overrides, override)
    if (before && before.plugin !== override.plugin) {
      const [winner, loser] = before.plugin < override.plugin ? [before, override] : [override, before]
      usePlugins().addLog(
        loser.plugin,
        'warn',
        `"${winner.from}" and "${loser.from}" both set the "${override.event}" sound; "${winner.from}" is used (first by plugin name). The user can choose another in Settings > Sound.`,
      )
    }
    return handle
  }

  const prefsFor = (id: string) => soundEventPrefs(id, event(id)?.defaultOn ?? false)

  /** What the event plays now; null if there's no such event. */
  function clipFor(id: string): Clip | null {
    const entry = event(id)
    if (!entry) return null
    // A chosen sound whose plugin is off stays chosen; the default plays meanwhile.
    return sound(prefsFor(id).sound.get())?.clip ?? overrideFor(id)?.clip ?? entry.clip
  }

  /** What "Default" means for this event now, in words. */
  function defaultLabel(id: string) {
    const override = overrideFor(id)
    if (override) return `Default (from ${override.from})`
    const clip = event(id)?.clip
    const same = builtInSounds.find((s) => clip && 'tones' in s.clip && 'tones' in clip && s.clip.tones === clip.tones)
    return same ? `Default (${same.title})` : 'Default'
  }

  return { sounds, events, event, sound, addSound, addEvent, addOverride, prefsFor, clipFor, defaultLabel }
})
