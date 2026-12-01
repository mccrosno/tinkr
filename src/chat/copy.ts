// The chat's Copy buttons: on each code block (MessageBody.vue) and under each of
// Claude's replies (CopyButton.vue).

import type { ChatMessage } from '../stores/chat'

/** How long a button shows that it worked (ms). */
export const COPIED_MS = 1500

/** Put text on the clipboard. False if the webview wouldn't. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/**
 * Each finished reply's whole text (Markdown), under the id of its last piece, which is
 * where its Copy button goes. A reply is everything Claude said between two of the
 * user's messages: its text comes in pieces, with tool calls in between. The reply of
 * the turn running now (`activeTurn`) isn't finished.
 */
export function replyTexts(messages: ChatMessage[], activeTurn: string | null): Map<number, string> {
  const replies = new Map<number, string>()
  let pieces: string[] = []
  let last: ChatMessage | undefined
  const end = () => {
    const running = activeTurn !== null && last?.turnId === activeTurn
    if (last && pieces.length && !running) replies.set(last.id, pieces.join('\n\n'))
    pieces = []
    last = undefined
  }
  for (const message of messages) {
    if (message.role === 'user') end()
    else if (message.role === 'assistant') {
      if (message.text) pieces.push(message.text)
      last = message
    }
  }
  end()
  return replies
}
