// The Account page's work: who is signed in, signing in and logging out. All of it is
// Claude Code's own `claude auth` commands. Tinkr builds no sign-in of its own and never
// reads the credentials; the browser and the CLI do that between them.

import type { AccountDetails } from '../../shared/protocol'

/** A running `claude` command, as much of it as is needed here (tests fake it). */
export interface CliProcess {
  /** Everything it writes, stdout and stderr together, as it arrives. */
  output: AsyncIterable<string>
  write(text: string): void
  exited: Promise<number>
  kill(): void
}

export type Spawn = (path: string, args: string[]) => CliProcess

/** Long enough to sign in with SSO and a second factor. */
const LOGIN_TIMEOUT_MS = 10 * 60_000
const COMMAND_TIMEOUT_MS = 30_000

export const spawnCli: Spawn = (path, args) => {
  const proc = Bun.spawn([path, ...args], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
  // Both streams into one, in the order the chunks arrive.
  const output = new ReadableStream<string>({
    async start(controller) {
      await Promise.allSettled(
        [proc.stdout, proc.stderr].map(async (stream) => {
          const decoder = new TextDecoder()
          for await (const chunk of stream) controller.enqueue(decoder.decode(chunk, { stream: true }))
        }),
      )
      controller.close()
    },
  })
  return {
    output,
    write: (text) => {
      proc.stdin.write(text)
      proc.stdin.flush()
    },
    exited: proc.exited,
    kill: () => proc.kill(),
  }
}

/** Run a command to its end and return what it wrote. */
async function run(spawn: Spawn, path: string, args: string[]) {
  const proc = spawn(path, args)
  const timeout = setTimeout(() => proc.kill(), COMMAND_TIMEOUT_MS)
  try {
    let text = ''
    for await (const chunk of proc.output) text += chunk
    return { text, code: await proc.exited }
  } finally {
    clearTimeout(timeout)
  }
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)

/** Read the answer of `claude auth status --json`. */
export function parseStatus(output: string, apiKeyInEnv: boolean): AccountDetails {
  let data: Record<string, unknown>
  try {
    data = JSON.parse(output.slice(output.indexOf('{'), output.lastIndexOf('}') + 1)) as Record<string, unknown>
  } catch {
    throw new Error(`Claude Code didn't say who is signed in: ${output.trim().slice(0, 300) || 'no output'}`)
  }
  return {
    loggedIn: data.loggedIn === true,
    email: str(data.email),
    organization: str(data.orgName),
    plan: str(data.subscriptionType),
    expiresAt: str(data.loginExpiresAt),
    apiKeyInEnv,
  }
}

export async function readDetails(cliPath: string, spawn: Spawn = spawnCli, env = process.env): Promise<AccountDetails> {
  // Signed out may be an error exit; the JSON is what counts.
  const { text } = await run(spawn, cliPath, ['auth', 'status', '--json'])
  return parseStatus(text, !!env.ANTHROPIC_API_KEY)
}

export async function logOut(cliPath: string, spawn: Spawn = spawnCli) {
  const { text, code } = await run(spawn, cliPath, ['auth', 'logout'])
  if (code !== 0) throw new Error(text.trim() || `logging out failed (exit code ${code})`)
}

/** The sign-in link in the CLI's output, once the whole of it has arrived. */
export function findUrl(output: string): string | null {
  // Terminal color codes would otherwise end up inside the link.
  const plain = output.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
  return plain.match(/https:\/\/[^\s"'<>\x1b]+(?=\s)/)?.[0] ?? null
}

/** One `claude auth login` at a time. */
export class Login {
  private current: { id: string; proc: CliProcess; cancelled: boolean } | null = null

  constructor(private spawn: Spawn = spawnCli) {}

  /** Resolves once signed in; `onUrl` gets the link, in case no browser opened. */
  async start(id: string, cliPath: string, email: string | undefined, onUrl: (url: string) => void) {
    if (this.current) throw new Error('A sign-in is already waiting.')
    // An "email" that starts with "-" must not be read as an option.
    const args = ['auth', 'login', '--claudeai', ...(email && !email.startsWith('-') ? ['--email', email] : [])]
    const run = { id, proc: this.spawn(cliPath, args), cancelled: false }
    this.current = run
    const timeout = setTimeout(() => this.cancel(id), LOGIN_TIMEOUT_MS)
    try {
      let output = ''
      let told = false
      for await (const chunk of run.proc.output) {
        output += chunk
        const url = told ? null : findUrl(output)
        if (url) {
          told = true
          onUrl(url)
        }
      }
      const code = await run.proc.exited
      if (run.cancelled) throw new Error('Sign-in cancelled.')
      if (code !== 0) throw new Error(output.trim().slice(-500) || `sign-in failed (exit code ${code})`)
    } finally {
      clearTimeout(timeout)
      this.current = null
    }
  }

  /** The code the browser shows when it can't hand it back by itself. */
  code(id: string, code: string) {
    if (this.current?.id === id) this.current.proc.write(`${code.trim()}\n`)
  }

  /** Stop the waiting sign-in: this one, or with no id whichever there is. */
  cancel(id?: string) {
    if (!this.current || (id !== undefined && this.current.id !== id)) return
    this.current.cancelled = true
    this.current.proc.kill()
  }
}
