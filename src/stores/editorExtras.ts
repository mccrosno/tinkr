// What plugins added to the editor: marks on lines (`api.editor.decorate`) and their own
// views of some file types (`api.editor.registerViewer`).

import { defineStore } from 'pinia'
import { shallowRef } from 'vue'
import type { MarginClaim } from '../editor/decorations'
import type { Disposable, LineDecoration } from '../plugins/api'
import { baseName, samePath } from '../workspace/fs'

export interface FileViewerEntry {
  /** New for every registration, so a view is rebuilt when its plugin registers again. */
  id: number
  plugin: string
  title: string
  /** Lower case, without the dot. */
  extensions: string[]
  /** Draw into `el`; returns the way to undo it. Must not throw. */
  mount(el: HTMLElement, file: { path: string; onDidChange(listener: () => void): Disposable }): () => void
}

/** One handle's marks. Replaced, never changed, so "is it the same object" says if it changed. */
export interface DecorationSetEntry {
  id: number
  path: string
  list: readonly LineDecoration[]
  /** Told when edits have moved the lines. The same set for as long as the handle lives. */
  moveListeners: Set<(list: readonly LineDecoration[]) => void>
}

/** A plugin's claim on the margin (`api.editor.registerMargin`). */
export interface MarginEntry extends MarginClaim {
  id: number
  /** Lower case, without the dot; null for every file. */
  extensions: string[] | null
}

let nextId = 1

export const useEditorExtras = defineStore('editorExtras', () => {
  const viewers = shallowRef<FileViewerEntry[]>([])
  const decorations = shallowRef<DecorationSetEntry[]>([])
  const margins = shallowRef<MarginEntry[]>([])

  function addViewer(viewer: Omit<FileViewerEntry, 'id'>): Disposable {
    const entry = { ...viewer, id: nextId++ }
    viewers.value = [...viewers.value, entry]
    return { dispose: () => void (viewers.value = viewers.value.filter((v) => v !== entry)) }
  }

  /** The view for a file, by its name's ending. The one registered last wins. */
  function viewerFor(path: string): FileViewerEntry | null {
    if (!viewers.value.length) return null
    const name = baseName(path).toLowerCase()
    return viewers.value.findLast((v) => v.extensions.some((x) => name.endsWith(`.${x}`))) ?? null
  }

  function addDecorations(path: string, list: readonly LineDecoration[]) {
    const id = nextId++
    const moveListeners: DecorationSetEntry['moveListeners'] = new Set()
    let last = list
    decorations.value = [...decorations.value, { id, path, list, moveListeners }]
    return {
      set(next: readonly LineDecoration[]) {
        decorations.value = decorations.value.map((d) => (d.id === id ? { ...d, list: next } : d))
      },
      /** The marks on the lines they are on now; what they were, once removed. */
      get: () => (last = decorations.value.find((d) => d.id === id)?.list ?? last),
      onMove(listener: (list: readonly LineDecoration[]) => void): Disposable {
        moveListeners.add(listener)
        return { dispose: () => void moveListeners.delete(listener) }
      },
      dispose(): void {
        decorations.value = decorations.value.filter((d) => d.id !== id)
      },
    }
  }

  /** The file's text changed: `move` says where each of its lines went. */
  function moveDecorations(path: string, move: (line: number) => number) {
    const moved: DecorationSetEntry[] = []
    const next = decorations.value.map((entry) => {
      if (!samePath(entry.path, path)) return entry
      let changed = false
      const list = entry.list.map((mark) => {
        const line = move(mark.line)
        const toLine = mark.toLine === undefined ? undefined : Math.max(line, move(mark.toLine))
        if (line === mark.line && toLine === mark.toLine) return mark
        changed = true
        return { ...mark, line, ...(toLine === undefined ? {} : { toLine }) }
      })
      if (!changed) return entry
      moved.push({ ...entry, list })
      return moved.at(-1)!
    })
    if (!moved.length) return
    decorations.value = next
    for (const entry of moved) for (const listener of entry.moveListeners) listener(entry.list)
  }

  const decorationsFor = (path: string) => decorations.value.filter((d) => samePath(d.path, path))

  function addMargin(claim: Omit<MarginEntry, 'id'>): Disposable {
    const entry = { ...claim, id: nextId++ }
    margins.value = [...margins.value, entry]
    return { dispose: () => void (margins.value = margins.value.filter((m) => m !== entry)) }
  }

  function marginsFor(path: string) {
    const name = baseName(path).toLowerCase()
    return margins.value.filter((m) => !m.extensions || m.extensions.some((x) => name.endsWith(`.${x}`)))
  }

  return { viewers, decorations, margins, addViewer, viewerFor, addDecorations, moveDecorations, decorationsFor, addMargin, marginsFor }
})
