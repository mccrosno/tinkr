// The editor view's selection, for plugins (`api.editor.selection`). The view lives in
// EditorPane.vue, which says here how to read it and when it may have changed. Nothing
// is worked out unless a plugin is listening.

import type { SelectionInfo } from '../plugins/api'

// Every side of a split has a view; each one answers null unless it is the side being
// worked in, so the first answer found is the right one.
const readers = new Set<() => SelectionInfo | null>()
const listeners = new Set<() => void>()
let queued = false

export function provideSelection(reader: () => SelectionInfo | null) {
  readers.add(reader)
  return () => void readers.delete(reader)
}

export function currentSelection(): SelectionInfo | null {
  for (const read of readers) {
    const found = read()
    if (found) return found
  }
  return null
}

type CursorInfo = { path: string; line: number } | null
const cursorReaders = new Set<() => CursorInfo>()

export function provideCursor(reader: () => CursorInfo) {
  cursorReaders.add(reader)
  return () => void cursorReaders.delete(reader)
}

export function currentCursor(): CursorInfo {
  for (const read of cursorReaders) {
    const found = read()
    if (found) return found
  }
  return null
}

export function onSelectionMaybeChanged(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Told once the current round of changes is over, however many there were. */
export function selectionMaybeChanged() {
  if (!listeners.size || queued) return
  queued = true
  queueMicrotask(() => {
    queued = false
    for (const listener of listeners) listener()
  })
}
