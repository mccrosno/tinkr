// The editor view's selection, for plugins (`api.editor.selection`). The view lives in
// EditorPane.vue, which says here how to read it and when it may have changed. Nothing
// is worked out unless a plugin is listening.

import type { SelectionInfo } from '../plugins/api'

let read: (() => SelectionInfo | null) | null = null
const listeners = new Set<() => void>()
let queued = false

export function provideSelection(reader: () => SelectionInfo | null) {
  read = reader
  return () => {
    if (read === reader) read = null
  }
}

export const currentSelection = (): SelectionInfo | null => read?.() ?? null

let readCursor: (() => { path: string; line: number } | null) | null = null

export function provideCursor(reader: NonNullable<typeof readCursor>) {
  readCursor = reader
  return () => {
    if (readCursor === reader) readCursor = null
  }
}

export const currentCursor = () => readCursor?.() ?? null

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
