// Whether something a plugin added (an inline mark, a block's note for Claude) is for this
// chat. The plugin's `when` is its own code, called while Tinkr draws a reply or builds the
// instructions: it gets a chat's description and nothing else, and a mistake in it only
// turns the thing off.

import type { ChatContext } from '../plugins/api'

export type ChatTest = ((chat: ChatContext) => boolean) | undefined

/**
 * No `when`: everywhere. With one, only in a chat it says yes to; where no chat is known
 * (a document preview, a task's transcript) a scoped thing stays off, so it can't leak
 * into places the plugin didn't mean.
 */
export function appliesTo(when: ChatTest, chat: ChatContext | null): boolean {
  if (typeof when !== 'function') return true
  if (!chat) return false
  try {
    return when(chat) === true
  } catch {
    return false
  }
}
