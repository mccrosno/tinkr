// CodeMirror look, built only from Tinkr's CSS variables (src/styles/tokens.css), so
// themes restyle the editor with no code changes.

import { EditorView, ViewPlugin } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import { builtinGlobals } from './builtinGlobals'

const chrome = EditorView.theme({
  // The font size is a preference (editor/settings.ts).
  '&': { height: '100%', color: 'var(--tk-text)', backgroundColor: 'var(--tk-bg)' },
  '.cm-scroller': {
    fontFamily: 'var(--tk-editor-font)',
    lineHeight: 'var(--tk-editor-line-height)',
    letterSpacing: 'var(--tk-editor-letter-spacing)',
    fontVariantLigatures: 'var(--tk-editor-ligatures)',
    fontFeatureSettings: 'var(--tk-editor-features)',
  },
  '.cm-content': { caretColor: 'var(--tk-accent)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--tk-accent)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--tk-selection)',
  },
  '.cm-gutters': { backgroundColor: 'var(--tk-bg)', color: 'var(--tk-gutter-text)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'var(--tk-active-line)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--tk-active-line)', color: 'var(--tk-text-muted)' },
  '.cm-matchingBracket': { outline: '1px solid var(--tk-border)', backgroundColor: 'transparent' },
  // `document`, `window`... (builtinGlobals.ts). The span rule also wins over the highlight style's own span when it sits inside the mark.
  '.cm-builtin-global, .cm-builtin-global span': { color: 'var(--tk-syntax-constant)' },
  // Every match is quiet; the one the selection is on is strong.
  '.cm-searchMatch': { backgroundColor: 'var(--tk-selection)', outline: '1px solid var(--tk-border)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--tk-focus)', outline: '1px solid var(--tk-accent)' },
  '.cm-panels': { backgroundColor: 'var(--tk-surface)', color: 'var(--tk-text)', borderColor: 'var(--tk-border)' },
  // Find and replace (findPanel.ts), drawn like the Search panel (components/SearchPanel.vue).
  '.tk-find': { display: 'flex', alignItems: 'flex-start', gap: '2px', padding: '6px 6px 6px 2px', fontFamily: 'var(--tk-font)', fontSize: 'calc(12.5px * var(--tk-text-scale))' },
  '.tk-find-expand': { flex: 'none', width: '18px', height: 'var(--tk-control-height)', padding: '0', border: '0', background: 'none', color: 'var(--tk-text-muted)', cursor: 'pointer' },
  '.tk-find-expand[hidden], .tk-find-box[hidden], .tk-find-side [hidden]': { display: 'none' },
  '.tk-find-fields': { flex: '1', minWidth: '0', maxWidth: '420px', display: 'flex', flexDirection: 'column', gap: '4px' },
  '.tk-find-box': { display: 'flex', alignItems: 'center', minWidth: '0', minHeight: 'var(--tk-control-height)', padding: '0 3px 0 0', border: '1px solid var(--tk-border)', borderRadius: 'var(--tk-radius-control)', background: 'var(--tk-surface)' },
  '.tk-find-box:focus-within': { borderColor: 'var(--tk-accent)' },
  '.tk-find-box.bad, .tk-find-box.bad:focus-within': { borderColor: 'var(--tk-danger)' },
  '.tk-find-box input': { flex: '1 1 60px', width: '0', minWidth: '0', padding: '3px 4px 3px 10px', border: '0', outline: 'none', background: 'none', color: 'var(--tk-text)', fontFamily: 'inherit', fontSize: 'inherit' },
  '.tk-find-box input::placeholder': { color: 'var(--tk-text-muted)' },
  '.tk-find-toggles': { display: 'flex', marginLeft: 'auto' },
  '.tk-find-toggle': { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: '22px', height: '22px', padding: '0 3px', border: '1px solid transparent', borderRadius: 'var(--tk-radius-sm)', background: 'none', color: 'var(--tk-text-muted)', fontSize: 'calc(12px * var(--tk-text-scale))', cursor: 'pointer' },
  '.tk-find-toggle.wholeWord': { textDecoration: 'underline' },
  '.tk-find-toggle:hover': { color: 'var(--tk-text)' },
  '.tk-find-toggle[aria-pressed="true"]': { borderColor: 'var(--tk-accent)', background: 'var(--tk-surface-2)', color: 'var(--tk-text)' },
  '.tk-find-side': { flex: 'none', display: 'flex', alignItems: 'center', gap: '2px', minHeight: 'var(--tk-control-height)' },
  '.tk-find-side .tk-icon-button': { width: 'var(--tk-control-height)', height: 'var(--tk-control-height)' },
  '.tk-find-count': { minWidth: '56px', padding: '0 6px', textAlign: 'right', color: 'var(--tk-text-muted)', whiteSpace: 'nowrap' },
  '.tk-find-count.bad': { color: 'var(--tk-danger)' },
  // Go to line (gotoLine.ts) uses the find bar's pieces.
  '.tk-goto': { alignItems: 'center' },
  '.tk-goto .tk-find-box': { width: '300px', flex: 'none' },
  '.tk-goto-hint': { padding: '0 10px', color: 'var(--tk-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  '.tk-goto-hint.bad': { color: 'var(--tk-danger)' },
  '.tk-goto-fill': { flex: '1' },

  // Other copies of the selected word, the bracket your cursor is next to and its partner,
  // and the cursors after the first (Alt+click, Ctrl+D...).
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--tk-text) 10%, transparent)', outline: '1px solid color-mix(in srgb, var(--tk-text) 14%, transparent)', borderRadius: '2px' },
  '.cm-searchMatch .cm-selectionMatch': { backgroundColor: 'transparent', outline: 'none' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--tk-selection)', outline: '1px solid var(--tk-accent)', borderRadius: '2px' },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'var(--tk-danger-bg)', outline: '1px solid var(--tk-danger)', borderRadius: '2px', color: 'var(--tk-danger)' },
  '.cm-cursor-secondary': { borderLeftColor: 'color-mix(in srgb, var(--tk-accent) 60%, transparent)' },

  // Brackets by depth (bracketColors.ts). The variable lets the syntax color of a bracket
  // follow whichever layer is drawn outside.
  '.tk-bracket-1': { color: 'var(--tk-syntax-bracket-1)', '--tk-bracket-now': 'var(--tk-syntax-bracket-1)' },
  '.tk-bracket-2': { color: 'var(--tk-syntax-bracket-2)', '--tk-bracket-now': 'var(--tk-syntax-bracket-2)' },
  '.tk-bracket-3': { color: 'var(--tk-syntax-bracket-3)', '--tk-bracket-now': 'var(--tk-syntax-bracket-3)' },
  '.tk-bracket-bad': { color: 'var(--tk-danger)', '--tk-bracket-now': 'var(--tk-danger)' },

  // Folding: the arrows in the gutter, and the marker where a block is folded.
  '.cm-foldGutter span': { display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', padding: '0 3px', color: 'var(--tk-gutter-text)', cursor: 'pointer' },
  '.cm-foldGutter .tk-fold-closed svg': { rotate: '-90deg' },
  '.cm-foldGutter span:hover': { color: 'var(--tk-text)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--tk-surface-2)', border: 'none', color: 'var(--tk-text-muted)', padding: '0 6px', margin: '0 4px', borderRadius: '4px', fontFamily: 'var(--tk-font)', fontSize: 'calc(11.5px * var(--tk-text-scale))', cursor: 'pointer' },
  '.cm-foldPlaceholder:hover': { color: 'var(--tk-text)', backgroundColor: 'var(--tk-border)' },
  '.cm-tooltip': { backgroundColor: 'var(--tk-popup)', border: '1px solid var(--tk-border)' },

  // What a language server says on hover or beside a suggestion (lsp/bridge.ts): signature in code type, then the notes.
  // Colors from a language server's semantic tokens, using the same theme variables as the grammar.
  '.cm-sem-function': { color: 'var(--tk-syntax-function)' },
  '.cm-sem-type': { color: 'var(--tk-syntax-type)' },
  '.cm-sem-property': { color: 'var(--tk-syntax-property)' },
  '.cm-sem-constant, .cm-sem-constant span': { color: 'var(--tk-syntax-constant)' },
  // The rename box and the list of references, in a panel above or below the text.
  '.tk-lsp-panel': { display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 10px', backgroundColor: 'var(--tk-popup)', color: 'var(--tk-text)', fontSize: 'calc(12.5px * var(--tk-text-scale))' },
  '.tk-lsp-panel input': { flex: '1', minWidth: '0', padding: '2px 6px', border: '1px solid var(--tk-border)', borderRadius: 'var(--tk-radius-sm)', backgroundColor: 'var(--tk-surface-2)', color: 'var(--tk-text)', fontFamily: 'var(--tk-mono, monospace)' },
  '.tk-lsp-hint': { color: 'var(--tk-text-muted)' },
  '.tk-lsp-references': { flexDirection: 'column', alignItems: 'stretch', maxHeight: '180px', overflow: 'auto' },
  '.tk-lsp-references ul': { margin: '0', padding: '0', listStyle: 'none' },
  '.tk-lsp-references li': { padding: '2px 4px', cursor: 'pointer', borderRadius: 'var(--tk-radius-sm)', fontFamily: 'var(--tk-mono, monospace)' },
  '.tk-lsp-references li:hover, .tk-lsp-references li:focus': { backgroundColor: 'var(--tk-surface-2)' },
  '.tk-lsp-references button': { marginLeft: 'auto', border: '0', background: 'none', color: 'var(--tk-text-muted)', cursor: 'pointer' },
  '.tk-lsp-signature strong': { color: 'var(--tk-accent)' },
  '.tk-lsp-hover': { maxWidth: '560px', maxHeight: '320px', overflow: 'auto', padding: '6px 10px', borderRadius: 'var(--tk-radius)', boxShadow: 'var(--tk-shadow)' },
  '.tk-plugin-hover p, .tk-plugin-hover pre': { margin: '2px 0', whiteSpace: 'pre-wrap', color: 'var(--tk-text)', fontSize: 'calc(12.5px * var(--tk-text-scale))' },
  '.tk-plugin-hover pre': { fontFamily: 'var(--tk-mono, monospace)' },
  '.tk-plugin-hover strong': { color: 'var(--tk-accent)', fontSize: 'calc(12px * var(--tk-text-scale))' },

  // The debugger (builtins/runDebug.ts): a dot in the margin for a breakpoint (hollow while the debugger hasn't confirmed it, struck through when off),
  // an arrow where the program is stopped, and the line itself tinted. Colors are the theme's `--tk-breakpoint` and `--tk-debug-line`.
  '.tk-bp': { color: 'var(--tk-breakpoint)', cursor: 'pointer', fontSize: '15px', lineHeight: '1', textAlign: 'center' },
  '.tk-bp-pending': { opacity: '0.55' },
  '.tk-bp-refused': { color: 'var(--tk-text-muted)' },
  '.tk-bp-off': { color: 'var(--tk-text-muted)', opacity: '0.7' },
  '.tk-bp-condition': { color: 'var(--tk-warn)' },
  '.tk-bp-log': { color: 'var(--tk-accent)' },
  '.tk-debug-here': { color: 'var(--tk-warn)', fontSize: '12px', textAlign: 'center' },
  '.tk-debug-here-bp': { color: 'var(--tk-breakpoint)' },
  '.tk-debug-line': { backgroundColor: 'var(--tk-debug-line)' },
  '.tk-debug-line.tk-debug-error': { backgroundColor: 'var(--tk-debug-error-line)' },
  '.tk-lsp-doc p': { margin: '4px 0', color: 'var(--tk-text)', fontSize: 'calc(12.5px * var(--tk-text-scale))', lineHeight: '1.45' },
  '.tk-lsp-doc code': { fontFamily: 'var(--tk-mono, monospace)', color: 'var(--tk-accent)' },
  '.tk-lsp-code': { margin: '2px 0', whiteSpace: 'pre-wrap', fontFamily: 'var(--tk-mono, monospace)', fontSize: 'calc(12.5px * var(--tk-text-scale))', color: 'var(--tk-text)' },

  // The suggestion list (completion.ts): 26px rows, a small icon for the kind, and a note
  // on the right saying where the word came from.
  '.cm-tooltip.cm-tooltip-autocomplete': { borderRadius: 'var(--tk-radius)', boxShadow: 'var(--tk-shadow)', padding: '4px', overflow: 'hidden' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--tk-mono, monospace)', maxHeight: '260px', minWidth: '240px' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { display: 'flex', alignItems: 'center', gap: '8px', height: '26px', padding: '0 8px', borderRadius: 'var(--tk-radius-sm)', color: 'var(--tk-text)' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--tk-surface-2)', color: 'var(--tk-text)' },
  '.cm-completionLabel': { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  '.cm-completionMatchedText': { textDecoration: 'none', fontWeight: '700', color: 'var(--tk-accent)' },
  '.cm-completionDetail': { marginLeft: '0', color: 'var(--tk-text-muted)', fontStyle: 'normal' },
  '.tk-completion-source': { color: 'var(--tk-text-muted)', fontFamily: 'var(--tk-font)', fontSize: 'calc(11.5px * var(--tk-text-scale))', whiteSpace: 'nowrap' },
  '.cm-completionIcon': { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none', order: '-1', width: '16px', height: '16px', margin: '0', padding: '0', borderRadius: '4px', opacity: '1', fontSize: '10px', fontWeight: '700', fontFamily: 'var(--tk-font)', lineHeight: '1', color: 'var(--tk-bg)', backgroundColor: 'var(--tk-syntax-variable)' },
  '.cm-completionIcon::after': { content: "'w'" },
  '.cm-completionIcon-keyword': { backgroundColor: 'var(--tk-syntax-keyword)' },
  '.cm-completionIcon-keyword::after': { content: "'k'" },
  '.cm-completionIcon-function, .cm-completionIcon-method': { backgroundColor: 'var(--tk-syntax-function)' },
  '.cm-completionIcon-function::after, .cm-completionIcon-method::after': { content: "'ƒ'" },
  '.cm-completionIcon-class, .cm-completionIcon-type, .cm-completionIcon-interface, .cm-completionIcon-enum': { backgroundColor: 'var(--tk-syntax-type)' },
  '.cm-completionIcon-class::after, .cm-completionIcon-type::after, .cm-completionIcon-interface::after, .cm-completionIcon-enum::after': { content: "'T'" },
  '.cm-completionIcon-variable': { backgroundColor: 'var(--tk-syntax-variable)' },
  '.cm-completionIcon-variable::after': { content: "'v'" },
  '.cm-completionIcon-property': { backgroundColor: 'var(--tk-syntax-property)' },
  '.cm-completionIcon-property::after': { content: "'p'" },
  '.cm-completionIcon-constant': { backgroundColor: 'var(--tk-syntax-constant)' },
  '.cm-completionIcon-constant::after': { content: "'c'" },
  '.cm-completionIcon-namespace': { backgroundColor: 'var(--tk-syntax-meta)' },
  '.cm-completionIcon-namespace::after': { content: "'n'" },
  '.cm-completionIcon-text': { backgroundColor: 'var(--tk-syntax-property)' },

  // Review diffs (@codemirror/merge's unified view): Claude's new lines are "changed
  // lines"; the text they replaced is shown above them as a read-only "deleted chunk".
  '&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine': { backgroundColor: 'var(--tk-diff-added-bg)' },
  '&.cm-merge-b .cm-changedText': { background: 'var(--tk-diff-added-strong)' },
  '.cm-deletedChunk': { backgroundColor: 'var(--tk-diff-removed-bg)', paddingLeft: '6px' },
  '.cm-deletedChunk .cm-deletedText, &.cm-merge-b .cm-deletedText': { background: 'var(--tk-diff-removed-strong)' },
  '&.cm-merge-b .cm-changedLineGutter': { background: 'var(--tk-ok)' },
  // "29 unchanged lines" between changes: the package picks light or dark colors by the editor's
  // flag, which this theme doesn't set, so it needs its own.
  '&.cm-editor .cm-collapsedLines': { background: 'var(--tk-surface)', color: 'var(--tk-text-muted)', borderTop: '1px solid var(--tk-border)', borderBottom: '1px solid var(--tk-border)', fontFamily: 'var(--tk-font)', fontSize: 'calc(12px * var(--tk-text-scale))' },
  '&.cm-editor .cm-collapsedLines:hover': { color: 'var(--tk-text)' },
  // The left column of the side-by-side review: the text from before Claude's edits.
  '&.cm-merge-a .cm-changedLine': { backgroundColor: 'var(--tk-diff-removed-bg)' },
  '&.cm-merge-a .cm-changedText': { background: 'var(--tk-diff-removed-strong)' },
  '&.cm-merge-a .cm-changedLineGutter': { background: 'var(--tk-danger)' },
  // Accept / Reject beside each change of the right column (sideBySide.ts).
  '.tk-change-buttons': { position: 'absolute', top: '0', left: '0', right: '0', height: '0', zIndex: '3' },
  '.cm-deletedLineGutter': { background: 'var(--tk-danger)' },
  '.cm-chunkButtons': { position: 'absolute', insetInlineEnd: '8px', display: 'flex', gap: '4px', zIndex: '2' },
  // The merge package colors these buttons itself (`.cm-deletedChunk button[name=accept]`):
  // these selectors are as specific, so the Tinkr look wins.
  '.cm-deletedChunk .cm-chunkButtons button, & .cm-chunkButtons button': {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '22px',
    height: '20px',
    margin: '0',
    padding: '0',
    borderRadius: 'var(--tk-radius-sm)',
    border: '1px solid var(--tk-border)',
    background: 'var(--tk-surface)',
    cursor: 'pointer',
  },
  '.cm-chunkButtons button svg': { width: '13px', height: '13px', fill: 'none', stroke: 'currentColor', strokeWidth: '2', strokeLinecap: 'round', strokeLinejoin: 'round' },
  '.cm-deletedChunk .cm-chunkButtons button:hover, & .cm-chunkButtons button:hover': { background: 'var(--tk-surface-2)' },
  '.cm-deletedChunk .cm-chunkButtons button[name=accept], & .cm-chunkButtons button[name=accept]': { color: 'var(--tk-ok)', background: 'var(--tk-surface)' },
  '.cm-deletedChunk .cm-chunkButtons button[name=reject], & .cm-chunkButtons button[name=reject]': { color: 'var(--tk-danger)', background: 'var(--tk-surface)' },

  // Marks beside the scrollbar for where the changes are (changeTicks.ts).
  '.tk-change-ticks': { position: 'absolute', top: '0', width: '7px', zIndex: '3', pointerEvents: 'none' },
  '.tk-change-ticks i': { position: 'absolute', left: '0', right: '0', borderRadius: '2px', background: 'var(--tk-ok)', opacity: '0.85', pointerEvents: 'auto', cursor: 'pointer' },
  '.tk-change-ticks i.removed': { background: 'var(--tk-danger)' },
  '.tk-change-ticks i:hover': { opacity: '1' },
  // With the minimap on, it marks the changes itself (minimap.ts): the scrollbar ticks step aside.
  '&.tk-has-minimap .tk-change-ticks': { display: 'none !important' },
  // The minimap (@replit/codemirror-minimap): Tinkr's colors for its edge and the box showing what is on screen.
  '.cm-minimap-gutter': { backgroundColor: 'var(--tk-bg) !important', borderLeft: '1px solid var(--tk-border) !important' },
  '.cm-minimap-overlay-container .cm-minimap-overlay': { background: 'var(--tk-text) !important', opacity: '0.12 !important' },
  '.cm-minimap-overlay-container .cm-minimap-overlay:hover, .cm-minimap-overlay-container.cm-minimap-overlay-active .cm-minimap-overlay': { opacity: '0.22 !important' },

  // The "Ask Claude / Request changes" popup next to a selection.
  // (CodeMirror wraps it in `.cm-tooltip`, which draws the border and background.)
  '.cm-tooltip:has(> .cm-ask-claude)': { borderRadius: 'var(--tk-radius-sm)', boxShadow: 'var(--tk-shadow)' },
  '.cm-ask-claude': { display: 'flex', gap: '2px', padding: '2px' },
  '.cm-ask-claude button': {
    font: 'calc(12px * var(--tk-text-scale)) var(--tk-font)',
    padding: '2px 8px',
    border: '0',
    borderRadius: 'var(--tk-radius-sm)',
    background: 'transparent',
    color: 'var(--tk-text)',
    cursor: 'pointer',
  },
  '.cm-ask-claude button:hover': { background: 'var(--tk-surface-2)', color: 'var(--tk-accent)' },
})

export const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword, t.definitionKeyword], color: 'var(--tk-syntax-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue], color: 'var(--tk-syntax-string)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--tk-syntax-number)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--tk-syntax-comment)', fontStyle: 'italic' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--tk-syntax-function)' },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: 'var(--tk-syntax-type)' },
  { tag: [t.propertyName, t.attributeName], color: 'var(--tk-syntax-property)' },
  { tag: t.heading, color: 'var(--tk-syntax-heading)', fontWeight: 'bold' },
  // Added in 3.3.0: what used to be plain text. More specific tags win over the ones above.
  { tag: t.self, color: 'var(--tk-syntax-keyword)' },
  { tag: [t.operator, t.compareOperator, t.arithmeticOperator, t.logicOperator, t.bitwiseOperator, t.updateOperator, t.definitionOperator, t.controlOperator], color: 'var(--tk-syntax-operator)' },
  { tag: [t.punctuation, t.separator, t.derefOperator], color: 'var(--tk-syntax-punctuation)' },
  { tag: t.bracket, color: 'var(--tk-bracket-now, var(--tk-syntax-bracket))' },
  { tag: [t.variableName, t.name], color: 'var(--tk-syntax-variable)' },
  { tag: [t.constant(t.variableName), t.constant(t.propertyName), t.standard(t.variableName)], color: 'var(--tk-syntax-constant)' },
  { tag: t.escape, color: 'var(--tk-syntax-escape)' },
  { tag: [t.meta, t.annotation, t.processingInstruction, t.documentMeta, t.labelName], color: 'var(--tk-syntax-meta)' },
  { tag: [t.monospace], color: 'var(--tk-syntax-string)' },
  { tag: t.quote, color: 'var(--tk-syntax-comment)', fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: 'bold' },
  { tag: t.link, color: 'var(--tk-accent)', textDecoration: 'underline' },
  { tag: t.invalid, color: 'var(--tk-danger)' },
])

export const tinkrTheme = [chrome, syntaxHighlighting(highlight), builtinGlobals]

/** Names the editor's text area as a part (`editor.text`), so plugins and themes can restyle it. */
export const textPart = ViewPlugin.define((view) => {
  view.dom.dataset.tkPart = 'editor.text'
  return {}
})
