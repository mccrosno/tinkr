// What the editor is made of: CodeMirror's "basicSetup" written out, so the parts Tinkr
// changes can be changed. The differences from basicSetup:
//   - the mouse works as in VS Code: Alt+click adds a cursor, Shift+Alt+drag selects a
//     column (basicSetup uses Ctrl+click and Alt+drag);
//   - a folded block says how many lines it hides ("⋯ 4 lines");
//   - Ctrl+G (Go to line) and Ctrl+H (replace) are Tinkr's, see gotoLine.ts and findPanel.ts.

import { closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { bracketMatching, codeFolding, defaultHighlightStyle, foldGutter, foldKeymap, indentOnInput, syntaxHighlighting } from '@codemirror/language'
import { lintKeymap } from '@codemirror/lint'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { EditorState, type Extension } from '@codemirror/state'
import { prepareFold, type FoldInfo } from './foldLabels'
import { drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection } from '@codemirror/view'

/** How the mouse adds cursors and column selections: VS Code's keys. Pure, so it can be tested. */
export const MOUSE = {
  /** Alt+click puts another cursor where you click. */
  addsCursor: (e: { altKey: boolean; shiftKey?: boolean }) => e.altKey && !e.shiftKey,
  /** Shift+Alt+drag selects a column (a box of text). */
  columnSelect: (e: { altKey: boolean; shiftKey: boolean; button: number }) => e.altKey && e.shiftKey && e.button === 0,
}

/** The lines a folded block hides, for its marker. */
export const hiddenLines = (state: EditorState, range: { from: number; to: number }) => state.doc.lineAt(range.to).number - state.doc.lineAt(range.from).number

/**
 * "⋯ 4 lines": the marker in the text where a block is folded; clicking it unfolds. A plugin can name the block instead
 * (`api.editor.registerFoldLabel`).
 */
export function foldMarker(_view: EditorView, onclick: (event: Event) => void, info: FoldInfo | number): HTMLElement {
  const { lines, label } = typeof info === 'number' ? { lines: info, label: null } : info
  const el = document.createElement('span')
  el.className = label?.className ? `cm-foldPlaceholder ${label.className}` : 'cm-foldPlaceholder'
  el.textContent = label ? label.text : `⋯ ${lines} ${lines === 1 ? 'line' : 'lines'}`
  el.title = label?.title ?? 'Unfold'
  el.setAttribute('aria-label', 'Unfold')
  el.addEventListener('click', onclick)
  return el
}

export const tinkrSetup: Extension = [
  lineNumbers(),
  highlightActiveLineGutter(),
  highlightSpecialChars(),
  history(),
  // The arrow is a drawn chevron, centred in the line: the default is a text character, which sits low in most fonts.
  foldGutter({
    markerDOM(open) {
      const el = document.createElement('span')
      el.className = open ? 'tk-fold' : 'tk-fold tk-fold-closed'
      el.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>'
      return el
    },
  }),
  codeFolding({ preparePlaceholder: prepareFold, placeholderDOM: foldMarker }),
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  EditorView.clickAddsSelectionRange.of((e) => MOUSE.addsCursor(e)),
  rectangularSelection({ eventFilter: (e) => MOUSE.columnSelect(e) }),
  indentOnInput(),
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  bracketMatching(),
  closeBrackets(),
  // Suggestions are in completion.ts: Settings can switch them off.
  highlightActiveLine(),
  highlightSelectionMatches(),
  keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...completionKeymap, ...lintKeymap]),
]
