// What plugins added to the color picker: groups of swatches and modes of their own.

import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import type { ColorModePicker, Disposable } from '../plugins/api'

type Swatch = { color: string; name: string }

export interface SwatchGroupEntry {
  key: number
  plugin: string
  title: string
  colors: Swatch[]
}

export interface ColorModeEntry {
  /** New for every registration, so the tab is rebuilt when its plugin registers again. */
  id: number
  /** "<plugin>.<id>": which tab is chosen is remembered by this, across reloads. */
  key: string
  plugin: string
  title: string
  /** Draw into `el`; returns the way to undo it. Must not throw. */
  mount(el: HTMLElement, picker: ColorModePicker): () => void
}

let nextId = 1

export const useColorExtras = defineStore('colorExtras', () => {
  const swatches = shallowRef<SwatchGroupEntry[]>([])
  const modes = shallowRef<ColorModeEntry[]>([])
  /** The tab last chosen ("" is Tinkr's own), for as long as Tinkr runs. */
  const chosen = ref('')

  function addSwatches(group: Omit<SwatchGroupEntry, 'key'>): Disposable & { set(colors: Swatch[]): void } {
    const key = nextId++
    swatches.value = [...swatches.value, { ...group, key }]
    return {
      set: (colors) => void (swatches.value = swatches.value.map((g) => (g.key === key ? { ...g, colors } : g))),
      dispose: () => void (swatches.value = swatches.value.filter((g) => g.key !== key)),
    }
  }

  function addMode(mode: Omit<ColorModeEntry, 'id'>): Disposable {
    const id = nextId++
    modes.value = [...modes.value, { ...mode, id }]
    return { dispose: () => void (modes.value = modes.value.filter((m) => m.id !== id)) }
  }

  return { swatches, modes, chosen, addSwatches, addMode }
})
