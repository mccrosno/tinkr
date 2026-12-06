// Pinned chats: the ones the user keeps at the top of the chat list, in an order they set
// by dragging. The ids are kept in settings.json (`prefs.pinnedChats`). Pure, tested in
// test/chatOrder.test.ts.

export const MAX_PINNED = 100
/** The whole manual order of the other chats can be longer than the pins. */
export const MAX_ORDER = 1000

/** Saved ids, checked: the file can be edited by hand. Text only, no repeats, not too many. */
export function cleanPins(saved: unknown, max = MAX_PINNED): string[] {
  if (!Array.isArray(saved)) return []
  return [...new Set(saved.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length < 200))].slice(0, max)
}

/**
 * The chats split into the pinned ones, in the user's order, and the rest in the order
 * they came. A pinned id with no chat in the list (another folder, or deleted) is skipped.
 */
export function splitPinned<T extends { sessionId: string }>(chats: readonly T[], pins: readonly string[]): { pinned: T[]; rest: T[] } {
  const byId = new Map(chats.map((c) => [c.sessionId, c]))
  const pinned = pins.flatMap((id) => byId.get(id) ?? [])
  const taken = new Set(pinned.map((c) => c.sessionId))
  return { pinned, rest: chats.filter((c) => !taken.has(c.sessionId)) }
}

/**
 * `pins` with `id` placed just before `before` (the end if `before` is null or not pinned),
 * pinning it if it wasn't. Dropping a chat on itself changes nothing.
 */
export function placePin(pins: readonly string[], id: string, before: string | null, max = MAX_PINNED): string[] {
  if (id === before) return [...pins]
  const without = pins.filter((p) => p !== id)
  const at = before === null ? -1 : without.indexOf(before)
  if (at < 0) return [...without, id].slice(-max)
  return [...without.slice(0, at), id, ...without.slice(at)].slice(0, max)
}

/** `pins` with `id` moved one place up or down (and no change at an end, or if it isn't pinned). */
export function nudgePin(pins: readonly string[], id: string, by: -1 | 1): string[] {
  const i = pins.indexOf(id)
  const j = i + by
  if (i < 0 || j < 0 || j >= pins.length) return [...pins]
  const next = [...pins]
  ;[next[i], next[j]] = [next[j]!, next[i]!]
  return next
}

export const unpin = (pins: readonly string[], id: string): string[] => pins.filter((p) => p !== id)

/**
 * The chats in the user's own order: the ones they've placed, in that order, after any the
 * order doesn't know (new chats, newest first as they came), which go on top.
 */
export function applyOrder<T extends { sessionId: string }>(chats: readonly T[], order: readonly string[]): T[] {
  const byId = new Map(chats.map((c) => [c.sessionId, c]))
  const placed = order.flatMap((id) => byId.get(id) ?? [])
  const known = new Set(placed.map((c) => c.sessionId))
  return [...chats.filter((c) => !known.has(c.sessionId)), ...placed]
}
