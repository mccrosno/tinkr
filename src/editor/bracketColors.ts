// Brackets colored by how deeply they are nested: ( [ { and their partners take three
// colors in turn, as in VS Code, so a long expression can be read at a glance. A closing
// bracket that matches nothing is drawn as an error. Brackets inside strings and comments
// are left alone. Colors are the tokens --tk-syntax-bracket-1, -2 and -3.

import { syntaxTree } from '@codemirror/language'
import { RangeSetBuilder, StateField, type EditorState } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'

export interface BracketMark {
  /** Where the bracket is in the text. */
  pos: number
  /** How many brackets are open around it (0 = outermost). */
  depth: number
  /** A closing bracket with no partner. */
  bad: boolean
}

const OPEN = '([{'
const CLOSE = ')]}'

/**
 * Every bracket in `text` that `skip` doesn't rule out, with its depth. A closer only closes
 * the bracket it matches: `(]` leaves the `(` open and marks the `]` bad.
 */
export function scanBrackets(text: string, skip: (pos: number) => boolean = () => false): BracketMark[] {
  const marks: BracketMark[] = []
  const open: string[] = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    const opens = OPEN.indexOf(ch)
    const closes = CLOSE.indexOf(ch)
    if (opens < 0 && closes < 0) continue
    if (skip(i)) continue
    if (opens >= 0) {
      marks.push({ pos: i, depth: open.length, bad: false })
      open.push(CLOSE[opens]!)
    } else if (open.length && open[open.length - 1] === ch) {
      open.pop()
      marks.push({ pos: i, depth: open.length, bad: false })
    } else {
      marks.push({ pos: i, depth: open.length, bad: true })
    }
  }
  return marks
}

/** Beyond this many characters the colors are left off: scanning a huge file on every key would be felt. */
export const MAX_CHARS = 300_000

/** Node names where a bracket is text, not code. Inside a template string's ${…} it is code again. */
const TEXT = /String|Comment|Regex|RegExp|Char|CodeText|InlineCode|FencedCode|Paragraph|URL|Escape/
const CODE_AGAIN = /Interpolation/

/** Is the character at `pos` inside a string or comment, going by the syntax tree? */
export function inText(state: EditorState, pos: number): boolean {
  for (let node = syntaxTree(state).resolveInner(pos, 1) as ReturnType<ReturnType<typeof syntaxTree>['resolveInner']> | null; node; node = node.parent) {
    if (CODE_AGAIN.test(node.name)) return false
    if (TEXT.test(node.name)) return true
  }
  return false
}

const marks = [1, 2, 3].map((n) => Decoration.mark({ class: `tk-bracket tk-bracket-${n}` }))
const bad = Decoration.mark({ class: 'tk-bracket tk-bracket-bad' })

function build(state: EditorState): DecorationSet {
  // A file with no language has no tree: plain text isn't code, so it gets no colors.
  if (state.doc.length > MAX_CHARS || syntaxTree(state).length === 0) return Decoration.none
  const builder = new RangeSetBuilder<Decoration>()
  for (const m of scanBrackets(state.doc.toString(), (pos) => inText(state, pos))) {
    builder.add(m.pos, m.pos + 1, m.bad ? bad : marks[m.depth % 3]!)
  }
  return builder.finish()
}

const field = StateField.define<DecorationSet>({
  create: build,
  update(value, tr) {
    // The tree fills in as the file is parsed, so a new tree redraws as well as an edit does.
    if (tr.docChanged || tr.reconfigured || syntaxTree(tr.state) !== syntaxTree(tr.startState)) return build(tr.state)
    return value
  },
  provide: (f) => EditorView.decorations.from(f),
})

export const bracketColors = field
