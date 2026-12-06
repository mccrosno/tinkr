// The "next" block offers the user a few replies as buttons. They are only for the end of
// the conversation: once anything follows the reply, the choice has been made one way or another.

/** The part of a message that matters here. */
interface Row {
  role: string
  text: string
}

/**
 * Is the block with this `source` in the last thing said in the chat? Notices, tool lines,
 * cards and permission rows are skipped (a finished reply is often followed by a notice), but
 * a message from the user, or anything Claude said after it, means it has moved on.
 */
export function isLastReply(messages: readonly Row[], source: string): boolean {
  const last = [...messages].reverse().find((m) => m.role === 'user' || m.role === 'assistant')
  return !!last && last.role === 'assistant' && last.text.includes(source.trim())
}
