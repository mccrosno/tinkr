// Markdown in the message box: where its marks are (so the box can hide them and style
// what they wrap), and how a new line continues a list. The text itself is never changed:
// what you type is what Claude gets. Pure, tested in test/composerMarkdown.test.ts.

export type SpanKind = 'bold' | 'italic' | 'strike' | 'code' | 'heading' | 'quote' | 'list' | 'fence' | 'codeblock'

/**
 * A piece of Markdown: `from` to `to` in the text, with `open` characters of mark at the
 * start and `close` at the end. What the marks wrap is `from + open` to `to - close`.
 * For `list` and `quote` the marks are the bullet, number or `>`, which stay visible.
 */
export interface Span {
  kind: SpanKind
  from: number
  to: number
  open: number
  close: number
  /** Heading level, 1 to 6. */
  level?: number
  /** The range whose touch by the caret shows this span's marks, when it isn't the span (the bold round `***both***`). */
  reveal?: { from: number; to: number }
}

/** Placeholder for text inside code, so no other mark is looked for there. Not a character anyone types. */
const MASK = '\u0001'

/** A mark's width in the spans of one line, with the line's offset in the text added. */
function inlineSpans(line: string, base: number): Span[] {
  const spans: Span[] = []
  let work = line
  const add = (kind: SpanKind, start: number, end: number, open: number, close: number) =>
    spans.push({ kind, from: base + start, to: base + end, open, close })

  // Code first, since nothing inside it counts; its contents are masked for the rest.
  for (const m of line.matchAll(/(`+)([^`\n]+?)\1/g)) {
    const start = m.index!
    const end = start + m[0].length
    add('code', start, end, m[1]!.length, m[1]!.length)
    work = work.slice(0, start + m[1]!.length) + MASK.repeat(m[2]!.length) + work.slice(end - m[1]!.length)
  }
  // `***both***` is bold round italic. Found first and masked, so the two-star and one-star
  // searches below don't take it apart.
  for (const m of work.matchAll(/\*\*\*(?=[^\s*])[^*\n]*?[^\s*]\*\*\*/g)) {
    const start = m.index!
    const end = start + m[0].length
    add('bold', start, end, 2, 2)
    add('italic', start + 2, end - 2, 1, 1)
    spans[spans.length - 1]!.reveal = { from: start, to: end }
    work = work.slice(0, start) + MASK.repeat(m[0].length) + work.slice(end)
  }
  for (const m of work.matchAll(/\*\*(?=\S)[^\n]*?\S\*\*/g)) add('bold', m.index!, m.index! + m[0].length, 2, 2)
  // `~~strike~~`, and `~strike~` as GitHub allows.
  for (const m of work.matchAll(/~~(?=\S)[^\n]*?\S~~/g)) add('strike', m.index!, m.index! + m[0].length, 2, 2)
  for (const m of work.matchAll(/(?<![~\w])~(?=[^\s~])[^~\n]*?[^\s~]~(?![~\w])/g)) add('strike', m.index!, m.index! + m[0].length, 1, 1)
  // One star or underscore round a word or phrase; "2 * 3 * 4" and snake_case are left alone.
  for (const m of work.matchAll(/(?<![*\w])\*(?=[^\s*])[^*\n]*?[^\s*]\*(?!\*)/g)) add('italic', m.index!, m.index! + m[0].length, 1, 1)
  for (const m of work.matchAll(/(?<![_\w])_(?=[^\s_])[^_\n]*?[^\s_]_(?![_\w])/g)) add('italic', m.index!, m.index! + m[0].length, 1, 1)
  return spans
}

/** Every piece of Markdown in `text`, in order of where it starts. */
export function markdownSpans(text: string): Span[] {
  const spans: Span[] = []
  let fenced = false
  let offset = 0
  for (const line of text.split('\n')) {
    const end = offset + line.length
    if (/^\s*```/.test(line)) {
      fenced = !fenced
      spans.push({ kind: 'fence', from: offset, to: end, open: line.length, close: 0 })
    } else if (fenced) {
      spans.push({ kind: 'codeblock', from: offset, to: end, open: 0, close: 0 })
    } else {
      const head = /^(#{1,6})\s+(?=\S)/.exec(line)
      const quote = /^>\s?/.exec(line)
      const item = /^(\s*)((?:[-*+]|\d{1,9}[.)])(?:\s+\[[ xX]\])?)\s+/.exec(line)
      let from = 0
      if (head) {
        spans.push({ kind: 'heading', from: offset, to: end, open: head[0].length, close: 0, level: head[1]!.length })
        from = head[0].length
      } else if (quote) {
        spans.push({ kind: 'quote', from: offset, to: end, open: quote[0].length, close: 0 })
        from = quote[0].length
      } else if (item) {
        const start = item[1]!.length
        // Just the bullet or number: the item's own text is what follows.
        spans.push({ kind: 'list', from: offset + start, to: offset + start + item[2]!.length, open: item[2]!.length, close: 0 })
        from = start + item[0].length - start
      }
      spans.push(...inlineSpans(line.slice(from), offset + from))
    }
    offset = end + 1
  }
  return spans.sort((a, b) => a.from - b.from || b.to - a.to)
}

/** What the new line key does in a list: carry the list on, or end it if the item was empty. */
export interface ListEdit {
  text: string
  caret: number
}

/**
 * The text after a new line is typed at `caret` (with nothing selected), if the line is a
 * list item: `1.` gives `2.`, `-` gives `-`, `- [x]` gives `- [ ]`. On an item with nothing
 * after its marker the marker is removed instead, which ends the list. Null if the line
 * isn't an item, or the caret is inside its marker: the key then does what it always does.
 */
export function continueList(text: string, caret: number): ListEdit | null {
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1
  const lineEnd = (() => {
    const i = text.indexOf('\n', caret)
    return i < 0 ? text.length : i
  })()
  const line = text.slice(lineStart, lineEnd)
  const m = /^(\s*)(?:([-*+])|(\d{1,9})([.)]))(\s+\[[ xX]\])?(\s+)/.exec(line)
  if (!m) return null
  const markerEnd = lineStart + m[0].length
  if (caret < markerEnd) return null
  const [, indent = '', bullet, num, delim, box, gap = ' '] = m
  const rest = line.slice(m[0].length)
  // An empty item: take the marker away, leaving an empty line, and the list is over.
  if (!rest.trim() && caret === lineEnd) {
    const next = text.slice(0, lineStart) + indent + text.slice(lineEnd)
    return { text: next, caret: lineStart + indent.length }
  }
  const marker = bullet ?? `${Number(num) + 1}${delim}`
  const next = `${indent}${marker}${box ? ' [ ]' : ''}${gap}`
  const inserted = `\n${next}`
  return { text: text.slice(0, caret) + inserted + text.slice(caret), caret: caret + inserted.length }
}
