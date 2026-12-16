// Tinkr's own sounds by name, and the events it plays a sound for. Settings, Claude's
// settings tools and the plugin API all read these tables, so a new event is one entry
// here (and its name in `SoundEventName`), and a new sound is an entry in
// `BUILT_IN_SOUNDS` (player.ts) and `SOUND_TITLES` (and its name in `SoundName`). The
// compiler says if one of them is missing.

import type { AgentEvent } from '../agent/types'
import type { SoundEventName, SoundName } from '../plugins/api'

export const SOUND_TITLES: Record<SoundName, string> = {
  info: 'Drop',
  done: 'Chord',
  attention: 'Knock',
  error: 'Low fall',
}

export interface BuiltInEvent {
  title: string
  description: string
  /** What it plays while neither the user nor a plugin says otherwise. */
  sound: SoundName
  defaultOn: boolean
  /** What its desktop notification says (the chat's name goes under it). */
  notice: string
  /**
   * The turns this agent event is news about; none if it isn't this event. `running`
   * gives the turns going on now, for news that names none.
   */
  turns(event: AgentEvent, running: () => string[]): string[]
}

export const BUILT_IN_EVENTS: Record<SoundEventName, BuiltInEvent> = {
  done: {
    title: 'A reply finishes',
    description: 'In any chat, also when Claude has answered but a background task is still running. Stopping a reply yourself makes no sound.',
    sound: 'done',
    defaultOn: true,
    notice: 'Claude finished',
    // "replyFinished": Claude answered while background tasks keep the turn open, so no "turnFinished" yet.
    turns: (e) => ((e.type === 'turnFinished' && e.outcome === 'success') || e.type === 'replyFinished' ? [e.turnId] : []),
  },
  error: {
    title: 'A reply ends in an error',
    description: 'Also when the agent process stops while a reply is under way.',
    sound: 'error',
    defaultOn: true,
    notice: 'A reply ended in an error',
    // A process that dies sends no "turnFinished" for what it was doing.
    turns: (e, running) => (e.type === 'turnFinished' && e.outcome === 'error' ? [e.turnId] : e.type === 'disconnected' ? running() : []),
  },
  attention: {
    title: 'Claude is waiting for you',
    description: 'A question, a plan to approve or a request for permission, in any chat.',
    sound: 'attention',
    defaultOn: true,
    notice: 'Claude is waiting for you',
    turns: (e) => (e.type === 'permissionRequest' ? [e.turnId] : []),
  },
}

export const isBuiltInEvent = (id: unknown): id is SoundEventName => typeof id === 'string' && Object.hasOwn(BUILT_IN_EVENTS, id)
