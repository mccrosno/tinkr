// A card that fails in the last reply puts a note in the message box, so the agent hears of
// it with the user's next message and can fix it. Once per card: removing the chip sticks.

import { useChat } from '../../stores/chat'
import { cardRef } from '../refs'
import { isLastReply } from './next'
import { blockKey } from './state'

const offered = new Set<string>()

export function noteCardError(name: string, title: string, source: string, message: string) {
  const chat = useChat()
  const key = `${chat.sessionId ?? ''}:${blockKey(name, source)}`
  if (offered.has(key) || !isLastReply(chat.messages, source)) return
  offered.add(key)
  chat.addRef(cardRef(`${key}:error`, title || name, `The ${name} card couldn't be drawn: ${message}`, true))
}
