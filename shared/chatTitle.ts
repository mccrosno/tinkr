// The name a chat goes by when nobody has given it one: its first prompt, tidied. Used by
// the sidecar for the list of past chats and by the page for a chat that isn't in it yet.

/** Words people start a message with that say nothing about it. */
// A greeting only counts with punctuation after it: "hello there" is not about "there".
const OPENERS = /^(?:(?:(?:okay|ok|so|alright|yeah|yep|um|uh)(?=[\s,.!])|(?:hey|hi|hello)(?=\s*[,.!]))[\s,.!]+)+/i

/** `text` as a title of at most `max` characters, cut between words where it can be; '' if there is nothing in it. */
export function titleFromPrompt(text: string, max: number) {
  const whole = text.replace(/\s+/g, ' ').trim()
  const rest = whole.replace(OPENERS, '')
  // All opener ("Hey!") stays as it was.
  const title = !rest || rest === whole ? whole : rest[0]!.toUpperCase() + rest.slice(1)
  if (title.length <= max) return title
  const cut = title.slice(0, max - 1)
  const space = title[max - 1] === ' ' ? cut.length : cut.lastIndexOf(' ')
  // One very long word (a path, a link) is cut where it falls.
  return cut.slice(0, space > max / 2 ? space : cut.length).trimEnd() + '…'
}
