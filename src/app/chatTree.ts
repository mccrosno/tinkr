// Which chat is nested under which, saved in settings.json beside the pinned chats (the
// agents' own saved chats have no place for it). The rules are in chat/tree.ts.

import { MAX_ORDER, cleanPins } from '../chat/order'
import type { Links } from '../chat/tree'
import { useSettings } from '../stores/settings'

const LINKS = 'chat.tree'
const CLOSED = 'chat.collapsed'
const ORDER = 'chat.childOrder'

function list(key: string) {
  return {
    get: (): string[] => cleanPins(useSettings().appValue<unknown>(key, []), MAX_ORDER),
    set(ids: readonly string[]) {
      const clean = cleanPins(ids, MAX_ORDER)
      useSettings().setAppValue(key, clean.length ? clean : undefined)
    },
  }
}

export const chatLinks = {
  get(): Links {
    const saved = useSettings().appValue<unknown>(LINKS, {})
    if (!saved || typeof saved !== 'object') return {}
    return Object.fromEntries(Object.entries(saved).filter((e): e is [string, string] => typeof e[1] === 'string'))
  },
  set(links: Links) {
    useSettings().setAppValue(LINKS, Object.keys(links).length ? { ...links } : undefined)
  },
}

/** The chats whose nested chats are folded away. */
export const closedChats = list(CLOSED)
/** The order the user gave nested chats; empty = oldest first. */
export const childOrder = list(ORDER)
