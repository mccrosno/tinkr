// What you can ask a language server to do from the editor: rename a name everywhere (F2), list where it is used (Shift+F12), and
// show the parameters of the call being typed (Ctrl+Shift+Space, or on typing "(" and ","). Each shows a small panel or tooltip.

import { StateEffect, StateField, type Extension } from '@codemirror/state'
import { EditorView, keymap, type Panel, showPanel, showTooltip, type Tooltip } from '@codemirror/view'
import { useEditor } from '../../stores/editor'
import { samePath } from '../../workspace/fs'
import { applyTextEdits, signatureParts, toPosition, toRange, workspaceEditFiles } from './convert'
import { goToLocation, wordAt } from './navigate'
import { lspManager } from './service'
import type { Location, SignatureHelp, WorkspaceEdit } from './types'
import { pathToUri, uriToPath } from './uri'

// --- one panel at a time, above or below the text --------------------------------------------

const setPanel = StateEffect.define<{ build: (view: EditorView) => Panel } | null>()

const panelField = StateField.define<{ build: (view: EditorView) => Panel } | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setPanel)) return e.value
    return value
  },
  provide: (f) => showPanel.from(f, (v) => v?.build ?? null),
})

const closePanel = (view: EditorView) => {
  view.dispatch({ effects: setPanel.of(null) })
  view.focus()
}

// --- rename -----------------------------------------------------------------------------------

/** Puts the files' new text in their tabs (unsaved, so nothing is written until you save): the file in front is changed in place. */
async function applyWorkspaceEdit(edit: WorkspaceEdit | null) {
  const files = workspaceEditFiles(edit)
  if (!files.size) return 0
  const editor = useEditor()
  const front = editor.activePath
  for (const [path, edits] of files) {
    const tab = editor.tabs.find((t) => samePath(t.path, path)) ?? (await editor.open(path))
    if (!tab || tab.unsupported) continue
    tab.text = applyTextEdits(tab.text, edits)
    tab.revision++
  }
  if (front) await editor.open(front)
  return files.size
}

export async function renameSymbol(view: EditorView, path: string): Promise<boolean> {
  const lsp = lspManager()
  const caps = lsp?.capabilitiesOf(path)
  if (!lsp || !caps?.renameProvider) return false
  const doc = view.state.doc
  lsp.change(path, doc.toString())
  const head = view.state.selection.main.head
  const position = toPosition(doc, head)
  const word = wordAt(view.state, head)
  if (!word) return false
  let from = word.from
  let to = word.to
  // A server may refuse (`prepareRename` null: not a name) or say exactly which text is the name.
  if (typeof caps.renameProvider === 'object' && caps.renameProvider.prepareProvider) {
    const prep = await lsp.request<{ range?: { start: { line: number; character: number }; end: { line: number; character: number } }; start?: unknown } | null>(path, 'textDocument/prepareRename', { textDocument: { uri: pathToUri(path) }, position }).catch(() => null)
    if (!prep) return false
    if (prep.range) ({ from, to } = toRange(doc, prep.range))
  }
  const current = doc.sliceString(from, to)
  view.dispatch({
    effects: setPanel.of({
      build: (v) => {
        const dom = document.createElement('div')
        dom.className = 'tk-lsp-panel'
        dom.dataset.tkPart = 'editor.rename'
        const label = document.createElement('label')
        label.textContent = `Rename "${current}" to`
        const input = document.createElement('input')
        input.type = 'text'
        input.value = current
        input.spellcheck = false
        const hint = document.createElement('span')
        hint.className = 'tk-lsp-hint'
        hint.textContent = 'Enter to rename, Esc to cancel'
        let busy = false
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            closePanel(v)
          } else if (e.key === 'Enter') {
            e.preventDefault()
            const name = input.value.trim()
            if (busy || !name || name === current) return closePanel(v)
            busy = true
            hint.textContent = 'Renaming…'
            void lsp
              .request<WorkspaceEdit>(path, 'textDocument/rename', { textDocument: { uri: pathToUri(path) }, position: toPosition(v.state.doc, from), newName: name })
              .then(async (edit) => {
                const n = await applyWorkspaceEdit(edit)
                closePanel(v)
                if (!n) useEditor().lastError = 'The language server could not rename that.'
              })
              .catch((err) => {
                busy = false
                hint.textContent = err instanceof Error ? err.message : 'Rename failed'
              })
          }
        })
        dom.append(label, input, hint)
        return { dom, top: true, mount: () => (input.focus(), input.select()) }
      },
    }),
  })
  return true
}

// --- references -------------------------------------------------------------------------------

export async function findReferences(view: EditorView, path: string): Promise<boolean> {
  const lsp = lspManager()
  if (!lsp?.capabilitiesOf(path)?.referencesProvider) return false
  lsp.change(path, view.state.doc.toString())
  const answer = await lsp.request<Location[]>(path, 'textDocument/references', { textDocument: { uri: pathToUri(path) }, position: toPosition(view.state.doc, view.state.selection.main.head), context: { includeDeclaration: true } }).catch(() => null)
  const places = (answer ?? []).flatMap((l) => {
    const p = uriToPath(l.uri)
    return p ? [{ path: p, line: l.range.start.line, character: l.range.start.character }] : []
  })
  view.dispatch({
    effects: setPanel.of({
      build: (v) => {
        const dom = document.createElement('div')
        dom.className = 'tk-lsp-panel tk-lsp-references'
        dom.dataset.tkPart = 'editor.references'
        const head = document.createElement('div')
        head.className = 'tk-lsp-hint'
        head.textContent = places.length ? `${places.length} reference${places.length === 1 ? '' : 's'}` : 'No references found'
        const close = document.createElement('button')
        close.type = 'button'
        close.textContent = '×'
        close.title = 'Close'
        close.addEventListener('click', () => closePanel(v))
        head.append(close)
        const list = document.createElement('ul')
        for (const place of places.slice(0, 200)) {
          const li = document.createElement('li')
          li.tabIndex = 0
          li.textContent = `${place.path.split(/[\\/]/).pop()}:${place.line + 1}`
          li.title = place.path
          const go = () => void goToLocation(v, path, place)
          li.addEventListener('click', go)
          li.addEventListener('keydown', (e) => e.key === 'Enter' && go())
          list.append(li)
        }
        dom.append(head, list)
        return { dom, top: false }
      },
    }),
  })
  return true
}

// --- signature help ---------------------------------------------------------------------------

const setSignature = StateEffect.define<{ pos: number; help: SignatureHelp } | null>()

function signatureTooltip(pos: number, help: SignatureHelp): Tooltip | null {
  const parts = signatureParts(help)
  if (!parts) return null
  return {
    pos,
    above: true,
    strictSide: false,
    create: () => {
      const dom = document.createElement('div')
      dom.className = 'tk-lsp-hover tk-lsp-signature'
      dom.dataset.tkPart = 'editor.signature'
      const code = document.createElement('div')
      code.className = 'tk-lsp-code'
      const strong = document.createElement('strong')
      strong.textContent = parts.active
      code.append(parts.before, strong, parts.after)
      dom.append(code)
      if (parts.note) {
        const note = document.createElement('p')
        note.textContent = parts.note.length > 200 ? `${parts.note.slice(0, 199)}…` : parts.note
        dom.append(note)
      }
      return { dom }
    },
  }
}

const signatureField = StateField.define<{ pos: number; help: SignatureHelp } | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSignature)) return e.value
    if (!value) return null
    // The tooltip goes once the cursor leaves the call's parentheses area (a newline, or far before where it began).
    if (tr.selection && tr.state.selection.main.head < value.pos - 1) return null
    return tr.docChanged ? { ...value, pos: tr.changes.mapPos(value.pos) } : value
  },
  provide: (f) => showTooltip.from(f, (v) => (v ? signatureTooltip(v.pos, v.help) : null)),
})

export async function signatureHelp(view: EditorView, path: string): Promise<boolean> {
  const lsp = lspManager()
  if (!lsp?.capabilitiesOf(path)?.signatureHelpProvider) return false
  const pos = view.state.selection.main.head
  lsp.change(path, view.state.doc.toString())
  const help = await lsp.request<SignatureHelp | null>(path, 'textDocument/signatureHelp', { textDocument: { uri: pathToUri(path) }, position: toPosition(view.state.doc, pos) }).catch(() => null)
  view.dispatch({ effects: setSignature.of(help?.signatures?.length ? { pos, help } : null) })
  return !!help?.signatures?.length
}

// --- all of it, for one document --------------------------------------------------------------

export function actions(at: { path: string }): Extension {
  return [
    panelField,
    signatureField,
    keymap.of([
      { key: 'F2', run: (view) => (void renameSymbol(view, at.path), true) },
      { key: 'Shift-F12', run: (view) => (void findReferences(view, at.path), true) },
      { key: 'Mod-Shift-Space', run: (view) => (void signatureHelp(view, at.path), true) },
      {
        key: 'Escape',
        run: (view) => {
          if (view.state.field(signatureField, false)) {
            view.dispatch({ effects: setSignature.of(null) })
            return true
          }
          return false
        },
      },
    ]),
    // Typing "(" or "," (or what the server says) shows the parameters of the call.
    EditorView.updateListener.of((u) => {
      if (!u.docChanged || !u.transactions.some((t) => t.isUserEvent('input.type'))) return
      const caps = lspManager()?.capabilitiesOf(at.path)?.signatureHelpProvider
      if (!caps) return
      const triggers = [...(caps.triggerCharacters ?? ['(', ',']), ...(caps.retriggerCharacters ?? [])]
      const head = u.state.selection.main.head
      const typed = u.state.sliceDoc(Math.max(0, head - 1), head)
      if (triggers.includes(typed)) void signatureHelp(u.view, at.path)
    }),
  ]
}
