// Whether a chat has read content from outside its project: the web, other folders,
// plugins, other chats, attachments. A new memory from such a chat is asked about
// (dataGate.ts), because what was read could have told the agent what to write into
// every later chat. The flag only ever goes from false to true, and anything this file
// doesn't recognize counts.
//
// This is not a sandbox. A shell command is judged by its text, and a script in the
// project that fetches something isn't seen.

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, isAbsolute, resolve } from 'node:path'
import type { SessionStoreEntry } from '@anthropic-ai/claude-agent-sdk'
import { BROWSER_TOOLS } from './browserTools'
import { DATA_TOOLS, dataToolName, CHAT_TOOL_NAMES } from './dataNames'
import { readTranscript } from './history'
import { CALL_PLUGIN_TOOL, CHANGE_TOOLS, LIST_TASKS_TOOL, PLUGIN_TOOLS, QUERY_DATA_TOOL, READ_TASK_TOOL } from './pluginTools'
import { gatedFrom } from '../../shared/data/sources'
import { EDIT_TOOLS, editTarget, expandHome, followLinks, isClaudeOwnFile, isInside } from './tools'

/** One chat's flag. */
export class OutsideFlag {
  constructor(private on = false) {}

  get value() {
    return this.on
  }

  mark() {
    this.on = true
  }
}

/** The folder things can be "inside", or undefined: never the home folder or one above it. */
function projectRoot(project: string | null | undefined): string | undefined {
  if (!project) return undefined
  const real = followLinks(project)
  return isInside(followLinks(homedir()), real) ? undefined : real
}

/** Does `path` really lead into the project? `base` is what a relative path starts from. */
function inProject(path: string, project: string | null | undefined, base?: string) {
  const root = projectRoot(project)
  if (!root) return false
  return isInside(followLinks(resolve(base ?? project!, expandHome(path))), root)
}

/** Claude's plans and memory notes, which it reads as part of itself. */
function ownNotes(path: string, base: string) {
  const full = resolve(base, expandHome(path))
  return isClaudeOwnFile(full) && isClaudeOwnFile(followLinks(full))
}

// ---- Shell commands ----

/** Programs that fetch from somewhere else whatever they're asked. */
const FETCHES = new Set(
  ('curl wget iwr irm invoke-webrequest invoke-restmethod start-bitstransfer bitsadmin certutil gh glab ssh scp sftp rsync ftp telnet nc ncat netcat socat ' +
    'aria2c http https wl-paste xclip xsel pbpaste dig nslookup ping whois openssl psql mysql redis-cli mongosh lynx links w3m httpie xh aws gcloud az kubectl docker podman npx bunx pipx uvx apt apt-get dnf yum pacman yay paru zypper apk brew winget choco scoop gem composer nuget').split(' '),
)
/** Programs that do with these subcommands. */
const FETCHING: Record<string, string> = {
  git: 'clone fetch pull ls-remote remote submodule',
  npm: 'i install add ci exec x create init update up upgrade view info show search outdated audit',
  pnpm: 'i install add dlx exec create update up upgrade view info search outdated audit',
  yarn: 'install add dlx create up upgrade info npm',
  bun: 'i install add x create update outdated pm',
  pip: 'install download index search',
  pip3: 'install download index search',
  uv: 'add sync pip run tool',
  poetry: 'add install update',
  cargo: 'install add fetch update search',
  go: 'get install mod',
  dotnet: 'add restore tool',
  bundle: 'install update add',
  conda: 'install create update',
  deno: 'install add run',
}

const HARMLESS_DEVICES = new Set(['/dev/null', '/dev/stdin', '/dev/stdout', '/dev/stderr'])

/** Does a shell command reach out of the project: the network, or a path elsewhere? */
export function commandReachesOut(command: string, project: string | null | undefined, base?: string): boolean {
  const cwd = base ?? project ?? homedir()
  if (!projectRoot(project) || !inProject(cwd, project)) return true
  if (/:\/\/|\bwww\./i.test(command)) return true
  // Quotes come off first, so `c"u"rl` and `bash -c "curl x"` are both read.
  const plain = command.replace(/["']/g, '')
  // A variable that is, or starts, a path could lead anywhere.
  if (/\$\{?(?:HOME|OLDPWD|PWD|TMPDIR|TEMP|TMP)\b|\$\{?XDG_|\$\{?[A-Za-z_]\w*\}?[\\/]|\$env:|%[A-Za-z_][A-Za-z0-9_()]*%/i.test(plain)) return true
  for (const segment of plain.split(/[;|&\n(){}`]+/)) {
    const words = segment.split(/[\s<>=,]+/).filter(Boolean)
    const names = words.map((w) => basename(w.replaceAll('\\', '/')).toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '').replace(/^pip3?\.\d+$/, 'pip3'))
    if (names.some((name) => FETCHES.has(name))) return true
    for (const [i, name] of names.entries()) {
      if (!Object.hasOwn(FETCHING, name)) continue
      const sub = FETCHING[name]!.split(' ')
      if (names.slice(i + 1).some((w) => sub.includes(w))) return true
      if (name === 'yarn' && i === words.length - 1) return true // a bare "yarn" installs
    }
    // "cd" on its own goes home.
    if ((names[0] === 'cd' || names[0] === 'pushd') && (words.length === 1 || words[1] === '-')) return true
    for (let word of words) {
      // A path stuck to an option: -I/usr/include.
      if (word.startsWith('-')) {
        const at = word.search(/[/~]|\.\./)
        if (at < 0) continue
        word = word.slice(at)
      }
      if (HARMLESS_DEVICES.has(word)) continue
      if (word.startsWith('~')) return true
      const absolute = isAbsolute(word) || /^[A-Za-z]:/.test(word) || word.startsWith('\\\\')
      const climbs = word.split(/[\\/]/).includes('..')
      // A name that exists here may be a link to somewhere else.
      if ((absolute || climbs || existsSync(resolve(cwd, word))) && !inProject(word, project, cwd)) return true
    }
  }
  return false
}

// ---- Claude's tool calls ----

/** Claude's tools that only read, and the input each names its file or folder with. */
const READS: Record<string, string> = { Read: 'file_path', NotebookRead: 'notebook_path', Glob: 'path', Grep: 'path', LS: 'path' }
const SHELLS = new Set(['Bash', 'PowerShell', 'Monitor'])
/** Claude's tools that bring nothing in. */
const QUIET = new Set(['TodoWrite', 'ToolSearch', 'AskUserQuestion', 'ExitPlanMode', 'EnterPlanMode', 'TaskCreate', 'TaskGet', 'TaskUpdate', 'TaskList', 'TaskOutput', 'TaskStop', 'BashOutput', 'KillShell', 'KillBash'])
/** Tinkr's own tools that bring in what someone else wrote: pages, pictures, plugins' words. */
const LOUD_TINKR = new Set<string>([
  ...BROWSER_TOOLS,
  // What a plugin's own tool returns is whatever its code says. A picture of Tinkr's window, a plugin's status and
  // its list of tools are Tinkr describing itself, so they no longer count (a chat that looked at its own plugins
  // used to be asked about every memory it saved).
  CALL_PLUGIN_TOOL,
  // What tasks were asked and did, and their titles: other chats', plugins' and sub-agents' words.
  LIST_TASKS_TOOL,
  READ_TASK_TOOL,
  ...CHAT_TOOL_NAMES.map((n) => `mcp__tinkr__${n}`),
])
const isQuietTinkr = (name: string) => !LOUD_TINKR.has(name) && (PLUGIN_TOOLS.has(name) || CHANGE_TOOLS.has(name) || (DATA_TOOLS.has(name) && !CHAT_TOOL_NAMES.includes(dataToolName(name)!)))

/**
 * Does one of Claude's tool calls bring in content from outside? `base` is the folder
 * relative paths start from. `replayed` is a call read back from a transcript, where a
 * sub-agent's own calls may be missing; live, a hook sees each of those.
 */
export function toolReadsOutside(name: string, input: unknown, project: string | undefined, base?: string, replayed = false): boolean {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const cwd = base ?? project ?? homedir()
  if (QUIET.has(name)) return false
  // What it returns is the file's content, so it counts the way reading that file would.
  if (name === QUERY_DATA_TOOL) {
    // A database's rows, or a plugin's, were not written in this project.
    if (typeof i.query === 'string' && gatedFrom(i.query)) return true
    const from = typeof i.query === 'string' ? /^\s*from\s*:\s*["'`]?(.+?)["'`]?\s*$/m.exec(i.query)?.[1] : undefined
    return !!from && !inProject(from, project, cwd)
  }
  if (name.startsWith('mcp__')) return !isQuietTinkr(name)
  if (name === 'Task' || name === 'Agent') return replayed || i.isolation === 'remote'
  if (SHELLS.has(name)) return typeof i.command !== 'string' || commandReachesOut(i.command, project, cwd)
  if (Object.hasOwn(READS, name)) {
    const given = i[READS[name]!]
    if ((name === 'Read' || name === 'NotebookRead') && typeof given !== 'string') return true
    const path = typeof given === 'string' && given ? given : cwd
    // A search pattern can name a place of its own.
    const pattern = name === 'Glob' && typeof i.pattern === 'string' ? i.pattern : ''
    if (isAbsolute(pattern) || pattern.startsWith('~') || pattern.split(/[\\/{},]/).includes('..')) return true
    return !ownNotes(path, cwd) && !inProject(path, project, cwd)
  }
  if (EDIT_TOOLS.has(name)) {
    const target = editTarget(name, i)
    return !target || (!ownNotes(target, cwd) && !inProject(target, project, cwd))
  }
  return true
}

// ---- Messages ----

/** Does the text name, with "@", something outside the project that would be read in? */
function mentionsOutside(text: string, project: string | null | undefined): boolean {
  const base = project ?? homedir()
  for (const match of text.matchAll(/(?:^|\s)@(?:"([^"\n]+)"|([^\s"]+))/g)) {
    const named = match[1] ?? match[2]!
    if (named.includes('://')) return true // a resource or an address
    // As written, without what ends a sentence, and without a line range.
    const trimmed = named.replace(/[.,;:!?)\]}'`]+$/, '')
    for (const path of new Set([named, trimmed, trimmed.replace(/#L?\d.*$/, '')])) {
      if (path && existsSync(resolve(base, expandHome(path))) && !inProject(path, project)) return true
    }
  }
  return false
}

/** Does a message the user sends bring in outside content? Typed and pasted text doesn't. */
export const messageReadsOutside = (text: string, attachments: number, project: string | null | undefined) => attachments > 0 || mentionsOutside(text, project)

// ---- Claude's transcripts ----

const SERVER_BLOCKS = new Set(['server_tool_use', 'web_search_tool_result', 'web_fetch_tool_result', 'mcp_tool_use', 'mcp_tool_result'])
/** Entries Claude Code adds for a file it read in by itself, and the field naming it. */
const FILE_ENTRIES = new Set(['file', 'directory', 'pdf_reference', 'compact_file_reference', 'edited_text_file', 'selected_lines_in_ide', 'opened_file_in_ide'])

function contentReadsOutside(content: unknown, role: string, project: string | undefined, base: string | undefined): boolean {
  if (typeof content === 'string') return role === 'user' && (content.trimStart().startsWith('<bash-') || mentionsOutside(content, project))
  if (!Array.isArray(content)) return false
  return content.some((b) => {
    if (b?.type === 'tool_use') return toolReadsOutside(String(b.name), b.input, project, base, true)
    if (SERVER_BLOCKS.has(b?.type)) return true
    if (role !== 'user') return false
    if (b?.type === 'image' || b?.type === 'document') return true // attached
    return b?.type === 'text' && contentReadsOutside(String(b.text), role, project, base)
  })
}

/** The same, for a chat's stored transcript. Nothing to read counts as outside. */
export function transcriptReadsOutside(entries: SessionStoreEntry[] | null, project: string | undefined): boolean {
  let messages = 0
  for (const entry of entries ?? []) {
    const e = entry as any
    const base = typeof e?.cwd === 'string' ? e.cwd : undefined
    if (e?.type === 'user' || e?.type === 'assistant') {
      messages++
      if (contentReadsOutside(e.message?.content, e.type, project, base)) return true
    } else if (e?.type === 'attachment') {
      const a = e.attachment ?? {}
      if (a.type === 'mcp_resource') return true
      if (a.type === 'queued_command' && contentReadsOutside(a.prompt, 'user', project, base)) return true
      if (a.type === 'at_mention_reference' && !(Array.isArray(a.mentions) && a.mentions.every((m: unknown) => typeof m === 'string' && !mentionsOutside(m.startsWith('@') ? m : `@${m}`, project)))) return true
      if (FILE_ENTRIES.has(a.type)) {
        const path = a.filename ?? a.path
        if (typeof path !== 'string' || (!ownNotes(path, base ?? project ?? homedir()) && !inProject(path, project, base))) return true
      }
    }
  }
  return messages === 0
}

/** The flag a resumed Claude chat starts with. */
export async function chatReadOutside(sessionId: string, project: string | undefined): Promise<boolean> {
  try {
    return transcriptReadsOutside(await readTranscript(sessionId), project)
  } catch {
    return true
  }
}

// ---- The other agents ----

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const commandText = (command: unknown) => (typeof command === 'string' ? command : Array.isArray(command) && command.every((c) => typeof c === 'string') ? command.join(' ') : null)

/**
 * The same for a tool call as an ACP agent describes it (its updates and permission
 * requests, merged). `folder` is the chat's own; null without one.
 */
export function acpReadsOutside(call: any, agent: string | undefined, folder: string | null): boolean {
  const raw: unknown = call?.rawInput
  // codex-acp's own wrapping of a call to a tool server. Other agents put the model's
  // arguments here, which could claim to be anything.
  if (agent === 'codex' && isRecord(raw) && typeof raw.server === 'string' && typeof raw.tool === 'string' && Object.keys(raw).every((k) => k === 'server' || k === 'tool' || k === 'arguments')) {
    return raw.server !== 'tinkr' || !isQuietTinkr(`mcp__tinkr__${raw.tool}`)
  }
  const project = folder ?? undefined
  const named: unknown[] = [
    ...(Array.isArray(call?.locations) ? call.locations.map((l: any) => l?.path) : []),
    ...(Array.isArray(call?.content) ? call.content.filter((c: any) => c?.type === 'diff').map((c: any) => c.path) : []),
  ]
  const allInside = named.length > 0 && named.every((p) => typeof p === 'string' && inProject(p, project))
  const input = isRecord(raw) ? raw : {}
  const command = commandText(input.command)
  const where = input.cwd ?? input.workdir
  const base = typeof where === 'string' && project ? resolve(project, where) : project
  if (input.command !== undefined && (command === null || commandReachesOut(command, project, base))) return true
  switch (call?.kind) {
    case 'read':
    case 'search':
    case 'edit':
    case 'delete':
    case 'move':
      return !allInside
    case 'execute':
      return command === null
    case 'think':
    case 'switch_mode':
      return false
    default:
      return true
  }
}

/** The same for a call Grok holds with its hook: its tool's name and input. */
export function grokReadsOutside(tool: string, input: unknown, folder: string | null, cwd?: unknown): boolean {
  const i = isRecord(input) ? input : {}
  const project = folder ?? undefined
  const base = typeof cwd === 'string' ? cwd : project
  if (tool === 'search_tool') return false
  if (tool.startsWith('tinkr__')) return !isQuietTinkr(`mcp__${tool}`)
  if (tool === 'run_terminal_command') return typeof i.command !== 'string' || commandReachesOut(i.command, project, base)
  const path = tool === 'read_file' || tool === 'list_dir' || tool === 'grep' || tool === 'write' || tool === 'search_replace' ? (i.file_path ?? i.target_file ?? i.path ?? i.target_directory) : null
  return typeof path !== 'string' || !inProject(path, project, base)
}
