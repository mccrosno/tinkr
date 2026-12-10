// What the user has allowed "for this chat", whichever agent it is. Tinkr remembers it and
// answers each later request "allow once", so an agent's own "don't ask again" answers (some
// of which are written to disk for good) are never used. Kept in memory: a grant ends when
// Tinkr's sidecar does, and the user can see each one and take it back at any time.
//
// For what an agent does itself, only two things can be granted, both narrow:
//   - one exact command, in one exact folder;
//   - changing files inside the chat's folder.
// A request that carries anything else (network access, extra permissions, a file moved,
// a diff too large to be shown) is never covered, and is asked about as before.
//
// Each agent describes a request its own way, so each has a small reader here, written from
// requests the real programs sent (SPEC.md "Reusable approvals"). An agent whose requests
// haven't been seen gets no reader, and so no offer. Tinkr's own tools (tinkrGate.ts) keep
// their "for this chat" answers here too, as `tinkr` grants.

import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import type { ChatGrant } from '../../shared/protocol'
import type { AgentId } from '../../shared/agents'

export type Candidate =
  | { kind: 'command'; command: string; cwd: string }
  | { kind: 'edits'; folder: string }
  /** Something Tinkr itself asks about; `key` says exactly what is covered. */
  | { kind: 'tinkr'; key: string; label: string }

export interface PathEnv {
  platform: NodeJS.Platform
  home: string
  exists: (path: string) => boolean
  /** The path with links and junctions followed. */
  real: (path: string) => string
}

export const realPathEnv = (): PathEnv => ({ platform: process.platform, home: homedir(), exists: existsSync, real: realpathSync.native })

/**
 * Folders whose contents decide what runs later, or what an agent may do without asking.
 * A change in one is always asked about, wherever it is.
 */
const PROTECTED = new Set(['.git', '.codex', '.agents', '.claude', '.tinkr', '.vscode', '.husky', '.github'])

/** Option ids only Codex's command and file approvals offer; its tool approvals use others. */
const CODEX_OPTIONS = new Set(['allow_once', 'allow_for_session', 'accept_execpolicy_amendment', 'decline', 'cancel'])

function paths(env: PathEnv) {
  const path = env.platform === 'win32' ? win32 : posix
  const fold = (p: string) => (env.platform === 'win32' ? p.toLowerCase() : p)
  /** `p` relative to `dir`, or null if it isn't inside it. Empty for the folder itself. */
  const within = (dir: string, p: string) => {
    const rel = path.relative(fold(dir), fold(p))
    return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) ? null : rel
  }
  /** Links followed, for as much of the path as exists. */
  const resolve = (p: string) => {
    let at = path.resolve(p)
    const rest: string[] = []
    while (!env.exists(at) && path.dirname(at) !== at) {
      rest.unshift(path.basename(at))
      at = path.dirname(at)
    }
    return path.join(env.real(at), ...rest)
  }
  return { path, within, resolve }
}

/** The folder edits may be granted for, or null: never the home folder, anything above it, or a settings folder. */
export function grantableFolder(folder: string | null, env: PathEnv = realPathEnv()): string | null {
  if (!folder) return null
  const { path, within, resolve } = paths(env)
  if (!path.isAbsolute(folder)) return null
  try {
    const real = resolve(folder)
    const home = resolve(env.home)
    if (path.dirname(real) === real || within(real, home) !== null) return null
    if (within(resolve(path.join(env.home, '.config')), real) !== null) return null
    if (real.split(path.sep).some((part) => PROTECTED.has(part.toLowerCase()))) return null
    return path.resolve(folder)
  } catch {
    return null
  }
}

function editsAreInside(folder: string, files: string[], env: PathEnv): boolean {
  const { path, within, resolve } = paths(env)
  try {
    const root = resolve(folder)
    return files.every((file) => {
      if (!path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) return false
      const rel = within(root, resolve(file))
      // Windows drops trailing dots and spaces from a name, so ".git." is ".git".
      return !!rel && !rel.split(path.sep).some((part) => PROTECTED.has(part.toLowerCase().replace(/[. ]+$/, '')) || part.includes(':'))
    })
  } catch {
    return false
  }
}

const onlyKeys = (input: unknown, allowed: readonly string[]): input is Record<string, unknown> =>
  !!input && typeof input === 'object' && Object.keys(input).every((k) => allowed.includes(k))

/** One exact command in one folder. */
export function commandCandidate(command: unknown, cwd: unknown): Candidate | null {
  if (typeof command !== 'string' || !command.trim() || typeof cwd !== 'string' || !cwd) return null
  return { kind: 'command', command, cwd }
}

/** Changing `files` inside the chat's folder, or null if any of them is somewhere else. */
export function editsCandidate(folder: string | null, files: string[], env: PathEnv = realPathEnv()): Candidate | null {
  const root = grantableFolder(folder, env)
  if (!root || !files.length) return null
  return editsAreInside(root, files, env) ? { kind: 'edits', folder: root } : null
}

/** "Files in any folder": every file but the sensitive ones (`coveredAnywhere`). Never commands. */
export const anywhereGrant = { kind: 'tinkr', key: 'edits:anywhere', label: 'Use files in any folder (not settings or sensitive ones)' } as const

/** "For this chat" for writing card templates, and running what this chat wrote. */
export const cardsGrant = { kind: 'tinkr', key: 'edits:cards', label: 'Write card templates and run them' } as const

/** "For this chat" for one plugin's files, the same for every agent. */
export const pluginGrant = (plugin: string | null | undefined) =>
  ({ kind: 'tinkr', key: `edits:plugin:${plugin ?? ''}`, label: plugin ? `Change the plugin ${plugin}` : "Change files in Tinkr's plugins folder" }) as const

/** The files an edit names, if they agree with the diffs it shows. */
export function editedFiles(asked: any, call: any): string[] | null {
  const named: string[] = (asked?.locations ?? []).map((l: any) => String(l?.path ?? ''))
  const changed: string[] = (call.content ?? []).filter((c: any) => c?.type === 'diff').map((c: any) => String(c.path ?? ''))
  // A moved file's destination is only in its diff, and a diff too large to send is
  // missing, so its destination wouldn't be known.
  // One agent writes a Windows path with either slash, even in one request.
  const same = (p: string) => (/^[a-z]:/i.test(p) ? p.split(win32.sep).join('/').toLowerCase() : p)
  const a = new Set(named.map(same))
  const b = new Set(changed.map(same))
  if (!a.size || a.size !== b.size || [...a].some((p) => !b.has(p))) return null
  return named
}

/**
 * The one file of an OpenCode write or edit that shows no diff yet: it asks that way about
 * a file outside the folder, before asking again with the change. Those tools move nothing.
 */
export function openCodeTarget(asked: any): string[] | null {
  const path = asked?.rawInput?.filePath ?? asked?.rawInput?.path
  const named: unknown[] = (asked?.locations ?? []).map((l: any) => l?.path)
  if ((asked?.name !== 'write' && asked?.name !== 'edit') || typeof path !== 'string') return null
  return named.length === 1 && named[0] === path ? [path] : null
}

/**
 * What an ACP permission request could be granted as, or null if it can only be allowed
 * once. `asked` is the request's own tool call; `call` is that merged with what the agent
 * said about the call earlier (a file change's diffs can arrive that way).
 */
export function candidateFor(
  agent: AgentId,
  asked: any,
  call: any,
  options: any[],
  folder: string | null,
  env: PathEnv = realPathEnv(),
): Candidate | null {
  if (!options.some((o) => o?.kind === 'allow_once')) return null
  if (agent === 'codex') {
    if (!options.every((o) => CODEX_OPTIONS.has(String(o?.optionId)))) return null
    if (call?.kind === 'execute') {
      // Network access and extra permissions add keys to the input, or text to the request.
      const input = asked?.rawInput
      if (!onlyKeys(input, ['command', 'cwd']) || asked.content?.length) return null
      return commandCandidate(input.command, input.cwd)
    }
    if (call?.kind !== 'edit' || asked?.rawInput) return null
    const files = editedFiles(asked, call)
    return files && editsCandidate(folder, files, env)
  }
  if (agent === 'opencode') {
    const input = asked?.rawInput
    if (asked?.name === 'shell' && call?.kind === 'execute') {
      if (!onlyKeys(input, ['command', 'cwd', 'workdir', 'timeout', 'description'])) return null
      // It names the folder as `cwd` or `workdir`, and not at all for the chat's own.
      const where = input.cwd ?? input.workdir ?? folder
      return commandCandidate(input.command, typeof where === 'string' && folder ? paths(env).path.resolve(folder, where) : where)
    }
    if ((asked?.name !== 'write' && asked?.name !== 'edit') || call?.kind !== 'edit') return null
    const files = editedFiles(asked, call)
    return files && editsCandidate(folder, files, env)
  }
  // Grok asks through its hooks (`hookCandidate`). Gemini's requests haven't been seen.
  return null
}

/** The same for a call Grok holds with its hook: its tool's name and input. */
export function hookCandidate(
  tool: string,
  input: unknown,
  { cwd, folder, truncated }: { cwd: unknown; folder: string | null; truncated?: unknown },
  env: PathEnv = realPathEnv(),
): Candidate | null {
  // What wasn't all sent can't be matched.
  if (truncated) return null
  if (tool === 'run_terminal_command') {
    return onlyKeys(input, ['command', 'description', 'block_until_ms']) ? commandCandidate(input.command, cwd) : null
  }
  const keys = tool === 'write' ? ['file_path', 'content'] : tool === 'search_replace' ? ['file_path', 'old_string', 'new_string', 'replace_all'] : null
  if (!keys || !onlyKeys(input, keys) || typeof input.file_path !== 'string' || !folder) return null
  return editsCandidate(folder, [paths(env).path.resolve(folder, input.file_path)], env)
}

/** The same for Claude's shell tools. Its file edits have their own "for this chat" (agent.ts). */
export function claudeCandidate(tool: string, input: unknown, cwd: string): Candidate | null {
  if (tool !== 'Bash' && tool !== 'PowerShell') return null
  // Anything more, such as leaving the sandbox, is asked about each time.
  if (!onlyKeys(input, ['command', 'description', 'timeout', 'run_in_background'])) return null
  return commandCandidate(input.command, cwd)
}

const keyOf = (c: Candidate) => (c.kind === 'command' ? JSON.stringify(['command', c.cwd, c.command]) : c.kind === 'edits' ? JSON.stringify(['edits', c.folder]) : c.key)

const describe = (g: Candidate) => (g.kind === 'command' ? `Run ${g.command} in ${g.cwd}` : g.kind === 'edits' ? `Change files in ${g.folder}` : g.label)

export class Grants {
  private bySession = new Map<string, { id: string; grant: Candidate }[]>()
  private next = 0

  constructor(private changed: (sessionId: string, grants: ChatGrant[]) => void = () => {}) {}

  has(sessionId: string, candidate: Candidate | string): boolean {
    const key = typeof candidate === 'string' ? candidate : keyOf(candidate)
    return !!this.bySession.get(sessionId)?.some((g) => keyOf(g.grant) === key)
  }

  add(sessionId: string, candidate: Candidate) {
    if (this.has(sessionId, candidate)) return
    this.bySession.set(sessionId, [...(this.bySession.get(sessionId) ?? []), { id: `g${++this.next}`, grant: candidate }])
    this.report(sessionId)
  }

  /** The keys of a chat's `tinkr` grants. */
  keys(sessionId: string): string[] {
    return (this.bySession.get(sessionId) ?? []).map((g) => keyOf(g.grant))
  }

  /** Take one grant back, or all of a chat's. */
  revoke(sessionId: string, id?: string) {
    const left = id === undefined ? [] : (this.bySession.get(sessionId) ?? []).filter((g) => g.id !== id)
    if (left.length) this.bySession.set(sessionId, left)
    else this.bySession.delete(sessionId)
    this.report(sessionId)
  }

  list(sessionId: string): ChatGrant[] {
    return (this.bySession.get(sessionId) ?? []).map((g) => ({ id: g.id, label: describe(g.grant) }))
  }

  private report(sessionId: string) {
    // A chat that has no id yet has nothing on screen to list them under.
    if (sessionId) this.changed(sessionId, this.list(sessionId))
  }
}

/** What the permission card says "Allow for this chat" would cover. */
export function offerFor(candidate: Candidate): { label: string; note: string } | undefined {
  if (candidate.kind === 'tinkr') return undefined
  return candidate.kind === 'command'
    ? { label: 'Allow this command for this chat', note: `Only this exact command, in ${candidate.cwd}. Whatever it runs, including files the agent has changed, runs without asking again.` }
    : { label: 'Allow edits in this folder for this chat', note: `Adding, changing and deleting files in ${candidate.folder}. Settings folders such as .git are still asked about.` }
}
