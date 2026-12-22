// What the user chose on the card for a layout change meant for every chat: keep it to this
// chat (the box is ticked to begin with) or let it reach every chat. The card is answered in the
// chat store and the change is made later, in app/panels.ts, so the choice waits here, in order,
// for the chat that asked (the same way a spin-off's form waits in `startPicks`).

const picks = new Map<string, boolean[]>()

/** The user allowed a change for every chat; `onlyHere` is what the box said. */
export function pushLayoutPick(chat: string, onlyHere: boolean) {
  picks.set(chat, [...(picks.get(chat) ?? []), onlyHere])
}

/**
 * The next choice for this chat's call. With none (the card was skipped, or the answer came some
 * other way) the answer is "only here": a change never reaches every chat without being asked for.
 */
export function takeLayoutPick(chat: string): boolean {
  const queue = picks.get(chat) ?? []
  const next = queue.shift()
  if (queue.length) picks.set(chat, queue)
  else picks.delete(chat)
  return next ?? true
}
