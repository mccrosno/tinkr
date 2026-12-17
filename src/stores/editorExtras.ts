// What plugins added to the editor: marks on lines (`api.editor.decorate`) and their own
// views of some file types (`api.editor.registerViewer`).

import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import type { MarginClaim } from '../editor/decorations'
import { reset, type Timed } from '../editor/budget'
import type { CompletionRequest, CompletionResponse, DecorateContext, Disposable, FoldContext, FoldLabelResult, HoverContext, HoverResult, LineDecoration, TextMark } from '../plugins/api'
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

/** Where a plugin's decorator or completion source applies. */
export interface TextScope {
  id: number
  plugin: string
  /** Editor language ids; null for every language. */
  languages: string[] | null
  /** Lower case, without the dot; null for any. */
  extensions: string[] | null
}
/** A plugin's drawing on the text (`api.editor.registerDecorator`), made safe to call. */
export interface DecoratorEntry extends TextScope, Timed {
  /** The lines on screen, or the whole file (and block widgets, multi-line replaces). */
  scope: 'viewport' | 'document'
  decorate(context: DecorateContext): TextMark[]
}
/** A plugin's name for folded blocks (`api.editor.registerFoldLabel`), made safe to call. */
export interface FoldLabelEntry extends TextScope, Timed {
  label(fold: FoldContext): string | FoldLabelResult | null
}
/** A plugin's suggestions (`api.editor.registerCompletionSource`), made safe to call. */
export interface CompleterEntry extends TextScope {
  complete(request: CompletionRequest): Promise<CompletionResponse | null>
}

/** A plugin's tooltip for text (`api.editor.registerHoverProvider`), made safe to call. */
export interface HoverEntry extends TextScope {
  hover(context: HoverContext): Promise<HoverResult | null>
}

/** Does a file fit what a decorator or source asked for? With both lists given, either is enough. */
export function inScope(scope: Pick<TextScope, 'languages' | 'extensions'>, path: string, language: string): boolean {
  if (!scope.languages && !scope.extensions) return true
  const name = baseName(path).toLowerCase()
  return !!scope.languages?.includes(language) || !!scope.extensions?.some((x) => name.endsWith(`.${x}`))
}

let nextId = 1

export const useEditorExtras = defineStore('editorExtras', () => {
  const viewers = shallowRef<FileViewerEntry[]>([])
  const decorations = shallowRef<DecorationSetEntry[]>([])
  const margins = shallowRef<MarginEntry[]>([])
  const decorators = shallowRef<DecoratorEntry[]>([])
  const completers = shallowRef<CompleterEntry[]>([])
  const foldLabels = shallowRef<FoldLabelEntry[]>([])
  /** Goes up when the editor should ask the decorators again. */
  const textRevision = ref(0)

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

  function addDecorator(entry: Omit<DecoratorEntry, 'id'>) {
    const made = { ...entry, id: nextId++ }
    decorators.value = [...decorators.value, made]
    textRevision.value++
    return {
      refresh() {
        // Asking again also gives a decorator that was turned off for being slow another chance.
        reset(made)
        textRevision.value++
      },
      dispose(): void {
        decorators.value = decorators.value.filter((d) => d !== made)
        textRevision.value++
      },
    }
  }
  const decoratorsFor = (path: string, language: string) => decorators.value.filter((d) => !d.off && inScope(d, path, language))

  function addFoldLabel(entry: Omit<FoldLabelEntry, 'id'>): Disposable {
    const made = { ...entry, id: nextId++ }
    foldLabels.value = [...foldLabels.value, made]
    return { dispose: () => void (foldLabels.value = foldLabels.value.filter((f) => f !== made)) }
  }
  const foldLabelsFor = (path: string, language: string) => foldLabels.value.filter((f) => !f.off && inScope(f, path, language))

  function addCompleter(entry: Omit<CompleterEntry, 'id'>): Disposable {
    const made = { ...entry, id: nextId++ }
    completers.value = [...completers.value, made]
    return { dispose: () => void (completers.value = completers.value.filter((c) => c !== made)) }
  }
  const completersFor = (path: string, language: string) => completers.value.filter((c) => inScope(c, path, language))

  const hovers = shallowRef<HoverEntry[]>([])
  function addHover(entry: Omit<HoverEntry, 'id'>): Disposable {
    const made = { ...entry, id: nextId++ }
    hovers.value = [...hovers.value, made]
    return { dispose: () => void (hovers.value = hovers.value.filter((h) => h !== made)) }
  }
  const hoversFor = (path: string, language: string) => hovers.value.filter((h) => inScope(h, path, language))

  return { viewers, decorations, margins, decorators, completers, foldLabels, hovers, addHover, hoversFor, textRevision, addFoldLabel, foldLabelsFor, addDecorator, decoratorsFor, addCompleter, completersFor, addViewer, viewerFor, addDecorations, moveDecorations, decorationsFor, addMargin, marginsFor }
})
