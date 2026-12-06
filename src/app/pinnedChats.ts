// The chats pinned to the top of the chat list, in the user's order: saved in settings.json
// under `chat.pinned` (not a setting the Settings panel shows). The rules are in chat/order.ts.

import { cleanPins, MAX_ORDER } from '../chat/order'
import { useSettings } from '../stores/settings'

const KEY = 'chat.pinned'
const ORDER_KEY = 'chat.order'

export const pinnedChats = {
  get: (): string[] => cleanPins(useSettings().appValue<unknown>(KEY, [])),
  /** An empty list removes the key, so the file only holds what the user changed. */
  set(ids: readonly string[]) {
    const clean = cleanPins(ids)
    useSettings().setAppValue(KEY, clean.length ? clean : undefined)
  },
}

/** The order the user gave the chats that aren't pinned; empty = by date. */
export const chatOrder = {
  get: (): string[] => cleanPins(useSettings().appValue<unknown>(ORDER_KEY, []), MAX_ORDER),
  set(ids: readonly string[]) {
    const clean = cleanPins(ids, MAX_ORDER)
    useSettings().setAppValue(ORDER_KEY, clean.length ? clean : undefined)
  },
}
