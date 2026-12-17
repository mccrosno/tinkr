// The CodeMirror parts of the message box: Markdown styled as you type, with its marks
// hidden except where the caret is (so `**bold**` reads as bold, and shows its stars when
// you move into it to change it). The text underneath is plain and unchanged.

import { RangeSetBuilder, type Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { markdownSpans, type Span } from './composerMarkdown'
import { styledRanges } from './styledRanges'

const hidden = Decoration.replace({})
const dim = Decoration.mark({ class: 'cm-md-mark' })

const STYLE: Record<string, string> = {
  bold: 'cm-md-bold',
  italic: 'cm-md-italic',
  strike: 'cm-md-strike',
  code: 'cm-md-code',
  quote: 'cm-md-quote',
  codeblock: 'cm-md-codeblock',
}

/** Is any part of the selection in or touching `from`..`to`? Then that piece shows its marks. */
const touched = (view: EditorView, from: number, to: number) => view.hasFocus && view.state.selection.ranges.some((r) => r.from <= to && r.to >= from)

type Piece = { from: number; to: number; deco: Decoration }

function piecesOf(view: EditorView, span: Span): Piece[] {
  const out: Piece[] = []
  const { kind, from, to, open, close } = span
  const inner = { from: from + open, to: to - close }
  if (kind === 'list') {
    out.push({ from, to, deco: Decoration.mark({ class: 'cm-md-list' }) })
    return out
  }
  if (kind === 'fence') {
    if (to > from) out.push({ from, to, deco: dim })
    return out
  }
  if (kind === 'codeblock') {
    if (to > from) out.push({ from, to, deco: Decoration.mark({ class: STYLE.codeblock! }) })
    return out
  }
  if (kind === 'heading') {
    // The #s hide unless the caret is on the line; the title is bold at its level.
    out.push({ from, to: inner.from, deco: touched(view, from, to) ? dim : hidden })
    if (inner.to > inner.from) out.push({ from: inner.from, to: inner.to, deco: Decoration.mark({ class: `cm-md-heading cm-md-h${span.level}` }) })
    return out
  }
  if (kind === 'quote') {
    // The > stays, quietly: it's what says it's a quote.
    out.push({ from, to: inner.from, deco: dim })
    if (inner.to > inner.from) out.push({ from: inner.from, to: inner.to, deco: Decoration.mark({ class: STYLE.quote! }) })
    return out
  }
  const shown = touched(view, span.reveal?.from ?? from, span.reveal?.to ?? to)
  if (open) out.push({ from, to: inner.from, deco: shown ? dim : hidden })
  if (inner.to > inner.from) out.push({ from: inner.from, to: inner.to, deco: Decoration.mark({ class: STYLE[kind]! }) })
  if (close) out.push({ from: inner.to, to, deco: shown ? dim : hidden })
  return out
}

function build(view: EditorView): DecorationSet {
  const pieces = markdownSpans(view.state.doc.toString()).flatMap((s) => piecesOf(view, s))
  // Marks can sit on top of each other (bold round italic): the builder wants them in order.
  pieces.sort((a, b) => a.from - b.from || a.deco.startSide - b.deco.startSide || a.to - b.to)
  const builder = new RangeSetBuilder<Decoration>()
  for (const p of pieces) if (p.to > p.from) builder.add(p.from, p.to, p.deco)
  return builder.finish()
}

const markdownPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = build(view)
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.focusChanged) this.decorations = build(u.view)
    }
  },
  {
    decorations: (p) => p.decorations,
    // The caret steps over a hidden mark as if it weren't there.
    provide: (plugin) =>
      EditorView.atomicRanges.of((view) => {
        const own = view.plugin(plugin)
        if (!own) return Decoration.none
        const builder = new RangeSetBuilder<Decoration>()
        const cursor = own.decorations.iter()
        for (; cursor.value; cursor.next()) if (cursor.value === hidden) builder.add(cursor.from, cursor.to, hidden)
        return builder.finish()
      }),
  },
)

/**
 * Hidden marks need the caret to be able to show them. An editor that doesn't have focus
 * (a draft you left) shows the marks hidden everywhere, which is also how it was sent.
 */
export const composerMarkdown: Extension = [
  markdownPlugin,
  styledRanges,
  EditorView.theme({
    '&': { backgroundColor: 'transparent', color: 'inherit', fontSize: 'inherit', maxHeight: '40vh' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'inherit', lineHeight: 'inherit', overflow: 'auto' },
    '.cm-content': { padding: '2px 2px 0', minHeight: '2.9em', caretColor: 'var(--tk-text)' },
    '.cm-line': { padding: '0' },
    '.cm-placeholder': { color: 'var(--tk-text-muted)' },
    // No caret in an empty box: beside a placeholder that wraps, it is drawn as tall as all its lines.
    '.cm-content:has(.cm-placeholder)': { caretColor: 'transparent' },
    '.cm-cursor': { borderLeftColor: 'var(--tk-text)' },
    '.cm-md-mark': { color: 'var(--tk-text-muted)' },
    // Styled ranges (chat/styledRanges.ts): text that may still change, such as dictation's newest words.
    '.cm-range-interim': { color: 'var(--tk-text-muted)', opacity: '0.75' },
    '.cm-md-bold': { fontWeight: '700' },
    '.cm-md-italic': { fontStyle: 'italic' },
    '.cm-md-strike': { textDecoration: 'line-through' },
    '.cm-md-code, .cm-md-codeblock': { fontFamily: 'var(--tk-font-mono)', fontSize: '0.92em', color: 'var(--tk-accent)' },
    '.cm-md-quote': { color: 'var(--tk-text-muted)' },
    '.cm-md-list': { color: 'var(--tk-accent)' },
    '.cm-md-heading': { fontWeight: '700' },
    '.cm-md-h1': { fontSize: '1.25em' },
    '.cm-md-h2': { fontSize: '1.15em' },
    '.cm-md-h3': { fontSize: '1.07em' },
    '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'var(--tk-selection, rgba(120,160,255,0.35))' },
  }),
]
