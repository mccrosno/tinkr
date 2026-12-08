// Pictures an agent generated, named by a reply's blocks. They're often saved outside the
// open folder, so a block gets them from the chat's own cards and no file is read. A card
// that a reply has placed in a `media` block is left out, so the picture isn't shown twice.

import type { ChatMessage } from '../../stores/chat'
import { replyMarkdown } from '../markdown'
import { parseMedia } from './parse'
import { splitReply } from './split'

const normal = (path: string) => path.replace(/\\/g, '/').replace(/^file:\/\/(\/(?=[a-z]:))?/i, '').toLowerCase()

/** Does `address` name the file `savedTo`: by its whole path, or by its name alone? */
export function names(address: string, savedTo: string) {
  let written = address
  try {
    written = decodeURIComponent(address)
  } catch {
    // A "%" that isn't an escape: the name as written.
  }
  const [a, b] = [normal(written), normal(savedTo)]
  return a === b || a === b.slice(b.lastIndexOf('/') + 1)
}

const generated = (m: ChatMessage) => (m.role === 'artifact' && m.artifact?.kind === 'image' && m.artifact.generated ? m.artifact : null)

/** A generated picture in this chat as a data: URL, or null if `address` names none. */
export function shownPicture(messages: ChatMessage[], address: string): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const card = generated(messages[i]!)
    if (card?.savedTo && !card.later && names(address, card.savedTo)) return `data:${card.mediaType};base64,${card.data}`
  }
  return null
}

/** The picture addresses in a reply's finished `media` blocks. */
function placedIn(text: string): string[] {
  if (!text.includes('media')) return []
  return splitReply(replyMarkdown, text, (name) => name === 'media').flatMap((part) => {
    if (part.kind !== 'block' || !part.closed || !part.source.trim()) return []
    return parseMedia(part.source).flatMap((row) => (row.picture ? [row.picture] : []))
  })
}

/** Ids of the picture cards that a reply after them (before the user speaks again) placed. */
export function placedPictures(messages: ChatMessage[]): Set<number> {
  const placed = new Set<number>()
  let waiting: { id: number; savedTo: string }[] = []
  for (const message of messages) {
    if (message.role === 'user') waiting = []
    const card = generated(message)
    if (card?.savedTo) waiting.push({ id: message.id, savedTo: card.savedTo })
    else if (message.role === 'assistant' && waiting.length) {
      const addresses = placedIn(message.text)
      for (const picture of waiting) if (addresses.some((a) => names(a, picture.savedTo))) placed.add(picture.id)
    }
  }
  return placed
}
