// What a debug adapter's `runInTerminal` request turns into: one line to type into the user's shell, so the program runs in a terminal tab
// the user can type into (`input()`, a prompt) and the adapter's launcher still finds the debugger. No part of it is trusted as shell text:
// every word is quoted for the shell that was started, and environment variables are set the way that shell does it.

import { quoteFor, type ShellFamily } from '../app/runFile'
import type { RunInTerminalArguments } from './session'

/** A variable name a shell can set without quoting it (the adapter's own are `PYTHONPATH`, `NODE_OPTIONS`...). */
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * The line to type, or an Error saying which word the shell can't take safely. `args[0]` is the program.
 * A `null` in `env` means the variable is removed for this run.
 */
export function terminalCommand(family: ShellFamily, request: Pick<RunInTerminalArguments, 'args' | 'env'>): string | Error {
  const args = request.args ?? []
  if (!args.length) return new Error('The debugger asked for a program to run but named none.')
  const words: string[] = []
  for (const arg of args) {
    const quoted = quoteFor(family, String(arg))
    if (quoted === null) return new Error(`An argument has characters that ${family === 'cmd' ? 'cmd' : 'the shell'} can't take safely: ${String(arg).slice(0, 60)}`)
    words.push(quoted)
  }
  const env = Object.entries(request.env ?? {})
  for (const [name] of env) if (!NAME.test(name)) return new Error(`"${name}" isn't a name an environment variable can have.`)

  const sets: string[] = []
  for (const [name, value] of env) {
    if (value === null) {
      sets.push(family === 'powershell' ? `Remove-Item Env:${name} -ErrorAction SilentlyContinue` : family === 'cmd' ? `set "${name}="` : `unset ${name}`)
      continue
    }
    const quoted = quoteFor(family, String(value))
    if (quoted === null) return new Error(`The value of ${name} has characters that the shell can't take safely.`)
    // cmd reads `set X=a&b` as two commands, so the whole assignment goes in quotes (`quoted` is `"value"`; the quotes move to enclose the name).
    sets.push(family === 'powershell' ? `$env:${name}=${quoted}` : family === 'cmd' ? `set "${name}=${quoted.slice(1, -1)}"` : `export ${name}=${quoted}`)
  }

  // The first word is a command: PowerShell needs `&` to run a quoted one.
  const run = family === 'powershell' ? `& ${words.join(' ')}` : words.join(' ')
  // PowerShell and the POSIX shells take `;` between commands; cmd needs `&&`.
  return [...sets, run].join(family === 'cmd' ? ' && ' : '; ')
}
