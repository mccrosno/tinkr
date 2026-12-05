// The agents reached over ACP: how each is installed, signed in to and started. All of
// them are the user's own installations; Tinkr bundles none.

import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { agentsDir } from './chatStore'
import type { Transport } from './connection'

export type AcpAgentId = 'codex' | 'opencode' | 'grok' | 'gemini'

export interface Env {
  platform: NodeJS.Platform
  home: string
  which: (cmd: string) => string | null
  exists: (path: string) => boolean
  /** Where a link really leads (null if it can't be followed). */
  real?: (path: string) => string | null
}

const followLink = (path: string) => {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

export const realEnv = (): Env => ({ platform: process.platform, home: homedir(), which: (c) => Bun.which(c), exists: existsSync, real: followLink })

export interface AcpAgent {
  id: AcpAgentId
  label: string
  /** The vendor's own install command on Windows. */
  install: string
  /** The same on Linux and macOS. */
  installUnix: string
  signIn: string
  /**
   * Settings for the agent's process that make it ask before changing anything. Neither
   * OpenCode nor Grok does by default, and ACP has no way to say so (SPEC.md "ACP probe").
   */
  askFirst?: Record<string, string>
  /**
   * Settings that stop it reading what the user wrote for Claude Code. OpenCode and Grok
   * otherwise send `~/.claude/CLAUDE.md` and Claude's skills to their model, and Grok also
   * looks through Claude's hooks, MCP servers and past chats (Cursor's too).
   */
  apart?: Record<string, string>
  /**
   * Whether a refusal from Tinkr is known to hold: the agent asks over ACP before it
   * changes anything, and doesn't go on when told no. Tried with a file write (SPEC.md
   * "ACP probe"). The app must not offer "Manual" as safe for an agent without it.
   */
  asksBeforeChanging: boolean
  /**
   * Whether every tool call that reads something is known to reach Tinkr (as a tool call
   * update or a permission request). While false, Tinkr can't tell what a chat has read,
   * so every new memory it saves is asked about. Set after checking the real program.
   */
  reportsAllTools: boolean
  /** Tinkr asks through the agent's app-registered hooks instead of ACP (see turn.ts). */
  grokHooks?: boolean
  /** Write whatever has to be on disk before it's started. */
  prepare?(env: Env): void
  /** The command that starts its ACP server, or null if it isn't installed. */
  command(env: Env): string[] | null
}

/** The command that installs `agent` on this system. */
export const installCommand = (agent: AcpAgent, platform: NodeJS.Platform) => (platform === 'win32' ? agent.install : agent.installUnix)

/**
 * The script an npm-installed command runs. On Windows `which` finds a `.cmd` shim,
 * which can't be started without a shell, so the file inside the package is used.
 */
export function npmFile(env: Env, command: string, file: string): string | null {
  const shim = env.which(command)
  if (!shim) return null
  const dir = dirname(shim)
  const path = env.platform === 'win32' ? join(dir, 'node_modules', file) : join(dir, '..', 'lib', 'node_modules', file)
  if (env.exists(path)) return path
  return env.platform === 'win32' ? null : npmFileFromLink(env, shim, file)
}

/**
 * Linux and macOS, where the command isn't next to npm's own lib folder (bun's global
 * folder, for one): the command is a link into the package, so follow it and find the
 * package's node_modules folder from where it leads.
 */
function npmFileFromLink(env: Env, shim: string, file: string): string | null {
  const target = env.real?.(shim)
  if (!target) return null
  // `file` starts with the package's name: "name", or "@scope/name" for a scoped one.
  const parts = file.split('/')
  const pkg = parts.slice(0, parts[0].startsWith('@') ? 2 : 1).join('/')
  const at = target.lastIndexOf(`/node_modules/${pkg}/`)
  if (at < 0) return null
  const path = join(target.slice(0, at), 'node_modules', file)
  return env.exists(path) ? path : null
}

/**
 * Antigravity only asks before writing in the project when its permission setting is
 * "strict", and takes that from a settings file. So Tinkr gives it a folder of its own,
 * leaving the user's `~/.gemini` alone. (The sign-in carries over; chats don't.)
 */
const geminiDir = (env: Env) => join(agentsDir(env.home), 'gemini')

export const ACP_AGENTS: Record<AcpAgentId, AcpAgent> = {
  codex: {
    id: 'codex',
    label: 'Codex',
    install: 'npm install -g @openai/codex @agentclientprotocol/codex-acp',
    installUnix: 'npm install -g @openai/codex @agentclientprotocol/codex-acp',
    signIn: 'codex login',
    asksBeforeChanging: true,
    reportsAllTools: false,
    command(env) {
      const script = npmFile(env, 'codex-acp', '@agentclientprotocol/codex-acp/dist/index.js')
      const node = env.which('node')
      return script && node ? [node, script] : null
    },
  },
  opencode: {
    id: 'opencode',
    label: 'OpenCode',
    install: 'npm install -g @opencode/cli',
    installUnix: 'npm install -g @opencode/cli',
    signIn: 'opencode auth login',
    askFirst: { OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission: { '*': 'ask' } }) },
    apart: { OPENCODE_DISABLE_CLAUDE_CODE: '1' },
    asksBeforeChanging: true,
    reportsAllTools: false,
    command(env) {
      const binary = npmFile(env, 'opencode', '@opencode/cli/bin/opencode.exe')
      return binary ? [binary, 'acp'] : null
    },
  },
  grok: {
    id: 'grok',
    label: 'Grok',
    install: 'irm https://x.ai/cli/install.ps1 | iex',
    installUnix: 'curl -fsSL https://x.ai/cli/install.sh | bash',
    signIn: 'grok login',
    // Grok resolves its own permission prompts without sending ACP's request. Tinkr
    // holds its tool calls with hooks instead (`grokHooks` in turn.ts).
    grokHooks: true,
    apart: Object.fromEntries(
      ['CLAUDE', 'CURSOR'].flatMap((tool) => ['AGENTS', 'HOOKS', 'MCPS', 'RULES', 'SESSIONS', 'SKILLS'].map((what) => [`GROK_${tool}_${what}_ENABLED`, 'false'])),
    ),
    asksBeforeChanging: true,
    reportsAllTools: false,
    command(env) {
      const exe = env.platform === 'win32' ? 'grok.exe' : 'grok'
      // The installer adds its folder to PATH, which an app already running hasn't seen.
      const binary = env.which('grok') ?? join(env.home, '.grok', 'bin', exe)
      return env.exists(binary) ? [binary, 'agent', 'stdio'] : null
    },
  },
  // Google's Antigravity CLI: Gemini CLI stopped serving personal accounts on 2026-06-18.
  gemini: {
    id: 'gemini',
    label: 'Gemini',
    install: 'irm https://antigravity.google/cli/install.ps1 | iex',
    installUnix: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    signIn: 'agy acp --login',
    asksBeforeChanging: true,
    reportsAllTools: false,
    prepare(env) {
      const dir = join(geminiDir(env), 'antigravity-cli')
      mkdirSync(dir, { recursive: true })
      // Written every time, so a changed or looser file doesn't stay.
      writeFileSync(join(dir, 'settings.json'), JSON.stringify({ toolPermission: 'strict' }, null, 2) + '\n')
    },
    command(env) {
      // Its installer doesn't always add the folder to PATH.
      const binary = env.which('agy') ?? (env.platform === 'win32' ? join(env.home, 'AppData', 'Local', 'agy', 'bin', 'agy.exe') : join(env.home, '.local', 'bin', 'agy'))
      return env.exists(binary) ? [binary, 'acp', '--gemini-dir', geminiDir(env)] : null
    },
  },
}

export function spawnAgent(command: string[], cwd: string, env: Record<string, string> = {}): Transport {
  const proc = Bun.spawn(command, { cwd, env: { ...process.env, ...env }, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
  const decoder = new TextDecoder()
  return {
    write(line) {
      proc.stdin.write(line)
      proc.stdin.flush()
    },
    output: (async function* () {
      for await (const chunk of proc.stdout) yield decoder.decode(chunk, { stream: true })
    })(),
    kill: () => proc.kill(),
  }
}
