// Changing what a language server says into what CodeMirror shows, with no view in sight (so it can be tested without a browser).

import type { Completion } from '@codemirror/autocomplete'
import { Text } from '@codemirror/state'
import type { CompletionItem, Diagnostic, MarkupContent, Position, Range, SignatureHelp, TextEdit, WorkspaceEdit } from './types'
import { uriToPath } from './uri'

/** An LSP position (0-based line, UTF-16 column: the unit CodeMirror counts in) as an offset in `doc`, kept inside it. */
export function toOffset(doc: Text, pos: Position): number {
  if (pos.line >= doc.lines) return doc.length
  if (pos.line < 0) return 0
  const line = doc.line(pos.line + 1)
  return line.from + Math.max(0, Math.min(pos.character, line.length))
}

export function toPosition(doc: Text, offset: number): Position {
  const at = Math.max(0, Math.min(offset, doc.length))
  const line = doc.lineAt(at)
  return { line: line.number - 1, character: at - line.from }
}

export function toRange(doc: Text, range: Range): { from: number; to: number } {
  const from = toOffset(doc, range.start)
  return { from, to: Math.max(from, toOffset(doc, range.end)) }
}

// --- documentation ------------------------------------------------------------------------

export type DocBlock = { kind: 'code'; text: string } | { kind: 'text'; text: string }

type MarkedString = string | { language: string; value: string }

/** What a hover or a suggestion's documentation says, as plain text and code blocks (Markdown fences are cut out; the rest stays text). */
export function docBlocks(content: string | MarkupContent | MarkedString | MarkedString[] | null | undefined): DocBlock[] {
  if (content === null || content === undefined) return []
  if (Array.isArray(content)) return content.flatMap((c) => docBlocks(c))
  if (typeof content === 'string') return fenced(content)
  if ('language' in content) return content.value.trim() ? [{ kind: 'code', text: content.value.trim() }] : []
  return content.kind === 'markdown' ? fenced(content.value) : content.value.trim() ? [{ kind: 'text', text: content.value.trim() }] : []
}

function fenced(markdown: string): DocBlock[] {
  const blocks: DocBlock[] = []
  const pattern = /```[^\n]*\n([\s\S]*?)```/g
  let last = 0
  for (let m = pattern.exec(markdown); m; m = pattern.exec(markdown)) {
    const before = markdown.slice(last, m.index).trim()
    if (before) blocks.push({ kind: 'text', text: before })
    const code = m[1].replace(/\n$/, '')
    if (code.trim()) blocks.push({ kind: 'code', text: code })
    last = m.index + m[0].length
  }
  const rest = markdown.slice(last).trim()
  if (rest) blocks.push({ kind: 'text', text: rest })
  return blocks
}

/** A line of text split into plain pieces and `code` pieces, for the few inline marks documentation uses (backticks). */
export function inlinePieces(text: string): { code: boolean; text: string }[] {
  return text
    .split(/(`[^`\n]+`)/)
    .filter(Boolean)
    .map((p) => (p.length > 2 && p.startsWith('`') && p.endsWith('`') ? { code: true, text: p.slice(1, -1) } : { code: false, text: p }))
}

// --- suggestions ----------------------------------------------------------------------------

// LSP's `CompletionItemKind` numbers (1 = Text ... 25 = TypeParameter) as the kinds CodeMirror has icons for.
const KIND_TYPES = [
  '', 'text', 'method', 'function', 'class', 'property', 'variable', 'class', 'interface', 'namespace', 'property', 'constant', 'constant', 'enum', 'keyword',
  'text', 'constant', 'text', 'text', 'namespace', 'enum', 'constant', 'class', 'property', 'keyword', 'type',
]

/** The suggestion's kind as CodeMirror names it ("function", "property"...), or undefined. */
export const completionType = (kind: number | undefined) => (kind ? KIND_TYPES[kind] || undefined : undefined)

/** How long a note beside a suggestion may be: servers put whole signatures there. */
const DETAIL_MAX = 48

/** The options of a suggestion list, best first as the server ranks them (`sortText`, else its order). */
export function completionOptions(items: CompletionItem[], apply: (item: CompletionItem) => Completion['apply'], info?: (item: CompletionItem) => Completion['info']): Completion[] {
  const ordered = items.map((item, i) => ({ item, i })).sort((a, b) => (a.item.sortText ?? a.item.label).localeCompare(b.item.sortText ?? b.item.label) || a.i - b.i)
  return ordered.map(({ item }, rank) => {
    const detail = item.detail && item.detail.length > DETAIL_MAX ? `${item.detail.slice(0, DETAIL_MAX - 1)}…` : item.detail
    const option: Completion = {
      label: item.label,
      type: completionType(item.kind),
      apply: apply(item),
      // CodeMirror orders by how well the typed text matches; among equals this keeps the server's ranking.
      boost: -rank / (ordered.length + 1),
    }
    if (detail) option.detail = detail
    if (item.deprecated || item.tags?.includes(1)) option.type = `${option.type ?? 'text'} deprecated`
    if (info) option.info = info(item)
    return option
  })
}

// --- errors ---------------------------------------------------------------------------------

export interface MarkedDiagnostic {
  from: number
  to: number
  severity: 'error' | 'warning' | 'info' | 'hint'
  message: string
  source?: string
}

const SEVERITIES = ['error', 'error', 'warning', 'info', 'hint'] as const

/** The server's diagnostics as marks in `doc`: an empty range is widened to the word (or character) it points at, so it can be seen. */
export function markDiagnostics(doc: Text, diagnostics: Diagnostic[]): MarkedDiagnostic[] {
  return diagnostics.map((d) => {
    let { from, to } = toRange(doc, d.range)
    if (to <= from) {
      const line = doc.lineAt(Math.min(from, doc.length))
      const word = /[\w$]/
      let a = from
      let b = from
      while (a > line.from && word.test(doc.sliceString(a - 1, a))) a--
      while (b < line.to && word.test(doc.sliceString(b, b + 1))) b++
      if (b > a) [from, to] = [a, b]
      else [from, to] = [Math.min(from, Math.max(line.from, line.to - 1)), Math.min(line.to, from + 1)]
      if (to <= from) to = Math.min(doc.length, from + 1)
    }
    const code = d.code !== undefined ? ` (${d.code})` : ''
    return { from, to, severity: SEVERITIES[d.severity ?? 1] ?? 'error', message: d.message, source: d.source ? `${d.source}${code}` : d.code !== undefined ? String(d.code) : undefined }
  })
}

// --- edits to files ---------------------------------------------------------------------------


/** A file's text with a server's edits made (all ranges are in the text before any of them). CRLF files stay CRLF. */
export function applyTextEdits(text: string, edits: TextEdit[]): string {
  const crlf = text.includes('\r\n')
  const doc = Text.of((crlf ? text.replace(/\r\n/g, '\n') : text).split('\n'))
  const changes = edits.map((e) => ({ ...toRange(doc, e.range), insert: e.newText.replace(/\r\n/g, '\n') }))
  // Last first, so an earlier edit doesn't move a later one's offsets.
  changes.sort((a, b) => b.from - a.from || b.to - a.to)
  let out = doc.toString()
  for (const c of changes) out = out.slice(0, c.from) + c.insert + out.slice(c.to)
  return crlf ? out.replace(/\n/g, '\r\n') : out
}

/** The edits of a rename (or any workspace edit), by the path of each file; files that are not on disk (other schemes) are left out. */
export function workspaceEditFiles(edit: WorkspaceEdit | null | undefined): Map<string, TextEdit[]> {
  const out = new Map<string, TextEdit[]>()
  const add = (uri: string, edits: TextEdit[]) => {
    const path = uriToPath(uri)
    if (path) out.set(path, [...(out.get(path) ?? []), ...edits])
  }
  for (const [uri, edits] of Object.entries(edit?.changes ?? {})) add(uri, edits)
  for (const change of edit?.documentChanges ?? []) if ('textDocument' in change) add(change.textDocument.uri, change.edits)
  return out
}

/** A signature split around the parameter being typed, so the editor can show that part in bold. */
export function signatureParts(help: SignatureHelp): { before: string; active: string; after: string; note: string } | null {
  const sig = help.signatures[Math.min(Math.max(help.activeSignature ?? 0, 0), help.signatures.length - 1)]
  if (!sig) return null
  const index = sig.activeParameter ?? help.activeParameter ?? 0
  const param = sig.parameters?.[index]
  let from = -1
  let to = -1
  if (param) {
    if (Array.isArray(param.label)) [from, to] = param.label
    else {
      from = sig.label.indexOf(param.label)
      to = from < 0 ? -1 : from + param.label.length
    }
  }
  const note = docBlocks(param?.documentation ?? sig.documentation).map((b) => b.text).join('\n')
  if (from < 0 || to > sig.label.length || to <= from) return { before: sig.label, active: '', after: '', note }
  return { before: sig.label.slice(0, from), active: sig.label.slice(from, to), after: sig.label.slice(to), note }
}
