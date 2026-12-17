// The parts of the Language Server Protocol's data the editor uses (a hand-picked subset of `vscode-languageserver-types`, so the page
// doesn't carry that package). Positions are lines and UTF-16 columns, 0-based: the same units CodeMirror counts in.

export interface Position {
  line: number
  character: number
}

export interface Range {
  start: Position
  end: Position
}

/** 1 = error, 2 = warning, 3 = information, 4 = hint. */
export type DiagnosticSeverity = 1 | 2 | 3 | 4

export interface Diagnostic {
  range: Range
  severity?: DiagnosticSeverity
  code?: string | number
  source?: string
  message: string
  /** 1 = unnecessary (shown faded), 2 = deprecated (struck through). */
  tags?: (1 | 2)[]
}

export interface MarkupContent {
  kind: 'plaintext' | 'markdown'
  value: string
}

export interface TextEdit {
  range: Range
  newText: string
}

export interface Location {
  uri: string
  range: Range
}

export interface LocationLink {
  targetUri: string
  targetRange: Range
  targetSelectionRange: Range
}

export interface CompletionItem {
  label: string
  /** The `CompletionItemKind` number (1 = Text ... 25 = TypeParameter). */
  kind?: number
  detail?: string
  documentation?: string | MarkupContent
  deprecated?: boolean
  tags?: number[]
  sortText?: string
  filterText?: string
  insertText?: string
  textEdit?: TextEdit | { newText: string; insert: Range; replace: Range }
  additionalTextEdits?: TextEdit[]
  commitCharacters?: string[]
  data?: unknown
}

export interface CompletionList {
  isIncomplete: boolean
  items: CompletionItem[]
}

/** What the server says about itself once it has started (only what Tinkr reads). */
export interface ServerCapabilities {
  completionProvider?: { triggerCharacters?: string[]; resolveProvider?: boolean }
  hoverProvider?: boolean | object
  signatureHelpProvider?: { triggerCharacters?: string[]; retriggerCharacters?: string[] }
  definitionProvider?: boolean | object
  typeDefinitionProvider?: boolean | object
  referencesProvider?: boolean | object
  renameProvider?: boolean | { prepareProvider?: boolean }
  documentFormattingProvider?: boolean | object
  documentHighlightProvider?: boolean | object
  semanticTokensProvider?: { legend: { tokenTypes: string[]; tokenModifiers: string[] }; full?: boolean | object; range?: boolean }
  [key: string]: unknown
}

export interface WorkspaceEdit {
  changes?: Record<string, TextEdit[]>
  documentChanges?: ({ textDocument: { uri: string }; edits: TextEdit[] } | { kind: string })[]
}

export interface SignatureHelp {
  signatures: { label: string; documentation?: string | MarkupContent; parameters?: { label: string | [number, number]; documentation?: string | MarkupContent }[]; activeParameter?: number }[]
  activeSignature?: number
  activeParameter?: number
}
