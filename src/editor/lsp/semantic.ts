// Semantic highlighting: the colors a language server knows are right ("this `document` is a global from the standard library, this name is a
// class"), laid over what the grammar colored. The decoding and the choice of class are plain functions (tested without a page); the
// field and the driver at the end are CodeMirror's.

import { StateEffect, StateField, type Extension, type Text } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { prefs } from '../../app/preferences'
import { lspManager } from './service'
import { pathToUri } from './uri'

export interface Legend {
  tokenTypes: string[]
  tokenModifiers: string[]
}

export interface SemanticToken {
  from: number
  to: number
  type: string
  modifiers: string[]
}

/** Past this many characters a file is left to the grammar: the servers' answers get slow and large. */
export const SEMANTIC_MAX_CHARS = 500_000

/**
 * The server's compact list (five numbers a token: line and column steps from the last one, length, type, modifier bits) as ranges of `doc`.
 * Anything that doesn't fit the document (the text moved on while the server was working) is dropped, not guessed at.
 */
export function decodeTokens(data: number[], legend: Legend, doc: Text): SemanticToken[] {
  const out: SemanticToken[] = []
  let line = 0
  let char = 0
  for (let i = 0; i + 4 < data.length; i += 5) {
    line += data[i]
    char = data[i] === 0 ? char + data[i + 1] : data[i + 1]
    const length = data[i + 2]
    const type = legend.tokenTypes[data[i + 3]]
    if (!type || line >= doc.lines || length <= 0) continue
    const at = doc.line(line + 1)
    if (char + length > at.length) continue
    const modifiers: string[] = []
    for (let bit = 0; bit < legend.tokenModifiers.length; bit++) if (data[i + 4] & (1 << bit)) modifiers.push(legend.tokenModifiers[bit])
    out.push({ from: at.from + char, to: at.from + char + length, type, modifiers })
  }
  return out
}

/**
 * The CSS class a token gets, or null to leave the grammar's color alone. Only what the grammar can't know is changed: the standard
 * library's names and constants, functions, classes and types, and properties. Plain variables and parameters keep the text color.
 */
export function semanticClass(type: string, modifiers: string[]): string | null {
  const has = (m: string) => modifiers.includes(m)
  switch (type) {
    case 'function':
    case 'method':
      return has('defaultLibrary') ? 'cm-sem-function cm-sem-library' : 'cm-sem-function'
    case 'class':
    case 'interface':
    case 'enum':
    case 'struct':
    case 'type':
    case 'typeParameter':
    case 'namespace':
      return 'cm-sem-type'
    case 'property':
      return 'cm-sem-property'
    case 'enumMember':
      return 'cm-sem-constant'
    case 'variable':
      return has('defaultLibrary') || (has('readonly') && has('declaration') === false && has('local') === false) ? 'cm-sem-constant' : null
    default:
      return null
  }
}

/** How a token list becomes marks (sorted, since the server's list is already in order). */
export function tokenDecorations(tokens: SemanticToken[]): DecorationSet {
  const ranges = []
  for (const t of tokens) {
    const cls = semanticClass(t.type, t.modifiers)
    if (cls) ranges.push(Decoration.mark({ class: cls }).range(t.from, t.to))
  }
  return Decoration.set(ranges, true)
}

const setTokens = StateEffect.define<DecorationSet>()

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setTokens)) return e.value
    return tr.docChanged ? value.map(tr.changes) : value
  },
  provide: (f) => EditorView.decorations.from(f),
})

const DEBOUNCE_MS = 250

/** Asks for the file's tokens when it opens, after typing stops, and when the server asks again; keeps them only if the text is still the same. */
function driver(at: { path: string }) {
  return ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | null = null
      stop: () => void
      constructor(readonly view: EditorView) {
        this.schedule(50)
        this.stop = lspManager()?.onSemanticRefresh(() => this.schedule(50)) ?? (() => {})
      }
      update(u: ViewUpdate) {
        if (u.docChanged) this.schedule(DEBOUNCE_MS)
      }
      schedule(ms: number) {
        if (this.timer) clearTimeout(this.timer)
        this.timer = setTimeout(() => void this.fetch(), ms)
      }
      async fetch() {
        this.timer = null
        const lsp = lspManager()
        const legend = lsp?.capabilitiesOf(at.path)?.semanticTokensProvider
        if (!prefs.semanticHighlighting.get()) {
          if (this.view.state.field(field, false)?.size) this.view.dispatch({ effects: setTokens.of(Decoration.none) })
          return
        }
        // The servers may not be running yet (the window just opened, or the server is starting): look again soon, a few times.
        if (!lsp || !legend) {
          if (this.tries++ < 40) this.schedule(1500)
          return
        }
        if (!legend.full) return
        this.tries = 0
        const doc = this.view.state.doc
        if (doc.length > SEMANTIC_MAX_CHARS) return
        const answer = await lsp.request<{ data: number[] }>(at.path, 'textDocument/semanticTokens/full', { textDocument: { uri: pathToUri(at.path) } }).catch(() => null)
        // Typing went on while the server worked: a newer request is already scheduled.
        if (!answer?.data || this.view.state.doc !== doc) return
        this.view.dispatch({ effects: setTokens.of(tokenDecorations(decodeTokens(answer.data, legend.legend, doc))) })
      }
      tries = 0
      destroy() {
        if (this.timer) clearTimeout(this.timer)
        this.stop()
      }
    },
  )
}

export function semanticHighlighting(at: { path: string }): Extension {
  return [field, driver(at)]
}
