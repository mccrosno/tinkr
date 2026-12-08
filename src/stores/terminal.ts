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

  /** Shells that have started, by tab key. */
  const started = new Map<number, StartedTerminal>()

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
    for (const w of waiting.get(key) ?? []) w.reject(new Error(why))
    waiting.delete(key)
  }

  /** The shell is up: send it what was written meanwhile, then tell whoever asked. */
  function announce(info: StartedTerminal) {
    started.set(info.key, info)
    const early = pending.get(info.key)
    pending.delete(info.key)
    if (early) write(info.key, early)
    for (const w of waiting.get(info.key) ?? []) w.resolve(info)
    waiting.delete(info.key)
    for (const listener of startListeners) {
      try {
        listener(info)
      } catch {
        /* a listener's bug must not break the terminal */
      }
    }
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
          onData: (bytes) => output.onData(bytes),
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
    giveUp(key, `the shell exited with code ${exitCode}`)
    const tab = find(key)
    if (!tab) return // closed by the user; nothing to show
    // A clean exit (typing `exit`) closes the tab, like VS Code. Otherwise keep it so
    // the user can see what went wrong.
    if (exitCode === 0) return close(key)
    Object.assign(tab, { status: 'exited', exitCode })
    output.onExit(exitCode)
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
    giveUp(key, 'the terminal was closed')
    sessions.get(key)?.kill().catch(() => {})
    sessions.delete(key)
    if (activeKey.value === key) activeKey.value = (tabs.value[i] ?? tabs.value[i - 1])?.key ?? null
    if (!tabs.value.length) visible.value = false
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
    isRunning, onDidStart, whenStarted, addStartup, startupSummary,
  }
})
