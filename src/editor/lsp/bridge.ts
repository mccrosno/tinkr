// What a language server gives the editor, as CodeMirror extensions for one document: suggestions, hover, go to definition, format and
// errors. Everything asks the manager by the document's path, so the same extensions work for any tab, and when there is no server for
// the file (or it isn't ready) each one quietly does nothing.

import { type CompletionContext, type CompletionResult, type CompletionSource } from '@codemirror/autocomplete'
import { setDiagnostics, type Diagnostic as CmDiagnostic } from '@codemirror/lint'
import { EditorSelection, EditorState, type Extension } from '@codemirror/state'
import { EditorView, hoverTooltip, keymap } from '@codemirror/view'
import { completionOptions, docBlocks, inlinePieces, markDiagnostics, toPosition, toRange, type DocBlock } from './convert'
import { lspManager } from './service'
import type { CompletionItem, CompletionList, Location, LocationLink, TextEdit } from './types'
import { pathToUri, uriToPath } from './uri'
import { semanticHighlighting } from './semantic'
import { actions } from './actions'
import { goToLocation } from './navigate'

const manager = () => lspManager()

/** A request that is cancelled by the editor (the user kept typing) should end quietly. */
const quiet = <T>(p: Promise<T | null>) => p.catch(() => null)

const uriFor = pathToUri

// --- suggestions ----------------------------------------------------------------------------

/** The edit a suggestion makes: the server's own range if it gave one, else the word being typed. */
function editFor(view: EditorView | null, doc: EditorState['doc'], item: CompletionItem, from: number, to: number) {
  const te = item.textEdit
  if (te) {
    const range = 'range' in te ? te.range : te.replace
    const r = toRange(doc, range)
    return { from: r.from, to: r.to, insert: te.newText }
  }
  void view
  return { from, to, insert: item.insertText ?? item.label }
}

function completionSource(path: string): CompletionSource {
  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    const lsp = manager()
    const caps = lsp?.capabilitiesOf(path)
    if (!lsp || !caps?.completionProvider) return null
    const word = context.matchBefore(/[\w$]*/)
    const triggers = caps.completionProvider.triggerCharacters ?? []
    const before = context.state.sliceDoc(Math.max(0, context.pos - 1), context.pos)
    const typedTrigger = triggers.includes(before)
    if (!context.explicit && !typedTrigger && (!word || word.from === word.to)) return null
    const doc = context.state.doc
    // The editor's text as it is now: the tabs reach the server a moment later, after this request.
    lsp.change(path, doc.toString())
    const result = await quiet(
      lsp.request<CompletionList | CompletionItem[]>(path, 'textDocument/completion', {
        textDocument: { uri: uriFor(path) },
        position: toPosition(doc, context.pos),
        context: typedTrigger ? { triggerKind: 2, triggerCharacter: before } : { triggerKind: context.explicit ? 1 : 1 },
      }),
    )
    if (!result || context.aborted) return null
    const items = Array.isArray(result) ? result : result.items
    if (!items.length) return null
    const from = word ? word.from : context.pos
    const options = completionOptions(
      items,
      (item) => (view, _completion, applyFrom, applyTo) => {
        const edit = editFor(view, view.state.doc, item, applyFrom, applyTo)
        // Edits elsewhere (an added import) are in the document as it was before this one, so they go in the same change.
        const extra = (item.additionalTextEdits ?? []).map((e) => ({ ...toRange(view.state.doc, e.range), insert: e.newText }))
        const caret = edit.from + edit.insert.length + extra.filter((e) => e.to <= edit.from).reduce((n, e) => n + e.insert.length - (e.to - e.from), 0)
        view.dispatch({ changes: [edit, ...extra], selection: EditorSelection.cursor(caret), userEvent: 'input.complete', scrollIntoView: true })
      },
      (item) => async () => {
        let full = item
        if (caps.completionProvider?.resolveProvider && !item.documentation) {
          const resolved = await quiet(lsp.request<CompletionItem>(path, 'completionItem/resolve', item))
          if (resolved) full = resolved
        }
        const blocks = docBlocks(full.documentation)
        const detail = full.detail && full.detail.length > 48 ? [{ kind: 'code', text: full.detail } as DocBlock] : []
        const all = [...detail, ...blocks]
        return all.length ? renderBlocks(all) : null
      },
    )
    return { from, options, validFor: /^[\w$]*$/, filter: true }
  }
}

// --- hover ----------------------------------------------------------------------------------

/** Builds a hover's DOM from text only (no HTML from a server is ever parsed). */
export function renderBlocks(blocks: DocBlock[]): HTMLElement {
  const root = document.createElement('div')
  root.className = 'tk-lsp-doc'
  for (const block of blocks) {
    if (block.kind === 'code') {
      const pre = document.createElement('pre')
      pre.className = 'tk-lsp-code'
      pre.textContent = block.text
      root.append(pre)
    } else {
      for (const para of block.text.split(/\n{2,}/)) {
        const p = document.createElement('p')
        for (const piece of inlinePieces(para)) {
          if (piece.code) {
            const code = document.createElement('code')
            code.textContent = piece.text
            p.append(code)
          } else p.append(piece.text)
        }
        root.append(p)
      }
    }
  }
  return root
}

function hover(at: { path: string }): Extension {
  return hoverTooltip(
    async (view, pos) => {
      const path = at.path
      const lsp = manager()
      if (!lsp?.capabilitiesOf(path)?.hoverProvider) return null
      const doc = view.state.doc
      lsp.change(path, doc.toString())
      const answer = await quiet(lsp.request<{ contents: unknown; range?: { start: { line: number; character: number }; end: { line: number; character: number } } }>(path, 'textDocument/hover', { textDocument: { uri: uriFor(path) }, position: toPosition(doc, pos) }))
      if (!answer) return null
      const blocks = docBlocks(answer.contents as never)
      if (!blocks.length) return null
      const range = answer.range ? toRange(doc, answer.range) : null
      return {
        pos: range ? range.from : pos,
        end: range ? range.to : pos,
        above: true,
        create: () => ({ dom: tooltipBox(renderBlocks(blocks)) }),
      }
    },
    { hideOnChange: true },
  )
}

function tooltipBox(inner: HTMLElement) {
  const box = document.createElement('div')
  box.className = 'tk-lsp-hover'
  box.dataset.tkPart = 'editor.hover'
  box.append(inner)
  return box
}

// --- go to definition and format -----------------------------------------------------------


type Target = { path: string; line: number; character: number; from?: { line: number; character: number } }

function targets(answer: Location | Location[] | LocationLink[] | null): Target[] {
  if (!answer) return []
  const list = Array.isArray(answer) ? answer : [answer]
  const out: Target[] = []
  for (const item of list) {
    const uri = 'targetUri' in item ? item.targetUri : item.uri
    const range = 'targetUri' in item ? item.targetSelectionRange : item.range
    const path = uriToPath(uri)
    if (path) out.push({ path, line: range.start.line, character: range.start.character })
  }
  return out
}

export async function goToDefinition(view: EditorView, path: string, pos = view.state.selection.main.head): Promise<boolean> {
  const lsp = manager()
  if (!lsp?.capabilitiesOf(path)?.definitionProvider) return false
  lsp.change(path, view.state.doc.toString())
  const answer = await quiet(lsp.request<Location | Location[] | LocationLink[]>(path, 'textDocument/definition', { textDocument: { uri: uriFor(path) }, position: toPosition(view.state.doc, pos) }))
  const [first] = targets(answer)
  if (!first) return false
  await goToLocation(view, path, first)
  return true
}

/** Applies edits (a format) to the document, last first so the earlier offsets stay right. */
export function applyEdits(view: EditorView, edits: TextEdit[]) {
  const doc = view.state.doc
  const changes = edits.map((e) => ({ ...toRange(doc, e.range), insert: e.newText }))
  if (changes.length) view.dispatch({ changes, userEvent: 'input.format' })
}

export async function formatDocument(view: EditorView, path: string): Promise<boolean> {
  const lsp = manager()
  if (!lsp?.capabilitiesOf(path)?.documentFormattingProvider) return false
  const tabSize = view.state.facet(EditorState.tabSize)
  lsp.change(path, view.state.doc.toString())
  const edits = await quiet(lsp.request<TextEdit[]>(path, 'textDocument/formatting', { textDocument: { uri: uriFor(path) }, options: { tabSize, insertSpaces: true } }))
  if (!edits?.length) return false
  applyEdits(view, edits)
  return true
}

// --- errors ---------------------------------------------------------------------------------

/** The effect-carrying transaction for a file's diagnostics, ready to dispatch (or to apply to a stored state). */
export function diagnosticsTransaction(state: EditorState, diagnostics: Parameters<typeof markDiagnostics>[1]) {
  const marks: CmDiagnostic[] = markDiagnostics(state.doc, diagnostics).map((m) => ({
    from: m.from,
    to: m.to,
    severity: m.severity,
    message: m.message,
    source: m.source,
  }))
  return setDiagnostics(state, marks)
}

// --- the extension --------------------------------------------------------------------------

/** All of it for one document. `at` is looked up when asked, because a new file's path changes when it is saved. */
export function languageServerExtension(at: { path: string }): Extension {
  const source: CompletionSource = (context) => completionSource(at.path)(context)
  return [
    EditorState.languageData.of(() => [{ autocomplete: source }]),
    hover(at),
    semanticHighlighting(at),
    actions(at),
    keymap.of([
      { key: 'F12', run: (view) => (void goToDefinition(view, at.path), true) },
      { key: 'Shift-Alt-f', run: (view) => (void formatDocument(view, at.path), true) },
    ]),
    EditorView.domEventHandlers({
      mousedown(event, view) {
        if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return false
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
        if (pos === null) return false
        void goToDefinition(view, at.path, pos)
        return true
      },
    }),
  ]
}
