// The editor's language servers, running: one `LspManager` for the window, kept in step with the open tabs.
//
// Sync follows tabs (`stores/editor.ts`), not CodeMirror views: Tinkr has one view per pane that swaps a stored state in for each tab,
// and a file can be in two panes at once, so a view appearing or going says nothing about whether a file is open (documents.ts).
// What this file adds is the wiring: which tabs count, what to do when Settings turns servers off, when the folder changes, and where
// a server's own log goes (the plugin Console).

import { ref, watch } from 'vue'
import { prefs } from '../../app/preferences'
import { host } from '../../host'
import { useEditor, type Tab } from '../../stores/editor'
import { useLanguageServers } from '../../stores/languageServers'
import { usePlugins } from '../../stores/plugins'
import { useWorkspace } from '../../stores/workspace'
import { LspManager, type DiagnosticsEvent, type SessionInfo } from './manager'

let manager: LspManager | null = null
let stopWatching: (() => void) | null = null

/** Every running server's state, for the status line (changes whenever a server starts, becomes ready, fails or stops). */
export const serverStates = ref<SessionInfo[]>([])

/** The latest errors the servers sent for each file, so an editor state made later (a tab opened after they arrived) shows them. */
const diagnostics = new Map<string, DiagnosticsEvent>()
export const diagnosticsOf = (path: string) => diagnostics.get(path) ?? null
const diagnosticListeners = new Set<(event: DiagnosticsEvent) => void>()
/** Called with each set of errors a server sends, as they arrive. Returns the way to stop. */
export function onDiagnostics(listener: (event: DiagnosticsEvent) => void) {
  diagnosticListeners.add(listener)
  return () => void diagnosticListeners.delete(listener)
}

let restartAll: (() => Promise<void>) | null = null
/** Stops every server and starts them again for the open tabs (a project's TypeScript choice changed). */
export const restartLanguageServers = () => restartAll?.() ?? Promise.resolve()

/** The manager, once `startLanguageServices` has run (null before that, so the editor works without it in tests). */
export const lspManager = () => manager

/** The language a tab is colored as; a file whose language is switched off in Settings is plain text and gets no server. */
function languageOf(tab: Tab): string {
  return tab.languageChosen || prefs.languages.get().includes(tab.language) ? tab.language : 'text'
}

/** Whether a tab's text is something to send a server. */
const eligible = (tab: Tab) => !tab.unsupported && !tab.preview && !tab.conflict

interface Known {
  language: string
  text: string
  saved: string
}

/** Starts the servers' wiring (once, at startup). Returns the way to stop it. */
export function startLanguageServices(): () => void {
  if (manager) return stopWatching ?? (() => {})
  const editor = useEditor()
  const workspace = useWorkspace()
  const servers = useLanguageServers()
  const plugins = usePlugins()
  const known = new Map<string, Known>()
  /** The text each open file has now: `manager.open` reads it once it knows the file's project. */
  const latest = new Map<string, string>()
  /** Files being opened (finding their project takes a moment): closing one waits for that to finish. */
  const opening = new Map<string, Promise<unknown>>()

  const lsp = new LspManager({
    servers: () => (prefs.languageServers.get() ? servers.servers : []),
    openFolder: () => workspace.root,
    // A file outside the folders the page may read can't be looked at: no marker there, which is the right answer.
    exists: (path) => host.fs.exists({ path }).catch(() => false),
    log: (server, line) => plugins.addLog('language-servers', 'info', `${server}: ${line}`),
  })
  manager = lsp
  // For e2e checks (e2e/lsp.e2e.ts): the running manager, in dev builds only.
  if (import.meta.env.DEV) (window as unknown as { __tinkrLsp?: () => LspManager | null }).__tinkrLsp = () => manager

  lsp.onDiagnostics((event) => {
    if (event.diagnostics.length) diagnostics.set(event.path, event)
    else diagnostics.delete(event.path)
    for (const listener of [...diagnosticListeners]) listener(event)
  })

  lsp.onStatus((s) => {
    serverStates.value = lsp.list()
    if (s.status === 'failed' || s.status === 'restarting') plugins.addLog('language-servers', 'warn', `${s.name}${s.root ? ` (${s.root})` : ''}: ${s.status}${s.problem ? ` – ${s.problem}` : ''}`)
  })

  function close(path: string) {
    latest.delete(path)
    diagnostics.delete(path)
    const wait = opening.get(path)
    if (wait) void wait.then(() => lsp.close(path))
    else lsp.close(path)
  }

  function sync() {
    if (!prefs.languageServers.get()) {
      if (known.size) {
        known.clear()
        latest.clear()
        void lsp.stopAll()
      }
      return
    }
    const wanted = new Map<string, Tab>()
    for (const tab of editor.tabs) if (eligible(tab) && lsp.serverFor(languageOf(tab), tab.path)) wanted.set(tab.path, tab)
    for (const path of [...known.keys()]) {
      if (!wanted.has(path)) {
        known.delete(path)
        close(path)
      }
    }
    for (const [path, tab] of wanted) {
      const language = languageOf(tab)
      const before = known.get(path)
      latest.set(path, tab.text)
      if (before && before.language !== language) {
        close(path)
        known.delete(path)
      } else if (before) {
        if (before.text !== tab.text) {
          before.text = tab.text
          lsp.change(path, tab.text)
        }
        if (before.saved !== tab.savedText) {
          before.saved = tab.savedText
          if (tab.text === tab.savedText) lsp.save(path)
        }
        continue
      }
      known.set(path, { language, text: tab.text, saved: tab.savedText })
      const started = lsp.open(path, language, () => latest.get(path) ?? tab.text).finally(() => opening.get(path) === started && opening.delete(path))
      opening.set(path, started)
    }
  }

  // What is watched: the tabs (their text, saves and languages) and what decides whether a server serves them.
  restartAll = async () => {
    known.clear()
    latest.clear()
    await lsp.stopAll()
    sync()
  }
  const stops = [
    watch(() => editor.tabs.map((t) => [t.path, t.language, t.languageChosen, t.text, t.savedText, t.unsupported, t.preview, t.conflict] as const), sync, { flush: 'post' }),
    watch(() => [prefs.languageServers.get(), prefs.languages.get(), servers.servers], sync),
    // A new folder is a new project: every server goes, and the open tabs start again.
    watch(
      () => workspace.root,
      () => {
        known.clear()
        latest.clear()
        void lsp.stopAll().then(sync)
      },
    ),
  ]
  sync()

  stopWatching = () => {
    for (const stop of stops) stop()
    void lsp.stopAll()
    manager = null
    restartAll = null
    diagnostics.clear()
    serverStates.value = []
    stopWatching = null
  }
  return stopWatching
}
