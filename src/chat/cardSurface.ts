// Where cards are drawn when it isn't a chat: in a plugin's element (`api.chat.render`).
// A card there never touches the chat on screen. What the user answers goes to the plugin,
// and what it may read is what the plugin may. MessageBody and ReplyBlock find it by
// injection; chat cards have none.

import type { InjectionKey } from 'vue'
import type { ReplyCard, ReplyEvent } from '../plugins/api'

export interface CardSurface {
  plugin: string
  /** Keeps what was picked here apart from the chat's, and from the plugin's other places. */
  stateKey(): string
  /** The element the reply is drawn into. */
  root: HTMLElement
  /** May cards read files of the open folder (the plugin's "fs")? */
  files: boolean
  /** Is anyone listening? Without it there's nothing to send an answer to. Reactive. */
  listens(): boolean
  /** Tell the plugin. False if it didn't take it. */
  send(event: ReplyEvent): Promise<boolean>
}

export const CARD_SURFACE: InjectionKey<CardSurface> = Symbol('card-surface')

/** The cards whose saved state is itself the user's answer, with the value to report. */
export function answerOf(name: string, isTemplate: boolean, saved: unknown): { value: unknown } | null {
  if (name === 'checklist' || name === 'calc') return { value: saved }
  return isTemplate ? { value: (saved as { s?: unknown } | null)?.s ?? null } : null
}

/** A card as an event names it. */
export const replyCard = (name: string, title: string, source: string): ReplyCard => ({ name, title, source })
