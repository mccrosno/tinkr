// What's being dragged out of the dock, for the parts of the window that take a drop of
// their own. DockLayout.vue does the dragging (with pointer events, so it behaves the
// same in every webview); an element marked `data-pin-target` (the rail) pins a panel
// dropped on it, among its `data-pin` buttons. The rail starts the same drag from one of
// its icons, to reorder the icons or to put the panel somewhere in the dock.

import { ref, shallowRef } from 'vue'
import type { PanelId } from './dock'

/** A panel is being dragged over the place that pins it. */
export const overPinTarget = ref(false)

/**
 * Where on the rail a dropped panel would go: before the pin with this id, or at the end
 * (null). Undefined while nothing is over the rail.
 */
export const pinDropBefore = ref<PanelId | null | undefined>(undefined)

/** Start dragging a panel from a press outside the dock (a rail icon). Set by DockLayout.vue while it's mounted. */
export const startPanelDrag = shallowRef<((e: PointerEvent, panel: PanelId, title: string) => void) | null>(null)

/**
 * Where among the rail's drawn pins a drop at `y` goes: before the first pin whose middle
 * is below it, or at the end. The rail runs top to bottom in both its forms.
 */
export function pinBefore(y: number, pins: { id: PanelId; top: number; height: number }[]): PanelId | null {
  return pins.find((p) => y < p.top + p.height / 2)?.id ?? null
}
