// A small picture of the whole file on the right edge (@replit/codemirror-minimap draws it
// and scrolls the editor when it is clicked or dragged). This file adds Tinkr's part:
// colored bars to its left for the changes of a review or diff (green added, red removed)
// and for Find matches (amber), and the Settings that turn it on and choose how it draws.

import { getChunks } from '@codemirror/merge'
import { getSearchQuery, searchPanelOpen } from '@codemirror/search'
import { EditorState, StateField, type Extension, type Text } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { showMinimap } from '@replit/codemirror-minimap'
import type { MinimapText } from '../app/preferences'

/** What a marked line is: a change, or a place Find matched. */
export type MarkKind = 'added' | 'removed' | 'match'
export type Marks = { changes: Record<number, MarkKind>; matches: Record<number, MarkKind> }

/** Past these, marking is skipped, so a huge file or a one-letter search can't slow typing. */
const MAX_MARKED_LINES = 20_000
const MAX_MATCHES = 1000
const MAX_SEARCHED_CHARS = 2_000_000

interface Chunk {
  fromB: number
  toB: number
  endB: number
}

/** Line numbers (1-based) the changes touch: added or changed lines, or the line where lines were only removed. */
export function changeMarks(chunks: readonly Chunk[], doc: Text): Record<number, MarkKind> {
  const lines: Record<number, MarkKind> = {}
  let count = 0
  for (const c of chunks) {
    if (c.toB === c.fromB) {
      lines[doc.lineAt(Math.min(c.fromB, doc.length)).number] ??= 'removed'
      if (++count > MAX_MARKED_LINES) break
      continue
    }
    const first = doc.lineAt(c.fromB).number
    const last = doc.lineAt(Math.max(c.fromB, Math.min(c.endB, doc.length))).number
    for (let n = first; n <= last; n++) {
      lines[n] = 'added'
      if (++count > MAX_MARKED_LINES) return lines
    }
  }
  return lines
}

/** Lines where the open Find bar's search matches. */
export function matchMarks(state: EditorState): Record<number, MarkKind> {
  const lines: Record<number, MarkKind> = {}
  if (!searchPanelOpen(state) || state.doc.length > MAX_SEARCHED_CHARS) return lines
  const query = getSearchQuery(state)
  if (!query.valid || !query.search) return lines
  const cursor = query.getCursor(state)
  let found = 0
  for (let step = cursor.next(); !step.done && found < MAX_MATCHES; step = cursor.next(), found++) lines[state.doc.lineAt(step.value.from).number] = 'match'
  return lines
}

const same = (a: Record<number, MarkKind>, b: Record<number, MarkKind>) => {
  const ka = Object.keys(a)
  return ka.length === Object.keys(b).length && ka.every((k) => a[Number(k)] === b[Number(k)])
}

/** The marks for the document now. Kept as the same object while nothing changed, so the minimap isn't redrawn for nothing. */
const marks = StateField.define<Marks>({
  create: (state) => ({ changes: changeMarks(getChunks(state)?.chunks ?? [], state.doc), matches: matchMarks(state) }),
  update(value, tr) {
    // A change of text, a Find query (an effect) or a diff baseline (an effect) may move the marks.
    if (!tr.docChanged && !tr.effects.length && !tr.reconfigured) return value
    const next = { changes: changeMarks(getChunks(tr.state)?.chunks ?? [], tr.newDoc), matches: matchMarks(tr.state) }
    return same(next.changes, value.changes) && same(next.matches, value.matches) ? value : next
  },
})

/** Canvas can't read `var(--x)`, so read the theme's color now. */
function themeColor(name: string, fallback: string) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}

const COLORS: Record<MarkKind, [string, string]> = {
  added: ['--tk-ok', '#6cc189'],
  removed: ['--tk-danger', '#ef8a7e'],
  match: ['--tk-warn', '#e0b45c'],
}

function gutter(lines: Record<number, MarkKind>): Record<number, string> {
  const out: Record<number, string> = {}
  for (const [line, kind] of Object.entries(lines)) out[Number(line)] = themeColor(...COLORS[kind])
  return out
}

/**
 * The minimap for the current Settings, or nothing. `fits` is false in a narrow editor,
 * where it would take room the code needs.
 */
export function minimap(options: { on: boolean; fits: boolean; text: MinimapText }): Extension {
  if (!options.on || !options.fits) return []
  const create = () => ({ dom: document.createElement('div') })
  return [
    marks,
    showMinimap.compute([marks], (state) => {
      const { changes, matches } = state.field(marks)
      return { create, displayText: options.text === 'plain' ? 'blocks' : 'characters', showOverlay: 'always', gutters: [gutter(changes), gutter(matches)] }
    }),
    // The scrollbar ticks (changeTicks.ts) show the same changes: with the minimap they step aside.
    EditorView.editorAttributes.of({ class: 'tk-has-minimap' }),
  ]
}
