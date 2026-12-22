// Opening another copy of a panel that allows it (`PanelDefinition.multiple`), such as a
// second Window view to watch two windows at once. The registry makes the copy
// (`openInstance`); this puts it in the layout, beside the panel it came from.

import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { useNotifications } from '../stores/notifications'

/** Open another copy of `from` (the first panel or any of its copies), beside it. Its id, or null. */
export function openAnother(from: string): string | null {
  const plugins = usePlugins()
  const layout = useLayout()
  const base = plugins.panels.get(from)?.base ?? from
  const id = plugins.openInstance(base)
  if (!id) {
    useNotifications().show({ level: 'warn', text: 'No more copies of this panel can be opened. Close one first.' })
    return null
  }
  layout.show(id)
  // Beside what it was opened from, along the card's longer side, so that both stay in view.
  const card = layout.view()?.cards.find((c) => c.tabs.includes(from) && !c.hidden)
  // A copy stands alone: never as a tab among other panels (or its sibling copies). If it
  // can't go beside the one it came from (that one is hidden), it takes the window's edge.
  if (card) layout.move(id, { beside: from, side: card.box.width >= card.box.height ? 'right' : 'bottom' })
  else layout.move(id, { edge: 'right' })
  return id
}
