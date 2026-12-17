// Colors the names a JavaScript or TypeScript program gets from its surroundings, such as `document`, `window` or `console`.
//
// CodeMirror's JavaScript grammar only knows syntax, so it calls `document` a plain variable. VS Code colors it differently because a
// language server tells it where the name comes from. Until Tinkr's language servers are running (and for files outside any project)
// this list does the job: every reference to one of these names, that is not a property (`a.document`) or a declaration, gets the
// class `cm-builtin-global`, which theme.ts colors with the "constant" syntax token.

import { language, syntaxTree } from '@codemirror/language'
import type { EditorState, Range } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'

/** Names that exist before the program defines anything: the browser, Node and the language's own objects. */
export const BUILTIN_GLOBALS: ReadonlySet<string> = new Set([
  // The page
  'document', 'window', 'self', 'navigator', 'location', 'history', 'screen', 'localStorage', 'sessionStorage', 'indexedDB', 'performance',
  'console', 'alert', 'confirm', 'prompt', 'fetch', 'crypto', 'caches', 'customElements',
  'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask', 'structuredClone',
  'atob', 'btoa', 'getComputedStyle', 'matchMedia',
  'XMLHttpRequest', 'FormData', 'URL', 'URLSearchParams', 'Headers', 'Request', 'Response', 'AbortController', 'WebSocket', 'Worker', 'Blob', 'File', 'FileReader',
  'Event', 'CustomEvent', 'MutationObserver', 'IntersectionObserver', 'ResizeObserver',
  'HTMLElement', 'Element', 'Node', 'NodeList', 'DOMParser',
  // Node and bundlers
  'process', 'require', 'module', 'exports', 'global', 'globalThis', '__dirname', '__filename', 'Buffer',
  // The language
  'Object', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'Function', 'Date', 'RegExp', 'Error', 'TypeError', 'RangeError', 'SyntaxError',
  'Promise', 'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'Proxy', 'Reflect', 'JSON', 'Math', 'Intl', 'ArrayBuffer', 'Uint8Array', 'Int32Array', 'Float64Array', 'DataView',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI',
])

const MARK = Decoration.mark({ class: 'cm-builtin-global' })

/** True for the grammars of JavaScript and TypeScript (and their JSX forms), not for other languages that also have `VariableName`s, such as Python. */
function isScript(state: EditorState): boolean {
  return /^(javascript|typescript)$/i.test(state.facet(language)?.name ?? '')
}

/** The ranges of builtin global names in `from`..`to`. Pure (no view), so it can be tested. */
export function builtinGlobalRanges(state: EditorState, from = 0, to = state.doc.length): { from: number; to: number }[] {
  if (!isScript(state)) return []
  const out: { from: number; to: number }[] = []
  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      if (node.name !== 'VariableName') return
      // `VariableName` is a reference to a name. A declaration is `VariableDefinition` and a member is `PropertyName`.
      if (BUILTIN_GLOBALS.has(state.sliceDoc(node.from, node.to))) out.push({ from: node.from, to: node.to })
    },
  })
  return out
}

function decorations(view: EditorView): DecorationSet {
  const marks: Range<Decoration>[] = []
  for (const r of view.visibleRanges) for (const g of builtinGlobalRanges(view.state, r.from, r.to)) marks.push(MARK.range(g.from, g.to))
  return Decoration.set(marks, true)
}

const plugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) { this.decorations = decorations(view) }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = decorations(u.view)
    }
  },
  { decorations: (v) => v.decorations },
)

/** The extension: colors builtin globals in JavaScript and TypeScript. */
export const builtinGlobals = [plugin]
