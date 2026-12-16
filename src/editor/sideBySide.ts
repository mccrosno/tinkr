// The side-by-side review: the text from before Claude's edits on the left, the file now on
// the right (@codemirror/merge's MergeView), each change with Accept and Reject buttons.
// Both sides are read-only here: the file is edited in the inline view.

import { Compartment, EditorState, type Extension } from '@codemirror/state'
import { EditorView, ViewPlugin, lineNumbers } from '@codemirror/view'
import { MergeView, getChunks } from '@codemirror/merge'
import { chunkButton } from './chunkButtons'
import { acceptedBaseline, currentChunk, rejectedText } from './reviewNav'
import { tinkrTheme } from './theme'

export interface SideBySideCallbacks {
  /** One change accepted: the text from before Claude's edits, now matching it. */
  accept(baseline: string): void
  /** One change rejected: the text the file should have. */
  reject(text: string): void
  /** The changes, or the one the cursor is at, moved. */
  changes(info: { count: number; index: number }): void
}

export interface SideBySide {
  view: MergeView
  /** What follows Settings (font size, wrapping), and the language. Reconfigure with an effect on both. */
  preferences: Compartment
  language: Compartment
  setBaseline(text: string): void
  setText(text: string): void
  destroy(): void
}

/** The Accept and Reject buttons of each change, beside it in the right-hand editor. */
function changeButtons(getView: () => MergeView | null, cb: SideBySideCallbacks): Extension {
  return ViewPlugin.fromClass(
    class {
      layer = document.createElement('div')
      constructor(readonly view: EditorView) {
        this.layer.className = 'tk-change-buttons'
        view.dom.appendChild(this.layer)
        this.measure()
      }
      // The merge view changes the chunks with an effect of its own: any update may mean new ones.
      update() {
        this.measure()
      }
      measure() {
        this.view.requestMeasure({
          key: 'tk-change-buttons',
          read: (view) => {
            const top = view.documentTop - view.dom.getBoundingClientRect().top
            return (getChunks(view.state)?.chunks ?? []).map((c, i) => ({ i, top: top + view.lineBlockAt(c.fromB).top }))
          },
          write: (places) => {
            const have = this.layer.children
            if (have.length !== places.length) {
              this.layer.replaceChildren(
                ...places.map(({ i }) => {
                  const box = document.createElement('div')
                  box.className = 'cm-chunkButtons'
                  const act = (kind: 'accept' | 'reject') => (e: MouseEvent) => {
                    e.preventDefault()
                    const mv = getView()
                    const c = mv?.chunks[i]
                    if (!mv || !c) return
                    const before = mv.a.state.doc
                    const now = mv.b.state.doc
                    if (kind === 'accept') cb.accept(acceptedBaseline(before, now, c))
                    else cb.reject(rejectedText(before, now, c))
                  }
                  box.append(chunkButton('accept', act('accept')), chunkButton('reject', act('reject')))
                  return box
                }),
              )
            }
            places.forEach((p, n) => ((this.layer.children[n] as HTMLElement).style.top = `${p.top}px`))
          },
        })
      }
      destroy() {
        this.layer.remove()
      }
    },
  )
}

/** What the merge view is configured with; passed again when a side's text is replaced, since the package only decides what to collapse when configured. */
const MERGE = { gutter: true, highlightChanges: true, collapseUnchanged: { margin: 3, minSize: 6 } } as const

export function createSideBySide(parent: HTMLElement, baseline: string, text: string, extra: Extension, cb: SideBySideCallbacks): SideBySide {
  const preferences = new Compartment()
  const language = new Compartment()
  let view: MergeView | null = null
  const common: Extension = [lineNumbers(), EditorState.readOnly.of(true), tinkrTheme, preferences.of([]), language.of([]), extra]
  const report = EditorView.updateListener.of((u) => {
    const chunks = getChunks(u.state)?.chunks ?? []
    cb.changes({ count: chunks.length, index: currentChunk(chunks, u.state.selection.main.head) })
  })
  view = new MergeView({
    a: { doc: baseline, extensions: common },
    b: { doc: text, extensions: [common, changeButtons(() => view, cb), report] },
    parent,
    ...MERGE,
  })
  const replace = (v: EditorView, doc: string) => {
    if (v.state.doc.toString() !== doc) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: doc } })
  }
  return {
    view,
    preferences,
    language,
    setBaseline: (t) => {
      replace(view!.a, t)
      view!.reconfigure(MERGE)
    },
    setText: (t) => {
      replace(view!.b, t)
      view!.reconfigure(MERGE)
    },
    destroy: () => view?.destroy(),
  }
}
