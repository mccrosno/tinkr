// The "+" beside a line of a file in a branch review: it follows the pointer, and stays
// (filled) on lines that have a comment.

import { StateEffect, StateField } from '@codemirror/state'
import { EditorView, GutterMarker, gutter } from '@codemirror/view'

const hover = StateEffect.define<number | null>()
/** The start of the line under the pointer. */
const hovered = StateField.define<number | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(hover)) return e.value
    return tr.docChanged ? null : value
  },
})

class Plus extends GutterMarker {
  constructor(readonly has: boolean) {
    super()
  }
  eq(other: Plus) {
    return other.has === this.has
  }
  toDOM() {
    const el = document.createElement('button')
    el.type = 'button'
    el.className = this.has ? 'tk-comment-mark has' : 'tk-comment-mark'
    el.textContent = this.has ? '●' : '+'
    el.title = this.has ? 'Edit comment' : 'Comment on this line'
    el.setAttribute('aria-label', el.title)
    return el
  }
}

const look = EditorView.baseTheme({
  '.tk-comment-gutter': { minWidth: '18px', cursor: 'pointer' },
  '.tk-comment-mark': { width: '16px', padding: '0', border: '0', borderRadius: 'var(--tk-radius-sm)', background: 'var(--tk-accent)', color: 'var(--tk-bg)', cursor: 'pointer', font: 'inherit', lineHeight: 'inherit' },
  '.tk-comment-mark.has': { background: 'none', color: 'var(--tk-accent)' },
})

export function reviewGutter(commented: Set<number>, open: (line: number, text: string, x: number, y: number) => void) {
  const over = (view: EditorView, y: number) => {
    const block = view.lineBlockAtHeight(y - view.documentTop)
    if (view.state.field(hovered) !== block.from) view.dispatch({ effects: hover.of(block.from) })
  }
  return [
    hovered,
    look,
    gutter({
      class: 'tk-comment-gutter',
      lineMarker(view, block) {
        const has = commented.has(view.state.doc.lineAt(block.from).number)
        return has || view.state.field(hovered) === block.from ? new Plus(has) : null
      },
      lineMarkerChange: (u) => u.startState.field(hovered, false) !== u.state.field(hovered, false),
      domEventHandlers: {
        mousemove(view, _block, e) {
          over(view, (e as MouseEvent).clientY)
          return false
        },
        mousedown(view, block, e) {
          const line = view.state.doc.lineAt(block.from)
          const at = e as MouseEvent
          e.preventDefault()
          // After this press is over, or the box would take it as a press outside itself.
          setTimeout(() => open(line.number, line.text, at.clientX, at.clientY))
          return true
        },
      },
    }),
    EditorView.domEventHandlers({
      mousemove(e, view) {
        over(view, e.clientY)
      },
      mouseleave(_e, view) {
        view.dispatch({ effects: hover.of(null) })
      },
    }),
  ]
}
