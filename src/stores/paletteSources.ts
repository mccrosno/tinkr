// Searches that plugins add to the command palette (`api.palette.registerSource`): CSS classes,
// issues, bookmarks, anything a plugin can list and open. The palette asks every source as
// the user types; a source that fails or is slow never holds up the others.

import { defineStore } from 'pinia'
import { shallowRef } from 'vue'
import type { Disposable, PaletteItem } from '../plugins/api'

/** The most results one source shows. */
export const SOURCE_LIMIT = 20
/** How long a source has to answer before the palette stops waiting for it. */
export const SOURCE_TIMEOUT_MS = 1500

export interface PaletteSourceEntry {
  id: number
  plugin: string
  /** The heading over its results. */
  title: string
  /** Only asked when the query starts with this; it is cut off before `search`. */
  prefix: string
  /** Made safe by the plugin host: never throws. */
  search(query: string): Promise<PaletteItem[]>
  run(item: PaletteItem): Promise<void>
}

export interface SourceResults {
  source: PaletteSourceEntry
  items: PaletteItem[]
}

let nextId = 1

/** Checks what a source returned: only items with an id and a title, at most `SOURCE_LIMIT`. */
export function cleanItems(list: unknown): PaletteItem[] {
  if (!Array.isArray(list)) return []
  const items: PaletteItem[] = []
  for (const item of list) {
    if (items.length >= SOURCE_LIMIT) break
    if (!item || typeof item.id !== 'string' || typeof item.title !== 'string' || !item.title) continue
    items.push({ id: item.id, title: item.title, ...(typeof item.detail === 'string' ? { detail: item.detail } : {}) })
  }
  return items
}

/** Ask each source that applies to `query`; answers only the ones with results. */
export async function askSources(sources: readonly PaletteSourceEntry[], query: string, timeoutMs = SOURCE_TIMEOUT_MS): Promise<SourceResults[]> {
  const asked = await Promise.all(
    sources.map(async (source) => {
      if (!query.startsWith(source.prefix)) return null
      const rest = query.slice(source.prefix.length)
      // A source with a prefix is used on purpose, so it is asked even with nothing after the prefix.
      if (!rest.trim() && !source.prefix) return null
      let timer: ReturnType<typeof setTimeout> | undefined
      const slow = new Promise<PaletteItem[]>((resolve) => (timer = setTimeout(() => resolve([]), timeoutMs)))
      try {
        const items = cleanItems(await Promise.race([source.search(rest), slow]))
        return items.length ? { source, items } : null
      } catch {
        return null
      } finally {
        clearTimeout(timer)
      }
    }),
  )
  return asked.filter((r): r is SourceResults => r !== null)
}

export const usePaletteSources = defineStore('paletteSources', () => {
  const sources = shallowRef<PaletteSourceEntry[]>([])

  function add(source: Omit<PaletteSourceEntry, 'id'>): Disposable {
    const entry = { ...source, id: nextId++ }
    sources.value = [...sources.value, entry]
    return { dispose: () => void (sources.value = sources.value.filter((s) => s !== entry)) }
  }

  return { sources, add }
})
