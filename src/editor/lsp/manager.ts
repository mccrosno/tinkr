// Keeps the language servers running for the files that are open. One server process serves one project folder (a "session"), however
// many files of it are open, and starts when the first of them opens. A server that crashes is started again a few times and then left
// alone, with the reason kept for the status bar. Nothing here touches CodeMirror: the editor asks for answers with `request`, and
// hears about errors and status changes through the `on...` events.

import { clientCapabilities } from './capabilities'
import { LspConnection, type LspTransport, type RequestOptions } from './connection'
import { DocumentSync } from './documents'
import { isInside } from '../../workspace/fs'
import { findProjectRoot } from './roots'
import type { Diagnostic, ServerCapabilities } from './types'
import { pathToUri, uriToPath } from './uri'

/** How to run one language server and which files it serves. A plugin adds one of these through `api.editor.registerLanguageServer`. */
export interface ServerDef {
  id: string
  name: string
  /** Language ids (languages.ts) of the files it serves. */
  languages: string[]
  /** File names that say a folder is a project of this kind (`tsconfig.json`, `package.json`...): the nearest folder above a file that has one is its root. */
  rootMarkers: string[]
  /** Starts the process (through `api.programs`) and hands over its pipes. */
  start(context: { root: string | null }): Promise<LspTransport>
  /** `initializationOptions` for this server. */
  initializationOptions?(context: { root: string | null }): unknown | Promise<unknown>
  /** Ids of other servers that are also told about every file this one serves (the TypeScript server must know the `.vue` files the Vue server handles). They never answer for the file. */
  alsoOpenIn?: string[]
  /** Id of the TypeScript server that this one's `tsserver/request` messages are passed to, with the answers sent back (how the Vue server asks about script code). */
  forwardTsserverTo?: string
  /** Files of those languages it leaves alone (the HTML server and `.vue` files). Default: serves them all. */
  accepts?(path: string): boolean
  /** The language id the protocol wants for a file (`javascriptreact` for .jsx), when it isn't the editor's own. */
  languageId?(path: string, editorLanguage: string): string
}

export type ServerStatus = 'starting' | 'ready' | 'restarting' | 'failed' | 'stopped'

export interface SessionInfo {
  /** `serverId` and root together. */
  key: string
  server: string
  name: string
  root: string | null
  status: ServerStatus
  /** Why it is `failed`, or what went wrong last. */
  problem: string | null
  /** How many files are open on it. */
  documents: number
}

export interface DiagnosticsEvent {
  path: string
  uri: string
  diagnostics: Diagnostic[]
  /** The document version these were made for; `stale` is true when the text has changed since. */
  version: number | null
  stale: boolean
}

export interface ManagerDeps {
  servers: () => ServerDef[]
  /** The open folder, or null. */
  openFolder: () => string | null
  exists: (path: string) => Promise<boolean>
  /** A line of a server's log (its own output, and what went wrong with it). */
  log: (server: string, line: string) => void
  /** Applies an edit a server asks for (`workspace/applyEdit`): true if it was done. Default: refuse. */
  applyEdit?: (edit: unknown) => Promise<boolean>
  /** Restart pause before the first restart (doubles each time). Default 500 ms. */
  restartDelayMs?: number
  /** How many crashes within `crashWindowMs` before it gives up. Default 3 in 60 s. */
  maxCrashes?: number
  crashWindowMs?: number
  /** A server with no open file stops after this long. Default 5 minutes. */
  idleMs?: number
  debounceMs?: number
  initializeTimeoutMs?: number
}

interface Session {
  key: string
  def: ServerDef
  root: string | null
  status: ServerStatus
  problem: string | null
  connection: LspConnection | null
  capabilities: ServerCapabilities | null
  sync: DocumentSync
  crashes: number[]
  /** A restart that is waiting its turn. */
  restart: ReturnType<typeof setTimeout> | null
  idle: ReturnType<typeof setTimeout> | null
  /** Set when we stop it on purpose, so its ending isn't a crash. */
  stopping: boolean
  /** Bumped at each start, so the end of an old process is told apart from the new one's. */
  generation: number
}

type Listener<T> = (value: T) => void

export class LspManager {
  private readonly sessions = new Map<string, Session>()
  /** Which session each open path is on: the one that answers for it. */
  private readonly where = new Map<string, Session>()
  /** The other sessions a path is also open in (`alsoOpenIn`): they hear of its text but never answer. */
  private readonly alongside = new Map<string, Session[]>()
  private readonly statusListeners = new Set<Listener<SessionInfo>>()
  private readonly diagnosticListeners = new Set<Listener<DiagnosticsEvent>>()
  private readonly refreshListeners = new Set<Listener<SessionInfo>>()
  /** What each server last said about each file: a file can have errors from two servers (the Vue server and the TypeScript server for a `.vue` file), shown together. */
  private readonly reported = new Map<string, Map<string, Diagnostic[]>>()
  /** Pending `textDocument/diagnostic` requests (servers that are asked for errors rather than sending them), by session and file. */
  private readonly pulls = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(private readonly deps: ManagerDeps) {}

  // --- events -----------------------------------------------------------------------------

  onStatus(listener: Listener<SessionInfo>) {
    this.statusListeners.add(listener)
    return () => void this.statusListeners.delete(listener)
  }

  onDiagnostics(listener: Listener<DiagnosticsEvent>) {
    this.diagnosticListeners.add(listener)
    return () => void this.diagnosticListeners.delete(listener)
  }

  /** A server asked for its semantic tokens to be fetched again (`workspace/semanticTokens/refresh`). */
  onSemanticRefresh(listener: Listener<SessionInfo>) {
    this.refreshListeners.add(listener)
    return () => void this.refreshListeners.delete(listener)
  }

  // --- documents --------------------------------------------------------------------------

  /** The server that would serve a file in this editor language, if there is one. */
  serverFor(editorLanguage: string, path?: string): ServerDef | undefined {
    return this.deps.servers().find((s) => s.languages.includes(editorLanguage) && (path === undefined || !s.accepts || s.accepts(path)))
  }

  /**
   * A file was opened in a tab (or a second pane): tells the right server, starting it if this is its first file. Resolves to the session
   * once the file is registered (not once the server is ready: files opened early are sent when it is), or null when no server serves it.
   * `text` may be a function, read once the project folder is known.
   */
  async open(path: string, editorLanguage: string, text: string | (() => string)): Promise<SessionInfo | null> {
    const def = this.serverFor(editorLanguage, path)
    if (!def) return null
    const session = await this.attach(path, def, editorLanguage, text, this.where.get(path))
    this.where.set(path, session)
    // The servers that must also know the file (the TypeScript server, for a `.vue` file); a second pane on the file adds to the ones it has.
    const before = this.alongside.get(path) ?? []
    const others: Session[] = []
    for (const id of def.alsoOpenIn ?? []) {
      const other = this.deps.servers().find((s) => s.id === id)
      if (other && other !== def) others.push(await this.attach(path, other, editorLanguage, text, before.find((s) => s.def.id === id)))
    }
    if (others.length) this.alongside.set(path, others)
    return this.info(session)
  }

  /** Registers a file with one server's session (making the session if this is its first file) and starts the server if it isn't running. */
  private async attach(path: string, def: ServerDef, editorLanguage: string, text: string | (() => string), known?: Session): Promise<Session> {
    let session = known
    if (!session) {
      const root = await findProjectRoot(path, this.deps.openFolder(), def.rootMarkers, this.deps.exists)
      const key = `${def.id}\u0000${root ?? ''}`
      session = this.sessions.get(key) ?? this.create(key, def, root)
    }
    if (session.idle) clearTimeout(session.idle)
    session.idle = null
    // Looking for the project folder took a moment, in which the text may have changed: the text is read now.
    session.sync.open(pathToUri(path), def.languageId?.(path, editorLanguage) ?? editorLanguage, typeof text === 'function' ? text() : text)
    if (!session.connection && !session.restart && session.status !== 'failed' && session.status !== 'starting' && session.status !== 'restarting') void this.start(session)
    return session
  }

  private sessionsOf(path: string): Session[] {
    const primary = this.where.get(path)
    return primary ? [primary, ...(this.alongside.get(path) ?? [])] : []
  }

  /** A tab's text changed. */
  change(path: string, text: string) {
    const uri = pathToUri(path)
    for (const session of this.sessionsOf(path)) {
      session.sync.change(uri, text)
      this.schedulePull(session, path)
    }
  }

  /** A tab was saved. */
  save(path: string) {
    const uri = pathToUri(path)
    for (const session of this.sessionsOf(path)) session.sync.save(uri)
  }

  /** A pane or tab with the file was closed. */
  close(path: string) {
    const uri = pathToUri(path)
    const all = this.sessionsOf(path)
    for (const session of all) {
      session.sync.close(uri)
      if (session.sync.size === 0) this.scheduleIdle(session)
    }
    if (all[0] && !all[0].sync.has(uri)) {
      this.where.delete(path)
      this.alongside.delete(path)
      this.reported.delete(path)
    }
  }

  /** Files changed on disk (Claude edited them, a build wrote them): servers that watch files are told. */
  filesChanged(changes: { path: string; type: 1 | 2 | 3 }[]) {
    for (const session of this.sessions.values()) {
      const root = session.root
      const mine = changes.filter((c) => !root || isInside(c.path, root))
      if (mine.length && session.connection) session.connection.notify('workspace/didChangeWatchedFiles', { changes: mine.map((c) => ({ uri: pathToUri(c.path), type: c.type })) })
    }
  }

  // --- asking -----------------------------------------------------------------------------

  /** The session a path is on, if it is open. */
  sessionOf(path: string): SessionInfo | null {
    const session = this.where.get(path)
    return session ? this.info(session) : null
  }

  capabilitiesOf(path: string): ServerCapabilities | null {
    return this.where.get(path)?.capabilities ?? null
  }

  /**
   * Asks the server of an open file something. Changes not sent yet go first, so the answer is about the text the user sees. Resolves to
   * null when the file has no server, or the server isn't ready (yet): the editor then shows nothing rather than waiting.
   */
  async request<T>(path: string, method: string, params: unknown, options?: RequestOptions): Promise<T | null> {
    const session = this.where.get(path)
    if (!session?.connection || session.status !== 'ready') return null
    session.sync.flush()
    return session.connection.request<T>(method, params, options)
  }

  // --- stopping ---------------------------------------------------------------------------

  /** Stops every server (the folder changed, Tinkr is closing, or language servers were switched off). Open files are forgotten. */
  async stopAll() {
    const all = [...this.sessions.values()]
    this.sessions.clear()
    this.where.clear()
    await Promise.all(all.map((s) => this.shutdown(s)))
  }

  /** Starts a server again by hand, after it gave up (`failed`) or was stopped. Its open files are sent again. */
  restart(key: string) {
    const session = this.sessions.get(key)
    if (!session || session.status === 'starting' || session.status === 'ready') return
    session.crashes = []
    if (session.restart) clearTimeout(session.restart)
    session.restart = null
    void this.start(session)
  }

  /** Stops one server (and keeps its files remembered, for a later start). */
  async stop(key: string) {
    const session = this.sessions.get(key)
    if (session) await this.shutdown(session, false)
  }

  list(): SessionInfo[] {
    return [...this.sessions.values()].map((s) => this.info(s))
  }

  // --- the sessions -----------------------------------------------------------------------

  private create(key: string, def: ServerDef, root: string | null): Session {
    const session: Session = { key, def, root, status: 'stopped', problem: null, connection: null, capabilities: null, sync: new DocumentSync({ debounceMs: this.deps.debounceMs }), crashes: [], restart: null, idle: null, stopping: false, generation: 0 }
    this.sessions.set(key, session)
    return session
  }

  private info(s: Session): SessionInfo {
    return { key: s.key, server: s.def.id, name: s.def.name, root: s.root, status: s.status, problem: s.problem, documents: s.sync.size }
  }

  private setStatus(s: Session, status: ServerStatus, problem: string | null = s.problem) {
    s.status = status
    s.problem = problem
    for (const listener of [...this.statusListeners]) listener(this.info(s))
  }

  private scheduleIdle(s: Session) {
    if (s.idle) clearTimeout(s.idle)
    s.idle = setTimeout(() => {
      s.idle = null
      if (s.sync.size === 0) void this.shutdown(s, false)
    }, this.deps.idleMs ?? 5 * 60_000)
  }

  private async start(s: Session) {
    const generation = ++s.generation
    s.stopping = false
    // After a crash it is already `restarting` (with the reason, which stays until it is ready again).
    if (s.status !== 'restarting') this.setStatus(s, 'starting', null)
    let connection: LspConnection | null = null
    try {
      const transport = await s.def.start({ root: s.root })
      connection = new LspConnection(transport, { log: (line) => this.deps.log(s.def.id, line) })
      this.handle(s, connection)
      connection.onClose((info) => this.ended(s, generation, info))
      const rootUri = s.root ? pathToUri(s.root) : null
      const result = await connection.request<{ capabilities?: ServerCapabilities }>(
        'initialize',
        {
          processId: null,
          clientInfo: { name: 'Tinkr' },
          rootUri,
          workspaceFolders: s.root ? [{ uri: rootUri, name: s.root.split(/[\\/]/).pop() }] : null,
          capabilities: clientCapabilities(),
          initializationOptions: await s.def.initializationOptions?.({ root: s.root }),
        },
        { timeoutMs: this.deps.initializeTimeoutMs ?? 120_000 },
      )
      if (generation !== s.generation || s.stopping) {
        void connection.shutdown()
        return
      }
      connection.notify('initialized', {})
      s.connection = connection
      s.capabilities = result?.capabilities ?? {}
      s.sync.connect(connection)
      this.setStatus(s, 'ready', null)
      for (const uri of s.sync.uris()) {
        const path = uriToPath(uri)
        if (path) this.schedulePull(s, path, 1500)
      }
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e)
      this.deps.log(s.def.id, `couldn't start: ${reason}`)
      if (connection) void connection.shutdown(500)
      this.crashed(s, generation, reason)
    }
  }

  /** What the server asks of the client, and tells it. */
  private handle(s: Session, connection: LspConnection) {
    const log = (line: string) => this.deps.log(s.def.id, line)
    connection.onRequest('workspace/configuration', (p) => ((p as { items?: unknown[] })?.items ?? []).map(() => null))
    connection.onRequest('client/registerCapability', () => null)
    connection.onRequest('client/unregisterCapability', () => null)
    connection.onRequest('window/workDoneProgress/create', () => null)
    connection.onRequest('window/showMessageRequest', () => null)
    connection.onRequest('workspace/workspaceFolders', () => (s.root ? [{ uri: pathToUri(s.root), name: s.root.split(/[\\/]/).pop() }] : null))
    connection.onRequest('workspace/diagnostic/refresh', () => {
      for (const uri of s.sync.uris()) {
        const path = uriToPath(uri)
        if (path) this.schedulePull(s, path, 100)
      }
      return null
    })
    connection.onRequest('workspace/semanticTokens/refresh', () => {
      for (const listener of [...this.refreshListeners]) listener(this.info(s))
      return null
    })
    connection.onRequest('workspace/applyEdit', async (p) => ({ applied: (await this.deps.applyEdit?.((p as { edit: unknown }).edit)) ?? false }))
    if (s.def.forwardTsserverTo) connection.onNotification('tsserver/request', (p) => void this.forwardTsserver(s, connection, p))
    connection.onNotification('window/logMessage', (p) => log(String((p as { message?: unknown })?.message ?? '')))
    connection.onNotification('window/showMessage', (p) => log(`message: ${String((p as { message?: unknown })?.message ?? '')}`))
    connection.onNotification('textDocument/publishDiagnostics', (p) => {
      const { uri, diagnostics, version } = p as { uri: string; diagnostics: Diagnostic[]; version?: number }
      const path = uriToPath(uri)
      if (!path || !s.sync.has(uri)) return
      const current = s.sync.versionOf(uri)
      this.report(s.key, path, diagnostics ?? [], version ?? null, version !== undefined && version !== current)
    })
  }

  /** Remembers one server's errors for a file and tells the listeners what all the servers say now. */
  private report(source: string, path: string, diagnostics: Diagnostic[], version: number | null, stale: boolean) {
    const per = this.reported.get(path) ?? new Map<string, Diagnostic[]>()
    per.set(source, diagnostics)
    this.reported.set(path, per)
    const event: DiagnosticsEvent = { path, uri: pathToUri(path), diagnostics: [...per.values()].flat(), version, stale }
    for (const listener of [...this.diagnosticListeners]) listener(event)
  }

  /** Errors a plugin found in a file (`api.editor.setDiagnostics`), shown with the servers' own. An empty list takes its marks away. */
  setExternalDiagnostics(source: string, path: string, diagnostics: Diagnostic[]) {
    this.report(`plugin\u0002${source}`, path, diagnostics, null, false)
  }

  /** For servers that answer `textDocument/diagnostic` (Volar's do): asks a moment after the text settles, and shows the answer if the text is still the same. */
  private schedulePull(s: Session, path: string, delay = 400) {
    if (!s.capabilities?.diagnosticProvider) return
    const key = `${s.key}\u0001${path}`
    const before = this.pulls.get(key)
    if (before) clearTimeout(before)
    this.pulls.set(
      key,
      setTimeout(() => {
        this.pulls.delete(key)
        void this.pull(s, path)
      }, delay),
    )
  }

  private async pull(s: Session, path: string) {
    const uri = pathToUri(path)
    const connection = s.connection
    if (!connection || s.status !== 'ready' || !s.sync.has(uri)) return
    s.sync.flush(uri)
    const version = s.sync.versionOf(uri)
    try {
      const answer = await connection.request<{ kind: string; items?: Diagnostic[] } | null>('textDocument/diagnostic', { textDocument: { uri } }, { timeoutMs: 60_000 })
      if (!answer || answer.kind !== 'full' || s.connection !== connection) return
      if (s.sync.versionOf(uri) !== version) return this.schedulePull(s, path, 100) // typed meanwhile: ask again
      this.report(s.key, path, answer.items ?? [], version, false)
    } catch {
      // A server that can't answer (busy, restarting) is asked again after the next change.
    }
  }

  /** The Vue server asks the TypeScript server about script code through us: [id, command, args] goes in, the answer's body goes back as [id, body]. */
  private async forwardTsserver(from: Session, connection: LspConnection, params: unknown) {
    const request = (Array.isArray(params) && Array.isArray(params[0]) ? params[0] : params) as [number, string, unknown]
    const [id, command, args] = request
    const target = this.deps.servers().find((d) => d.id === from.def.forwardTsserverTo)
    const ts = [...this.sessions.values()].find((x) => x.def.id === target?.id && x.root === from.root && x.status === 'ready' && x.connection)
    let body: unknown
    if (ts?.connection) {
      try {
        const answer = await ts.connection.request<{ body?: unknown } | null>('workspace/executeCommand', { command: 'typescript.tsserverRequest', arguments: [command, args, { isAsync: true, lowPriority: true }] }, { timeoutMs: 30_000 })
        body = answer?.body
      } catch (e) {
        this.deps.log(from.def.id, `a request to ${ts.def.name} failed: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    connection.notify('tsserver/response', [[id, body]])
  }

  /** The process ended. A restart is the answer to a crash; being stopped on purpose is not one. */
  private ended(s: Session, generation: number, info: { code: number | null; error?: string }) {
    if (generation !== s.generation) return // an older process; the session has moved on
    s.connection = null
    s.capabilities = null
    s.sync.disconnect()
    if (s.stopping) return
    this.crashed(s, generation, info.error ?? `it exited${info.code !== null ? ` (code ${info.code})` : ''}`)
  }

  private crashed(s: Session, generation: number, reason: string) {
    if (generation !== s.generation) return
    s.generation++ // anything else the old process reports is ignored from here
    const now = Date.now()
    const window = this.deps.crashWindowMs ?? 60_000
    s.crashes = [...s.crashes.filter((t) => now - t < window), now]
    if (s.crashes.length > (this.deps.maxCrashes ?? 3)) {
      this.deps.log(s.def.id, `stopped after ${s.crashes.length} crashes in a minute (${reason})`)
      this.setStatus(s, 'failed', reason)
      return
    }
    this.setStatus(s, 'restarting', reason)
    const delay = (this.deps.restartDelayMs ?? 500) * 2 ** (s.crashes.length - 1)
    s.restart = setTimeout(() => {
      s.restart = null
      if (s.sync.size > 0 && !s.stopping) void this.start(s)
      else this.setStatus(s, 'stopped')
    }, delay)
  }

  private async shutdown(s: Session, forget = true) {
    s.stopping = true
    s.generation++
    if (s.restart) clearTimeout(s.restart)
    if (s.idle) clearTimeout(s.idle)
    s.restart = s.idle = null
    const connection = s.connection
    s.connection = null
    s.capabilities = null
    s.sync.disconnect()
    if (forget) s.sync = new DocumentSync()
    this.setStatus(s, 'stopped', null)
    if (connection) await connection.shutdown()
  }
}
