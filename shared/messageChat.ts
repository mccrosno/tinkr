// What message_chat sends: one text, capped here for the sidecar (the tool's schema) and the app alike.

export const MESSAGE_LIMIT = 20_000

/** The text of a message to a chat, trimmed and capped; empty if there is none. */
export const messageText = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, MESSAGE_LIMIT) : '')
