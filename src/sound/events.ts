// Playing an event's sound: whether the user wants to hear it now, and the wiring from
// the agent's events to Tinkr's own (the table in catalog.ts).

import { browserHasFocus } from '../browser/focus'
import { prefs } from '../app/preferences'
import type { Sound } from '../plugins/api'
import { useChat } from '../stores/chat'
import { usePlugins } from '../stores/plugins'
import { useSounds } from '../stores/sounds'
import { BUILT_IN_EVENTS } from './catalog'
import type { AudioOut, Clip } from './player'
import { tinkrPlayer } from './preview'

/** What a call that plays nothing returns. */
export const silentSound = (): Sound => ({ stop: () => {}, done: Promise.resolve(false) })

const focused = () => typeof document !== 'undefined' && (document.hasFocus() || browserHasFocus())

/**
 * Play what the event is set to, if it's on and the user wants it now. `onScreen`: what
 * it's about is in view, which only matters while Tinkr is the window in front.
 */
export function playEvent(id: string, player: { playClip(clip: Clip): Sound }, { onScreen = true, hasFocus = focused } = {}): Sound {
  const store = useSounds()
  const clip = store.clipFor(id)
  if (!clip || !store.prefsFor(id).enabled.get()) return silentSound()
  if (prefs.soundOnlyWhenAway.get() && onScreen && hasFocus()) return silentSound()
  return player.playClip(clip)
}

/**
 * Chimes 1.x (the example plugin) plays its own sound for each of Tinkr's events, so
 * while it runs Tinkr's stay quiet and nothing is heard twice. Chimes 2 sets the sounds
 * through the API instead. Matched by name and version, on purpose: nothing else about a
 * plugin says what it listens for.
 */
export function oldChimesRunning() {
  return usePlugins().plugins.some((p) => p.name === 'chimes' && !p.builtIn && p.state === 'active' && /^1(\.|$)/.test(String(p.manifest.version)))
}

/** Play Tinkr's event sounds from now on; returns "stop". */
export function startEventSounds(options: { out?: AudioOut; hasFocus?: () => boolean } = {}) {
  const chat = useChat()
  const player = tinkrPlayer(options.out)
  /** An event's last sound: several requests at once ring once, not on top of each other. */
  const last = new Map<string, Sound>()
  return chat.onAgentEvent((event) => {
    for (const [id, { turns }] of Object.entries(BUILT_IN_EVENTS)) {
      const about = turns(event, chat.runningTurns).filter(chat.hasTurn)
      if (!about.length || oldChimesRunning()) continue
      // On screen: the chat shown, in a chat panel that's open.
      const chatShown = usePlugins().panels.get('chat')?.visible ?? false
      const onScreen = chatShown && about.every(chat.isTurnOnScreen)
      last.get(id)?.stop()
      last.set(id, playEvent(id, player, { onScreen, hasFocus: options.hasFocus }))
    }
  })
}
