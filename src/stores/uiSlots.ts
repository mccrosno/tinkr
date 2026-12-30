// What plugins added inside Tinkr with `api.ui.mount`. components/PluginSlot.vue draws
// each slot's entries, in an element of their own.

import { defineStore } from 'pinia'
import { shallowRef } from 'vue'
import { isHidden } from '../plugins/hidden'
import type { Disposable, SlotContext, SlotName } from '../plugins/api'

export const SLOTS: readonly SlotName[] = ['chat.aboveComposer', 'chat.belowComposer', 'chat.belowMessage', 'chat.list.bottom', 'titlebar.end']

export interface SlotEntry {
  id: number
  plugin: string
  slot: SlotName
  /** Build the content in `el`; returns the way to undo it. Must not throw. */
  mount(el: HTMLElement, context: SlotContext): () => void
}

let nextId = 1

export const useUiSlots = defineStore('uiSlots', () => {
  /** Sorted by plugin name, then in the order added. */
  const entries = shallowRef<SlotEntry[]>([])

  function add(plugin: string, slot: SlotName, mount: SlotEntry['mount']): Disposable {
    if (!SLOTS.includes(slot)) throw new Error(`there's no slot called ${JSON.stringify(slot)}; the slots are: ${SLOTS.join(', ')}`)
    const entry: SlotEntry = { id: nextId++, plugin, slot, mount }
    const at = entries.value.findIndex((e) => e.plugin > plugin)
    const next = [...entries.value]
    next.splice(at < 0 ? next.length : at, 0, entry)
    entries.value = next
    return { dispose: () => void (entries.value = entries.value.filter((e) => e !== entry)) }
  }

  /** Has any plugin added to this slot? Places that repeat (each message) ask once. */
  const used = (slot: SlotName) => entries.value.some((e) => e.slot === slot && !isHidden(e.plugin))

  return { entries, add, used }
})
