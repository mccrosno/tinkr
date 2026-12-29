// The chats whose reply cards may show pictures from any folder without a press. Only the user
// adds one: "Allow for this chat" under such a picture, or allowing files in any folder on a
// permission card. Kept in memory only, so it ends when the app closes, like the other grants.

import { reactive } from 'vue'

const chats = reactive(new Set<string>())

export const outsidePictures = {
  has: (chat: string | null) => !!chat && chats.has(chat),
  allow(chat: string | null) {
    if (chat) chats.add(chat)
  },
}
