// Named, styled ranges in the message box: a stretch of real text that wears a CSS class
// (dictation's not-yet-settled words are the first user). The text is ordinary draft text, so
// it is sent, selected and deleted like any other. What these add is that the range follows
// edits made around it, goes away if the person types inside it, and can be replaced by the
// code that owns it without those replacements landing in Undo.

import { Annotation, StateEffect, StateField, Transaction, type ChangeDesc, type EditorState, type Extension, type TransactionSpec } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'

/** The looks a range can have. A new look is a name here plus a rule in `composerEditor.ts`. */
export const RANGE_STYLE = {
  /** Words that may still change (dictation not yet settled): quieter than the rest. */
  interim: 'cm-range-interim',
} as const
export type RangeStyle = keyof typeof RANGE_STYLE

export type StyledRange = { id: string; from: number; to: number; style: RangeStyle }

const setRange = StateEffect.define<StyledRange>()
const clearRange = StateEffect.define<string>()
/** Marks an edit made by the code that owns a range, so the range isn't dropped by it. */
const ownEdit = Annotation.define<boolean>()

/**
 * Did the edit reach into `from`..`to`: delete or replace part of it, or type strictly inside?
 * Work that only ends where the range begins, or starts where it ends, leaves it alone, which
 * is what deleting the sentence just before it is.
 */
function editsInside(changes: ChangeDesc, from: number, to: number): boolean {
  let hit = false
  changes.iterChangedRanges((a, b) => {
    if (a === b ? a > from && a < to : a < to && b > from) hit = true
  })
  return hit
}

const field = StateField.define<StyledRange[]>({
  create: () => [],
  update(ranges, tr) {
    let next = ranges
    if (tr.docChanged) {
      const own = tr.annotation(ownEdit) === true
      next = next.flatMap((r) => {
        // Typing inside it, or deleting part of it, makes it the person's text.
        if (!own && editsInside(tr.changes, r.from, r.to)) return []
        const from = tr.changes.mapPos(r.from, 1)
        const to = tr.changes.mapPos(r.to, -1)
        return to > from ? [{ ...r, from, to }] : []
      })
    }
    for (const e of tr.effects) {
      if (e.is(setRange)) next = [...next.filter((r) => r.id !== e.value.id), e.value]
      else if (e.is(clearRange)) next = next.filter((r) => r.id !== e.value)
    }
    return next
  },
  provide: (f) =>
    EditorView.decorations.from(f, (ranges): DecorationSet =>
      Decoration.set(
        [...ranges].sort((a, b) => a.from - b.from).map((r) => Decoration.mark({ class: RANGE_STYLE[r.style] }).range(r.from, r.to)),
        true,
      ),
    ),
})

export const styledRanges: Extension = field

/** The range called `id`, where it is now. */
export const rangeOf = (state: EditorState, id: string): StyledRange | undefined => state.field(field).find((r) => r.id === id)

/**
 * Put `text` in the range called `id` (replacing what it held), or at `at` when it has none,
 * and style it. The caret goes to the end if it was at the end of the old range. The edit is
 * kept out of Undo: undoing should take back what the person did, not each revised guess.
 */
export function replaceRange(state: EditorState, id: string, text: string, style: RangeStyle, at: number): TransactionSpec {
  const old = rangeOf(state, id)
  const head = state.selection.main.head
  // New text that follows a word gets a space between them; the space is ordinary text, outside the range.
  const before = old || at === 0 ? '' : state.doc.sliceString(at - 1, at)
  const gap = text && before && !/\s/.test(before) && !/^\s/.test(text) ? ' ' : ''
  const from = old?.from ?? at + gap.length
  const to = old?.to ?? at + gap.length
  const atEnd = head === to || head === from || head === at
  const end = from + text.length
  return {
    changes: old ? { from, to, insert: text } : { from: at, to: at, insert: gap + text },
    effects: text ? setRange.of({ id, from, to: end, style }) : clearRange.of(id),
    selection: atEnd && state.selection.main.empty ? { anchor: end } : undefined,
    annotations: [ownEdit.of(true), Transaction.addToHistory.of(false)],
    scrollIntoView: true,
  }
}

/** Stop styling the range called `id`; its text stays. */
export const forgetRange = (id: string): TransactionSpec => ({ effects: clearRange.of(id) })
