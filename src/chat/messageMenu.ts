// The right-click menu of a chat message. Tinkr has none of its own there, so it only
// appears when a plugin has something for that message ("chat.message.menu"), and never
// takes over a right-click the webview's menu is good for.

import type { MenuItem } from '../components/ContextMenu.vue'
import type { ActionTarget } from '../plugins/api'
import { slotItems } from '../plugins/menuActions'

/** Right-clicks on these keep the webview's menu (and plugins' own content keeps its). */
export const NATIVE_MENU = 'a, img, video, audio, canvas, input, textarea, select, [contenteditable]:not([contenteditable="false"]), [data-tk-slot]'

/** The parts of a contextmenu event this looks at (tests pass plain objects). */
export interface RightClick {
  defaultPrevented: boolean
  target: unknown
}

/** Is this right-click someone else's: handled already, on selected text, a link, a picture or a box? */
export function leavesMenuAlone(e: RightClick, selection: string) {
  if (e.defaultPrevented || selection) return true
  // A text node has no `closest`; its element does.
  const node = e.target as { closest?(selector: string): unknown; parentElement?: { closest(selector: string): unknown } | null } | null
  const element = node?.closest ? node : node?.parentElement
  return !!element?.closest?.(NATIVE_MENU)
}

/** The menu for one message, or null when no plugin has an item for it. */
export function messageMenu(target: Extract<ActionTarget, { kind: 'message' }>, copy: (text: string) => void): MenuItem[] | null {
  const items = slotItems('chat.message.menu', target)
  if (!items.length) return null
  return [{ label: 'Copy', action: 'copy', disabled: !target.text, run: () => copy(target.text) }, ...items]
}
