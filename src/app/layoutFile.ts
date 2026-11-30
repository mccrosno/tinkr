// layouts.json in the config folder: the layout presets and how each was last arranged.
// Kept apart from settings.json because dockview's arrangements are long and not meant
// to be edited by hand. The layout store works with string keys and values (as with
// localStorage), so this translates: arrangements are stored as real JSON, not as JSON
// inside a string.

import type { KeyValueStore } from '../stores/layout'
import type { FileSystem } from '../workspace/fs'

const PREFIX = 'tinkr.layout.'

export interface LayoutFile {
  store: KeyValueStore
  /** There was no file yet. */
  isNew: boolean
  /** Why the file couldn't be read (it's then left alone, and changes aren't saved). */
  error: string | null
}

export async function openLayoutFile(fs: FileSystem, path: string, onError: (message: string) => void = () => {}): Promise<LayoutFile> {
  let data: Record<string, unknown> = {}
  let isNew = false
  let error: string | null = null
  try {
    const parsed: unknown = JSON.parse(await fs.readText(path))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('it should hold a JSON object')
    data = parsed as Record<string, unknown>
  } catch (e) {
    if (/not found|no such file|cannot find|os error 2/i.test(String(e))) isNew = true
    else error = `Couldn't read ${path}: ${String(e)}. Layout changes won't be saved until it's fixed or deleted.`
  }

  let dirty = false
  /** Writes run one after another, so two can't interleave in the file. */
  let writing: Promise<void> | null = null

  function write() {
    if (!dirty || error || writing) return
    dirty = false
    writing = fs
      .writeText(path, JSON.stringify(data, null, 2) + '\n')
      .catch((e) => onError(`Couldn't save ${path}: ${String(e)}`))
      .finally(() => {
        writing = null
        write() // something changed while this one ran
      })
  }

  function changed() {
    dirty = true
    // Several changes in a row (switching presets) make one write.
    queueMicrotask(write)
  }

  const short = (key: string) => (key.startsWith(PREFIX) ? key.slice(PREFIX.length) : key)

  const store: KeyValueStore = {
    getItem(key) {
      const value = data[short(key)]
      if (value === undefined) return null
      return typeof value === 'string' ? value : JSON.stringify(value)
    },
    setItem(key, value) {
      // Arrangements and the preset list arrive as JSON text; the active preset's id doesn't.
      data[short(key)] = /^[[{]/.test(value) ? safeParse(value) : value
      changed()
    },
    removeItem(key) {
      delete data[short(key)]
      changed()
    },
    flush: write,
  }
  return { store, isNew, error }
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
