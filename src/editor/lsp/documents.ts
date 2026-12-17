// Tells a language server which files are open and what they contain (`textDocument/didOpen`, `didChange`, `didClose`).
//
// This follows the editor's tabs, not its views. Tinkr has one CodeMirror view that swaps a stored state in for each tab, and a file
// can be shown in two panes at once, so a view being created or destroyed says nothing about whether a file is open. A document is
// opened once per file with a count of who is using it, and what a server is told is the tab's text.
//
// The text sent is always the whole document. Both ways of syncing the protocol allows (the whole text, or just the changed parts)
// accept it, and it can never put a server out of step with the editor, which is worth more than saving bytes.

import type { LspConnection } from './connection'

export interface DocumentSyncOptions {
  /** How long to wait after a change before telling the server, so typing is sent in bursts, not per key. Default 120 ms. */
  debounceMs?: number
}

interface Doc {
  uri: string
  languageId: string
  /** The version the server was last sent; it rises with every change, as the protocol requires. */
  version: number
  /** The text now. */
  text: string
  /** The text the server has. */
  sent: string
  /** How many users have it open (panes, features). */
  refs: number
  timer: ReturnType<typeof setTimeout> | null
}

type Notifier = Pick<LspConnection, 'notify'>

export class DocumentSync {
  private readonly docs = new Map<string, Doc>()
  private connection: Notifier | null = null
  private readonly debounceMs: number

  constructor(options: DocumentSyncOptions = {}) {
    this.debounceMs = options.debounceMs ?? 120
  }

  /**
   * Starts (or restarts, after a server crash) sending to `connection`: every open document is opened on it, with its text as it is now.
   * Until then documents are only remembered.
   */
  connect(connection: Notifier) {
    this.connection = connection
    for (const doc of this.docs.values()) {
      this.clear(doc)
      doc.version++
      doc.sent = doc.text
      connection.notify('textDocument/didOpen', { textDocument: { uri: doc.uri, languageId: doc.languageId, version: doc.version, text: doc.text } })
    }
  }

  /** The server went away; what is open stays remembered for the next `connect`. */
  disconnect() {
    this.connection = null
    for (const doc of this.docs.values()) this.clear(doc)
  }

  /** Opens a document, or counts one more user of it (with its text, if that is newer). */
  open(uri: string, languageId: string, text: string) {
    const doc = this.docs.get(uri)
    if (doc) {
      doc.refs++
      this.change(uri, text)
      return
    }
    const fresh: Doc = { uri, languageId, version: 1, text, sent: text, refs: 1, timer: null }
    this.docs.set(uri, fresh)
    this.connection?.notify('textDocument/didOpen', { textDocument: { uri, languageId, version: 1, text } })
  }

  /** The document's text is now `text`; the server hears of it soon (or at once with `flush`). */
  change(uri: string, text: string) {
    const doc = this.docs.get(uri)
    if (!doc) return
    doc.text = text
    if (!this.connection) return
    if (text === doc.sent) return this.clear(doc)
    if (doc.timer === null) doc.timer = setTimeout(() => this.send(doc), this.debounceMs)
  }

  /** Tells the server about changes not sent yet: one file's, or everything. Call before asking it anything about the text. */
  flush(uri?: string) {
    for (const doc of uri ? [this.docs.get(uri)] : this.docs.values()) if (doc) this.send(doc)
  }

  /** The file was saved (`didSave`, after any change). */
  save(uri: string) {
    const doc = this.docs.get(uri)
    if (!doc) return
    this.send(doc)
    this.connection?.notify('textDocument/didSave', { textDocument: { uri } })
  }

  /** One user is done with it; the last one closes it (after sending what is left). */
  close(uri: string) {
    const doc = this.docs.get(uri)
    if (!doc) return
    if (--doc.refs > 0) return
    this.send(doc)
    this.clear(doc)
    this.docs.delete(uri)
    this.connection?.notify('textDocument/didClose', { textDocument: { uri } })
  }

  has(uri: string) {
    return this.docs.has(uri)
  }

  /** The version the server was last sent, or null if the document isn't open (a diagnostic for an older version is out of date). */
  versionOf(uri: string) {
    return this.docs.get(uri)?.version ?? null
  }

  uris() {
    return [...this.docs.keys()]
  }

  get size() {
    return this.docs.size
  }

  private send(doc: Doc) {
    this.clear(doc)
    if (!this.connection || doc.text === doc.sent) return
    doc.version++
    doc.sent = doc.text
    this.connection.notify('textDocument/didChange', { textDocument: { uri: doc.uri, version: doc.version }, contentChanges: [{ text: doc.text }] })
  }

  private clear(doc: Doc) {
    if (doc.timer !== null) clearTimeout(doc.timer)
    doc.timer = null
  }
}
