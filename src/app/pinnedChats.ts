// The chats pinned to the top of the chat list, in the user's order: saved in settings.json
// under `chat.pinned` (not a setting the Settings panel shows). The rules are in chat/order.ts.

import { cleanPins } from '../chat/order'
import { useSettings } from '../stores/settings'

const KEY = 'chat.pinned'

export const pinnedChats = {
  get: (): string[] => cleanPins(useSettings().appValue<unknown>(KEY, [])),
  /** An empty list removes the key, so the file only holds what the user changed. */
  set(ids: readonly string[]) {
    const clean = cleanPins(ids)
    useSettings().setAppValue(KEY, clean.length ? clean : undefined)
  },
}
