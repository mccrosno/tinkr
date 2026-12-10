// Terminal tabs and their shells. The store owns the lifecycle (spawn, exit, close);
// each tab's xterm.js instance lives in TerminalView.vue, which calls `start()` once it
// knows how many columns and rows fit, and receives the shell's output.

import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'
import { tauriPty, type PtyHost, type PtySession } from '../terminal/pty'

export type TerminalStatus = 'starting' | 'running' | 'exited' | 'failed'

export interface TerminalTab {
  key: number
  title: string
  /** The title it was opened with; without one, the shell's name is used once it starts. */
  name?: string
  cwd: string
  status: TerminalStatus
  /** The shell's process id once it has started. */
  pid: number | null
  exitCode: number | null
  error: string | null
}

/** A terminal whose shell is running, as plugins hear about it. */
export interface StartedTerminal {
  key: number
  cwd: string
  /** The shell's short name, e.g. "pwsh". */
  shell: string
}

/** What a plugin adds to new terminals (`api.terminal.registerStartup`). */
export interface Startup {
  /** Full paths of startup scripts: .ps1 ones for PowerShell, .sh ones for other shells. */
  scripts: string[]
  env: Record<string, string>
}

interface Waiter {
  resolve(started: StartedTerminal): void
  reject(why: Error): void
}

/** Where a tab's output goes (its xterm.js instance). */
export interface TerminalOutput {
  onData(bytes: Uint8Array): void
  /** The shell exited with a non-zero code (the tab stays open to show it). */
  onExit(exitCode: number): void
}

/** The most kept of what a shell printed before it was announced to plugins. */
const MAX_EARLY_OUTPUT = 64 * 1024

let nextKey = 1

export const useTerminal = defineStore('terminal', () => {
  const pty = shallowRef<PtyHost>(tauriPty)
  const tabs = ref<TerminalTab[]>([])
  const activeKey = ref<number | null>(null)
  const visible = ref(false)
  /** Live shells by tab key. Not reactive: these are handles, not UI state. */
  const sessions = new Map<number, PtySession>()
  /** Text written to a tab whose shell hasn't started yet. */
  const pending = new Map<number, string>()
  /** Who's waiting for a tab's shell to start. */
  const waiting = new Map<number, Waiter[]>()
  const startListeners = new Set<(t: StartedTerminal) => void>()
  const exitListeners = new Set<(t: StartedTerminal, code: number | null) => void>()
  const outputListeners = new Set<(t: StartedTerminal, text: string) => void>()
  /** One per terminal, so a character split across two reads is put back together. */
  const decoders = new Map<number, TextDecoder>()
  /** Output of a shell that hasn't been announced yet. */
  const early = new Map<number, string>()
  /** Plugins' startup registrations, in the order they were made. */
  const startups: { plugin: string; startup: Startup }[] = []

  const active = computed(() => tabs.value.find((t) => t.key === activeKey.value) ?? null)
  const runningCount = computed(() => tabs.value.filter((t) => t.status === 'running' || t.status === 'starting').length)

  /** Use a different PTY host (tests). */
  function configure(deps: { pty?: PtyHost }) {
    if (deps.pty) pty.value = deps.pty
  }

  // Look tabs up by key each time rather than holding on to an object: `tabs` holds
  // reactive proxies, and writes must go through them for the UI to update.
  const find = (key: number) => tabs.value.find((t) => t.key === key)

  /** Add a terminal tab working in `cwd` (titled `name`, if given) and show it. Its shell starts when the view calls `start`. */
  function create(cwd: string, name?: string) {
    const key = nextKey++
    tabs.value.push({ key, title: name ?? 'Terminal', name, cwd, status: 'starting', pid: null, exitCode: null, error: null })
    activeKey.value = key
    visible.value = true
    return key
  }

  const byPlugin = (a: { plugin: string }, b: { plugin: string }) => (a.plugin < b.plugin ? -1 : a.plugin > b.plugin ? 1 : 0)

  /** Add to every shell started from now on, until disposed. */
  function addStartup(plugin: string, startup: Startup) {
    const entry = { plugin, startup }
    startups.push(entry)
    return {
      dispose() {
        const i = startups.indexOf(entry)
        if (i >= 0) startups.splice(i, 1)
      },
    }
  }

  /** All of them together, by plugin name, so a later name's variable wins. */
  function mergedStartup(): Startup {
    const ordered = [...startups].sort(byPlugin)
    return {
      scripts: ordered.flatMap((s) => s.startup.scripts),
      env: Object.assign({}, ...ordered.map((s) => s.startup.env)),
    }
  }

  /** The files and variable names a plugin adds to new terminals, for its report. */
  function startupSummary(plugin: string) {
    return startups.filter((s) => s.plugin === plugin).flatMap(({ startup }) => [...startup.scripts, ...Object.keys(startup.env)])
  }

  /** Is this a tab whose shell is running (or about to be)? */
  const isRunning = (key: number) => ['starting', 'running'].includes(find(key)?.status ?? '')

  function onDidStart(listener: (t: StartedTerminal) => void) {
    startListeners.add(listener)
    return () => void startListeners.delete(listener)
  }

  /** Shells that have started and are still running, by tab key. */
  const started = new Map<number, StartedTerminal>()

  /** The terminals whose shells are running. */
  const running = () => [...started.values()]

  function onDidExit(listener: (t: StartedTerminal, code: number | null) => void) {
    exitListeners.add(listener)
    return () => void exitListeners.delete(listener)
  }

  function onDidOutput(listener: (t: StartedTerminal, text: string) => void) {
    outputListeners.add(listener)
    return () => {
      outputListeners.delete(listener)
      // Nobody's reading: stop decoding, and don't keep half a character for later.
      if (!outputListeners.size) {
        decoders.clear()
        early.clear()
      }
    }
  }

  /** A listener's bug must not break the terminal. */
  function tell<A extends unknown[]>(listeners: Set<(...args: A) => void>, ...args: A) {
    for (const listener of listeners) {
      try {
        listener(...args)
      } catch {
        /* nothing: the plugin API logs its own */
      }
    }
  }

  /** What a shell printed, as text, for whoever is listening (nobody: no work). */
  function received(key: number, bytes: Uint8Array) {
    if (!outputListeners.size) return
    const info = started.get(key)
    // Not announced yet is kept for later; a closed or exited terminal is dropped.
    if (!info && find(key)?.status !== 'starting') return
    let decoder = decoders.get(key)
    if (!decoder) decoders.set(key, (decoder = new TextDecoder()))
    const text = decoder.decode(bytes, { stream: true })
    if (!text) return
    if (info) tell(outputListeners, info, text)
    else early.set(key, ((early.get(key) ?? '') + text).slice(-MAX_EARLY_OUTPUT))
  }

  /** Resolves once the tab's shell has started; rejects if it can't, or the tab goes first. */
  function whenStarted(key: number): Promise<StartedTerminal> {
    const tab = find(key)
    if (!tab) return Promise.reject(new Error('that terminal has been closed'))
    if (tab.status === 'failed' || tab.status === 'exited') return Promise.reject(new Error("that terminal's shell isn't running"))
    const already = started.get(key)
    if (already) return Promise.resolve(already)
    return new Promise((resolve, reject) => waiting.set(key, [...(waiting.get(key) ?? []), { resolve, reject }]))
  }

  /** A tab won't (or will no longer) start: drop what was waiting on it. */
  function giveUp(key: number, why: string) {
    pending.delete(key)
    started.delete(key)
    decoders.delete(key)
    early.delete(key)
    for (const w of waiting.get(key) ?? []) w.reject(new Error(why))
    waiting.delete(key)
  }

  /** The shell is up: send it what was written meanwhile, then tell whoever asked. */
  function announce(info: StartedTerminal) {
    started.set(info.key, info)
    const typed = pending.get(info.key)
    pending.delete(info.key)
    if (typed) write(info.key, typed)
    for (const w of waiting.get(info.key) ?? []) w.resolve(info)
    waiting.delete(info.key)
    tell(startListeners, info)
    // After "started", so a listener knows the terminal its output is from.
    const printed = early.get(info.key)
    early.delete(info.key)
    if (printed) tell(outputListeners, info, printed)
  }

  /** Start the shell for tab `key`, sized to its view. */
  async function start(key: number, size: { cols: number; rows: number }, output: TerminalOutput) {
    const tab = find(key)
    if (!tab || sessions.has(key)) return
    let session: PtySession
    const { scripts, env } = mergedStartup()
    try {
      session = await pty.value.spawn(
        { cwd: tab.cwd, ...size, startup: scripts, env },
        {
          onData: (bytes) => {
            output.onData(bytes)
            received(key, bytes)
          },
          onExit: (code) => onExit(key, code, output),
        },
      )
    } catch (e) {
      const t = find(key)
      if (t) Object.assign(t, { status: 'failed', error: String(e) })
      giveUp(key, `the shell couldn't be started: ${String(e)}`)
      return
    }
    const t = find(key)
    if (!t) {
      // The tab was closed while the shell was starting.
      session.kill().catch(() => {})
      return
    }
    sessions.set(key, session)
    // Already exited (a shell that failed instantly)? Then leave its status alone.
    if (t.status === 'starting') t.status = 'running'
    t.pid = session.pid
    t.title = uniqueTitle(t.name ?? session.shellName, key)
    // The shell's own name: the tab's title gets numbered ("pwsh 2").
    if (t.status === 'running') announce({ key, cwd: t.cwd, shell: session.shellName })
  }

  /** "pwsh", then "pwsh 2", "pwsh 3" for more tabs running the same shell. */
  function uniqueTitle(name: string, key: number) {
    const taken = new Set(tabs.value.filter((t) => t.key !== key).map((t) => t.title))
    if (!taken.has(name)) return name
    let n = 2
    while (taken.has(`${name} ${n}`)) n++
    return `${name} ${n}`
  }

  function onExit(key: number, exitCode: number, output: TerminalOutput) {
    sessions.delete(key)
    // Only a shell that was announced as started is announced as ended. One the user
    // closed has been already (by `close`), and is no longer here.
    const info = started.get(key)
    giveUp(key, `the shell exited with code ${exitCode}`)
    const tab = find(key)
    // A tab that's gone was closed by the user: nothing to show. A clean exit (typing
    // `exit`) closes the tab, like VS Code. Otherwise keep it so the user can see what
    // went wrong.
    if (tab && exitCode === 0) close(key)
    else if (tab) {
      Object.assign(tab, { status: 'exited', exitCode })
      output.onExit(exitCode)
    }
    if (info) tell(exitListeners, info, exitCode)
  }

  /** Type into a tab's shell. Text for a shell that's still starting is sent once it has. */
  function write(key: number, data: string) {
    const session = sessions.get(key)
    if (session) session.write(data).catch(() => {})
    else if (find(key)?.status === 'starting') pending.set(key, (pending.get(key) ?? '') + data)
  }

  function resize(key: number, cols: number, rows: number) {
    sessions.get(key)?.resize(cols, rows).catch(() => {})
  }

  /** Close a tab, killing its shell. Hides the panel when the last tab closes. */
  function close(key: number) {
    const i = tabs.value.findIndex((t) => t.key === key)
    if (i < 0) return
    tabs.value.splice(i, 1)
    // Still running: it's being killed, so there's no exit code to give.
    const info = started.get(key)
    giveUp(key, 'the terminal was closed')
    sessions.get(key)?.kill().catch(() => {})
    sessions.delete(key)
    if (activeKey.value === key) activeKey.value = (tabs.value[i] ?? tabs.value[i - 1])?.key ?? null
    if (!tabs.value.length) visible.value = false
    if (info) tell(exitListeners, info, null)
  }

  /**
   * Close every terminal (switching or closing the project folder), except those `keep`
   * says yes to: switching to a folder keeps the terminals already working in it (a new
   * worktree's Setup, say).
   */
  function closeAll(keep: (tab: TerminalTab) => boolean = () => false) {
    for (const t of [...tabs.value]) if (!keep(t)) close(t.key)
  }

  /** Show or hide the panel. Showing an empty panel opens a terminal in `cwd`. */
  function toggle(cwd: string) {
    if (visible.value) visible.value = false
    else if (tabs.value.length) visible.value = true
    else create(cwd)
  }

  return {
    tabs, activeKey, active, visible, runningCount, configure, create, start, write, resize, close, closeAll, toggle,
    isRunning, onDidStart, onDidExit, onDidOutput, running, whenStarted, addStartup, startupSummary,
  }
})
