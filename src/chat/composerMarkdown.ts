// Markdown in the message box: how it's drawn as you type, and how a new line continues a
// list. The box stays a plain textarea (what you type is what Claude gets); a layer behind
// it draws the same text with the markup styled. That layer must take exactly the room the
// text does, so nothing here changes a character's width: marks stay in the text, dimmed,
// and bold and italic are drawn without a different font. Pure, tested in
// test/composerMarkdown.test.ts.

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * Italic drawn as a slant that keeps each word's width: a real italic face is a different
 * width, and the caret would drift away from the letters. A word at a time, so lines break
 * where the textarea breaks them.
 */
const slant = (s: string) => s.replace(/\S+/g, (w) => `<i>${w}</i>`)

/** Inline marks in one line, already escaped. Code first, since nothing inside it counts. */
function inline(line: string): string {
  const mark = (m: string) => `<span class="m">${m}</span>`
  // Code spans are lifted out so their contents are left alone, then put back.
  const kept: string[] = []
  let out = line.replace(/(`+)([^`\n]+?)\1/g, (_all, ticks: string, body: string) => {
    kept.push(`${mark(ticks)}<code>${body}</code>${mark(ticks)}`)
    return `\u0000${kept.length - 1}\u0000`
  })
  out = out
    .replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, (_a, body: string) => `${mark('**')}<b>${body}</b>${mark('**')}`)
    .replace(/~~(?=\S)([^\n]*?\S)~~/g, (_a, body: string) => `${mark('~~')}<s>${body}</s>${mark('~~')}`)
    // One star or underscore round a word or phrase; "2 * 3 * 4" and snake_case are left alone.
    .replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?!\*)/g, (_a, pre: string, body: string) => `${pre}${mark('*')}${slant(body)}${mark('*')}`)
    .replace(/(^|[^_\w])_(?=[^\s_])([^_\n]*?[^\s_])_(?![_\w])/g, (_a, pre: string, body: string) => `${pre}${mark('_')}${slant(body)}${mark('_')}`)
  // Italic inside bold (`***both***`, or `*a*` in `**a *b* c**`): the tags nest in the output.
  return out.replace(/\u0000(\d+)\u0000/g, (_a, i: string) => kept[Number(i)]!)
}

/**
 * The text as HTML for the layer behind the box: every character of it, in order, with
 * list markers, quotes, headings and inline marks wrapped. A trailing newline gets a
 * character after it so the last empty line takes up its room, as it does in a textarea.
 */
export function composerHtml(text: string): string {
  let fenced = false
  const rows = text.split('\n').map((raw) => {
    const line = escapeHtml(raw)
    if (/^\s*```/.test(raw)) {
      fenced = !fenced
      return `<span class="m">${line}</span>`
    }
    if (fenced) return `<code>${line}</code>`
    const head = /^(#{1,6})(\s+)(.*)$/.exec(line)
    if (head) return `<span class="m">${head[1]}</span>${head[2]}<b>${inline(head[3]!)}</b>`
    const quote = /^(&gt;\s?)(.*)$/.exec(line)
    if (quote) return `<span class="m">${quote[1]}</span><span class="q">${inline(quote[2]!)}</span>`
    const item = /^(\s*)((?:[-*+]|\d{1,9}[.)])(?:\s+\[[ xX]\])?\s)(.*)$/.exec(line)
    if (item) return `${item[1]}<span class="l">${item[2]}</span>${inline(item[3]!)}`
    return inline(line)
  })
  return `${rows.join('\n')}​`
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
