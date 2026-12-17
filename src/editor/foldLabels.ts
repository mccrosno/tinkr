// The label drawn where a block is folded. Tinkr's own is "⋯ 4 lines"; a plugin can say what
// the block is instead (`api.editor.registerFoldLabel`). The editor asks for the label once, when
// the user folds, and keeps what it got for as long as the block stays folded.

import { Facet, type EditorState } from '@codemirror/state'

/** What a folded block is called. */
export interface FoldLabel {
  text: string
  title?: string
  className?: string
}

/** Answers for a folded range, or null to leave it to the editor's own label. Provided per file by the plugin text extension. */
export type FoldLabeler = (state: EditorState, range: { from: number; to: number }, lines: number) => FoldLabel | null

export const foldLabeler = Facet.define<FoldLabeler, FoldLabeler | null>({ combine: (all) => all[0] ?? null })

/** What `codeFolding` keeps for a folded block: its line count and, if a plugin gave one, its label. */
export interface FoldInfo {
  lines: number
  label: FoldLabel | null
}

/** The lines a folded block hides. */
export const hiddenLineCount = (state: EditorState, range: { from: number; to: number }) => state.doc.lineAt(range.to).number - state.doc.lineAt(range.from).number

/** Called by the editor when a block is folded. */
export function prepareFold(state: EditorState, range: { from: number; to: number }): FoldInfo {
  const lines = hiddenLineCount(state, range)
  const labeler = state.facet(foldLabeler)
  let label: FoldLabel | null = null
  try {
    label = labeler ? labeler(state, range, lines) : null
  } catch {
    label = null
  }
  return { lines, label }
}

/** Checks what a plugin returned: text up to 80 characters, plain strings only. */
export function cleanLabel(value: unknown): FoldLabel | null {
  const raw = typeof value === 'string' ? { text: value } : value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  if (!raw || typeof raw.text !== 'string') return null
  const text = raw.text.replace(/\s+/g, ' ').trim().slice(0, 80)
  if (!text) return null
  return {
    text,
    ...(typeof raw.title === 'string' && raw.title ? { title: raw.title.slice(0, 200) } : {}),
    ...(typeof raw.className === 'string' && raw.className ? { className: raw.className } : {}),
  }
}
