// What the pointer is on, as something a debugger can evaluate: a name, with the names it is reached through (`self.items`, `this.a.b`). Plain
// functions on a line of text, so they are tested without an editor.

const START = /[\p{L}_$]/u
const PART = /[\p{L}\p{N}_$]/u

export interface Hovered {
  /** The word itself, `items` in `self.items`. */
  word: string
  /** The whole dotted name up to the end of that word. */
  expression: string
  /** Columns in the line (0-based): where the word starts and ends, and where the whole expression starts. */
  wordFrom: number
  wordTo: number
  from: number
}

/** The name at `column` (0-based) in `line`, or null when the pointer is not on one (a number, a space, an operator). */
export function hoveredName(line: string, column: number): Hovered | null {
  if (column < 0 || column > line.length) return null
  // On the first character after a word still counts as on it (the pointer at the end of `items`).
  let at = column
  if (!(at < line.length && PART.test(line[at]!)) && at > 0 && PART.test(line[at - 1]!)) at--
  if (at >= line.length || !PART.test(line[at]!)) return null
  let wordFrom = at
  while (wordFrom > 0 && PART.test(line[wordFrom - 1]!)) wordFrom--
  let wordTo = at + 1
  while (wordTo < line.length && PART.test(line[wordTo]!)) wordTo++
  const word = line.slice(wordFrom, wordTo)
  // A number (`3`, `0x1f`) is not a name; a name must start like one.
  if (!START.test(word[0]!)) return null

  // Walk back over `name.` links: `a.b.c` hovered on `c` is the expression `a.b.c`.
  let from = wordFrom
  while (from >= 2 && line[from - 1] === '.') {
    let start = from - 1
    while (start > 0 && PART.test(line[start - 1]!)) start--
    if (start === from - 1 || !START.test(line[start]!)) break
    from = start
  }
  return { word, expression: line.slice(from, wordTo), wordFrom, wordTo, from }
}
