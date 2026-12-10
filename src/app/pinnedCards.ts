// Cards pinned to panels. The "Card" panel can be open up to 8 times; each copy shows one
// pinned card, saved with its text and folder so it survives restarts and the chat being
// deleted.

import { shallowRef } from 'vue'
import { useLayout } from '../stores/layout'
import { useNotifications } from '../stores/notifications'
import { usePlugins } from '../stores/plugins'
import { useWorkspace } from '../stores/workspace'
import { pinnedCardsFile } from './cardFiles'
import { openAnother } from './panelInstances'

export const CARD_PANEL = 'card'

export interface PinnedCard {
  name: string
  title: string
  source: string
  /** The folder its `from:` is read in; null for a card with typed data. */
  folder: string | null
}

const pins = shallowRef<Record<string, PinnedCard>>({})

const isPin = (p: unknown): p is PinnedCard => {
  const v = p as PinnedCard
  return !!v && typeof v.name === 'string' && typeof v.title === 'string' && typeof v.source === 'string' && (v.folder === null || typeof v.folder === 'string')
}

export function readPins(text: string | null): Record<string, PinnedCard> {
  try {
    const saved: unknown = JSON.parse(text ?? '{}')
    return saved && typeof saved === 'object' ? Object.fromEntries(Object.entries(saved).filter(([, p]) => isPin(p))) as Record<string, PinnedCard> : {}
  } catch {
    return {}
  }
}

pinnedCardsFile.onOpen(() => (pins.value = readPins(pinnedCardsFile.get())))

function save(next: Record<string, PinnedCard>) {
  pins.value = next
  pinnedCardsFile.set(JSON.stringify(next, null, 2))
}

/** What the panel with this id shows. Reactive. */
export const pinOf = (panel: string): PinnedCard | undefined => pins.value[panel]

/** Pin a card: into an empty Card panel, or another copy of it. */
export function pinCard(card: Omit<PinnedCard, 'folder'>) {
  const folder = useWorkspace().root
  const pin: PinnedCard = { ...card, folder }
  const plugins = usePlugins()
  const layout = useLayout()
  const open = [CARD_PANEL, ...plugins.instancesOf(CARD_PANEL)]
  // The same card again only brings its panel forward.
  const already = open.find((id) => pins.value[id]?.source === pin.source && pins.value[id]?.name === pin.name && pins.value[id]?.folder === folder)
  const empty = open.find((id) => !pins.value[id])
  const id = already ?? empty ?? openAnother(open.at(-1)!)
  if (!id) return
  save({ ...pins.value, [id]: pin })
  layout.show(id)
  useNotifications().show({ level: 'info', text: `Pinned "${card.title}".` })
}

/** Empty a Card panel; a copy is closed for good. */
export function unpinCard(panel: string) {
  const { [panel]: _gone, ...rest } = pins.value
  save(rest)
  const layout = useLayout()
  layout.close(panel)
}

/** Forget what a copy showed once it has ended. */
export function forgetPin(panel: string) {
  if (!pins.value[panel]) return
  const { [panel]: _gone, ...rest } = pins.value
  save(rest)
}
