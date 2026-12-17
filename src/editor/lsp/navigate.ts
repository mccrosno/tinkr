// Moving to a place a server named (a definition, a reference), and finding the name under the cursor.

import { EditorSelection, type EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useEditor } from '../../stores/editor'
import { toOffset } from './convert'

/** The name (letters, digits, `_` and `$`) the cursor is in or touching, or null. */
export function wordAt(state: EditorState, pos: number): { from: number; to: number } | null {
  const range = state.wordAt(pos)
  if (!range) return null
  const text = state.sliceDoc(range.from, range.to)
  return /[\w$]/.test(text) ? { from: range.from, to: range.to } : null
}

/** A place in a file: in this document it moves the cursor, in another it opens that file at the line. */
export async function goToLocation(view: EditorView, here: string, target: { path: string; line: number; character: number }) {
  if (target.path === here) {
    const at = toOffset(view.state.doc, target)
    view.dispatch({ selection: EditorSelection.cursor(at), effects: EditorView.scrollIntoView(at, { y: 'center' }), userEvent: 'select.definition' })
    view.focus()
    return
  }
  await useEditor().open(target.path, target.line + 1)
}
