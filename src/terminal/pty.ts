// Shells in pseudo-terminals, run by the main process (electron/src/pty.cjs). The terminal store
// uses this interface, so tests can swap in a fake.

import { host, openStream } from '../host'

export interface PtyHandlers {
  /** Raw output bytes. xterm.js decodes them, including UTF-8 split across chunks. */
  onData(bytes: Uint8Array): void
  /** The shell exited. Called once, after the last `onData`. */
  onExit(exitCode: number): void
}

export interface PtySession {
  readonly id: number
  /** The shell's process id, if the OS reported one. */
  readonly pid: number | null
  /** Short shell name for the tab title, e.g. "pwsh" or "zsh". */
  readonly shellName: string
  write(data: string): Promise<void>
  resize(cols: number, rows: number): Promise<void>
  /** Kill the shell. `onExit` still fires afterwards. */
  kill(): Promise<void>
}

export interface PtyOptions {
  cwd: string
  cols: number
  rows: number
  /** Full paths of plugins' startup scripts: PowerShell runs the .ps1 ones, other shells get the .sh ones. */
  startup?: string[]
  /** Environment variables to add to the shell's. */
  env?: Record<string, string>
}

export interface PtyHost {
  spawn(options: PtyOptions, handlers: PtyHandlers): Promise<PtySession>
}

export const hostPty: PtyHost = {
  async spawn({ cwd, cols, rows, startup = [], env = {} }, handlers) {
    // One stream per terminal: output arrives as bytes, then a single `{ exitCode }` object when
    // the shell exits (in that order). The page picks the stream's id and starts listening before
    // `pty.spawn`, so nothing the shell prints first is missed.
    const stream = openStream('pty', (message) => {
      // Output is bytes (a string where the pty library hands one over); the last message is `{ exitCode }`.
      if (typeof message === 'string') handlers.onData(new TextEncoder().encode(message))
      else if (message instanceof Uint8Array) handlers.onData(message)
      else {
        stream.close()
        handlers.onExit(message.exitCode)
      }
    })
    try {
      const { id, pid, shellName } = await host.pty.spawn({ cwd, cols, rows, startup: { scripts: startup, env }, stream: stream.id })
      return {
        id,
        pid,
        shellName,
        write: (data) => host.pty.write({ id, data }),
        resize: (cols, rows) => host.pty.resize({ id, cols, rows }),
        kill: () => host.pty.kill({ id }),
      }
    } catch (e) {
      stream.close()
      throw e
    }
  },
}
