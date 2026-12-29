// Helpers for Claude's tool calls: which tools edit files, whether a path is inside the
// project or the plugins folder, short labels for the UI, and the permission policy.
// Pure functions (plus one file read), so they're unit-tested without running Claude.

import { lstatSync, readlinkSync, realpathSync } from 'node:fs'
import { lstat, readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import type { PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'
import { GUARDED_SETTINGS, type AppChange, PluginToolCheck, type OutsideEdit, type PluginEdit, type Question } from '../../shared/protocol'
import { CHANGE_TOOLS, CALL_PLUGIN_TOOL, LAYOUT_TOOL, POINTER_TOOL, PLUGIN_TOOLS, READ_TASK_TOOL,RENAME_CHAT_TOOL, HAND_OFF_TOOL, RUN_COMMAND_TOOL, MOVE_CHAT_TOOL, MESSAGE_CHAT_TOOL, DELETE_CHAT_TOOL, CHANGE_PROJECT_TOOL, CHANGE_SCHEDULE_TOOL, CHANGE_CHAT_TOOL, OPEN_FILE_TOOL, EXPORT_TOOL, START_CHAT_TOOL, RECORD_LIMITS, RECORD_TOOL, SCREENSHOT_TOOL, SET_PLUGIN_TOOL, QUERY_DATA_TOOL, SHOW_TOOL } from './pluginTools'
import { BROWSER_OPEN_TOOL, BROWSER_TOOLS } from './browserTools'
import { chatProjectsDir, configDir, memoryDir } from './configDir'
import { AGENT_IDS } from '../../shared/agents'
import { CARD_FILES, CARDS_FOLDER } from '../../shared/cardTemplates'
import { RISKY_PROJECT_OPS, type ProjectOp } from '../../shared/chatProject'
import { RISKY_SCHEDULE_OPS, type ScheduleOp } from '../../shared/scheduleTool'
import { chatsToStart, followUpTitles } from '../../shared/startChat'
import { FREE_DATA_TOOLS, GATED_DATA_TOOLS, dataToolName } from './dataNames'

/** Tools that write files. Their edits are allowed inside the project and reviewed afterwards. */
export const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

/** The tool Claude presents its plan with in plan mode. */
export const PLAN_TOOL = 'ExitPlanMode'

/** The tool Claude asks the user multiple-choice questions with. */
export const QUESTION_TOOL = 'AskUserQuestion'

/** Same limit as the editor: bigger files aren't diffed. */
export const MAX_BASELINE_BYTES = 2 * 1024 * 1024

/** The file an edit tool targets, or null if this isn't an edit tool (or has no path). */
export function editTarget(toolName: string, input: unknown): string | null {
  if (!EDIT_TOOLS.has(toolName) || !input || typeof input !== 'object') return null
  const i = input as { file_path?: unknown; notebook_path?: unknown }
  const p = i.file_path ?? i.notebook_path
  return typeof p === 'string' && p ? p : null
}

/** Is `path` inside `root` (or `root` itself)? Case-insensitive on Windows. */
export function isInside(path: string, root: string, windows = process.platform === 'win32') {
  const norm = (p: string) => (windows ? resolve(p).toLowerCase() : resolve(p))
  const rel = relative(norm(root), norm(path))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/** "~" and "~/x" as the home folder, the way Claude Code reads them. */
export const expandHome = (path: string) => (path === '~' || /^~[\\/]/.test(path) ? join(homedir(), path.slice(1)) : path)

/**
 * Where an absolute path really leads, links followed one part at a time (so ".." after a
 * link climbs from where the link goes, as the system does). The end needn't exist.
 */
export function followLinks(path: string): string {
  const { root } = parse(path)
  const split = (p: string) => p.split(process.platform === 'win32' ? /[\\/]+/ : /\/+/).filter(Boolean)
  const rest = split(path.slice(root.length))
  let at = root || sep
  let hops = 0
  while (rest.length) {
    const part = rest.shift()!
    if (part === '.') continue
    if (part === '..') {
      at = dirname(at)
      continue
    }
    const next = join(at, part)
    try {
      if (lstatSync(next).isSymbolicLink() && ++hops <= 40) {
        // Windows can give a link's target in its long form, which wouldn't compare.
        const to = readlinkSync(next).replace(/^\\\\\?\\(?=[a-z]:)/i, '')
        const start = parse(to).root
        if (start) at = start
        rest.unshift(...split(to.slice(start.length)))
        continue
      }
    } catch {
      // not there (yet)
    }
    at = next
  }
  // The system's own spelling (case, short names). A file that isn't there yet takes it
  // from the nearest folder that is, so it still compares as inside that folder.
  const missing: string[] = []
  for (let found = at; ; found = dirname(found)) {
    try {
      return join(realpathSync.native(found), ...missing)
    } catch {
      if (dirname(found) === found) return at
      missing.unshift(basename(found))
    }
  }
}

/** Is an edit of `target` inside `folder`, however the path is written? `base` is the chat's folder. */
function inTinkrFolder(target: string, base: string, folder: string, platform: NodeJS.Platform) {
  const anyCase = platform === 'win32' || platform === 'darwin'
  // Windows drops trailing dots and spaces from a name, and ":" names a stream of a file.
  const tidy = (p: string) =>
    platform === 'win32' ? p.split(sep).map((part, i) => (i === 0 || part === '..' || part === '.' ? part : part.split(':')[0]!.replace(/[. ]+$/, ''))).join(sep) : p
  const expanded = expandHome(target)
  const written = isAbsolute(expanded) ? expanded : `${base}${sep}${expanded}`
  const named = tidy(resolve(written))
  const targets = [named, followLinks(named), followLinks(tidy(written))]
  const roots = [resolve(folder), followLinks(resolve(folder))]
  return targets.some((path) => roots.some((root) => isInside(path, root, anyCase)))
}

/** Is an edit of `target` one of Tinkr's shared memory files (chat projects' included)? `base` is the chat's folder. */
export function inSharedMemory(target: string, base: string, pluginsDir?: string, platform: NodeJS.Platform = process.platform) {
  return inTinkrFolder(target, base, memoryDir(configDir(pluginsDir)), platform)
}

/** Is an edit of `target` in the folder where the app keeps chat projects' added files? */
export function inChatProjectFiles(target: string, base: string, pluginsDir?: string, platform: NodeJS.Platform = process.platform) {
  return inTinkrFolder(target, base, chatProjectsDir(configDir(pluginsDir)), platform)
}

/** Theme plugins live in folders beside the plugins folder. */
const themesFolder = (pluginsDir: string) => join(dirname(pluginsDir), 'themes')

/** Is a file in the plugins or themes folder part of a ".git" folder (or a ".git" file)? */
function inGitData(path: string, pluginsDir: string) {
  return relative(resolve(pluginsDir), resolve(path)).split(sep).some((part) => part.toLowerCase() === '.git')
}

/**
 * Which plugin a file in the plugins folder belongs to. `plugin` is null for a file
 * that isn't in a plugin: the folder's own CLAUDE.md, or anything under ".claude".
 */
export function pluginOf(path: string, pluginsDir: string): PluginEdit {
  const [first, ...rest] = relative(resolve(pluginsDir), resolve(path)).split(sep)
  return { plugin: rest.length && !first.startsWith('.') ? first : null }
}

/** Show paths relative to the project when they're inside it. */
function shortPath(p: string, cwd: string | undefined) {
  if (cwd && isInside(p, cwd)) return relative(cwd, p).replaceAll('\\', '/') || '.'
  return p
}

const clip = (s: string, n = 160) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** A short label for a tool call, shown next to the tool name in the chat. */
export function describeTool(name: string, input: unknown, cwd?: string): string {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const str = (k: string) => (typeof i[k] === 'string' ? (i[k] as string) : '')
  const target = editTarget(name, input) ?? (name === 'Read' ? str('file_path') : '')
  if (target) return shortPath(target, cwd)
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return clip(str('command').split('\n')[0])
    case 'Glob':
    case 'Grep':
      return clip(str('pattern'))
    case 'WebFetch':
      return clip(str('url'))
    case 'WebSearch':
      return clip(str('query'))
    case 'Task':
    case 'Agent':
      return clip(str('description'))
    case QUESTION_TOOL:
      return clip(toQuestions(i)[0]?.question ?? '')
    case SCREENSHOT_TOOL:
    case RECORD_TOOL:
      return str('panel') ? `${str('panel')} panel` : "Tinkr's window"
    case BROWSER_OPEN_TOOL:
      return clip(str('url'))
    case QUERY_DATA_TOOL:
      return clip(/^\s*from\s*:\s*(.+)$/m.exec(str('query'))?.[1]?.trim() ?? 'typed rows')
    case SHOW_TOOL:
      return clip(str('image_path') || str('html_path') || str('title') || 'a page')
    case CALL_PLUGIN_TOOL:
      return clip(`${str('plugin')}: ${str('tool')}`)
    case READ_TASK_TOOL:
      return clip(str('id'))
    default:
      if (dataToolName(name)) return clip(describeData(dataToolName(name)!, str, i))
      if (CHANGE_TOOLS.has(name)) return clip(changeLine(name, i))
      // A tool that looks: the plugin it's about, and for inspect_ui the part looked at.
      return PLUGIN_TOOLS.has(name) ? clip([str('name'), str('plugin'), str('part'), str('panel')].filter(Boolean).join(' ')) : ''
  }
}

/** The line for a shared-memory or past-chat tool. */
function describeData(name: string, str: (k: string) => string, i: Record<string, unknown>) {
  if (name === 'memory_save') return str('title')
  if (name === 'memory_read' || name === 'memory_delete') return str('id')
  if (name === 'chats_read') return str('chat_id')
  if (name === 'chats_search') return `${str('query')}${i.all_projects === true ? ' (every project)' : ''}`.trim()
  return str('query')
}

const MAX_DETAIL = 4000

/** What an edit would change, as removed ("- ") and added ("+ ") lines. */
function editPreview(input: Record<string, unknown>): string | undefined {
  // A final newline ends the last line; it doesn't start an empty one.
  const lines = (prefix: string, text: unknown) =>
    typeof text === 'string' && text ? text.replace(/\r?\n$/, '').split('\n').map((l) => prefix + l) : []
  const one = (e: unknown) => {
    const x = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>
    return [...lines('- ', x.old_string), ...lines('+ ', x.new_string)]
  }
  const all = Array.isArray(input.edits)
    ? input.edits.flatMap(one)
    : [...one(input), ...lines('+ ', input.content), ...lines('+ ', input.new_source)]
  return all.length ? clip(all.join('\n'), MAX_DETAIL) : undefined
}

/**
 * The longer text shown in a permission card: a whole multi-line command, or what an
 * edit would change (it isn't applied yet, so there's no diff to review).
 */
/** The card's wording for a call to a plugin's tool. Names come from the registry, not from the plugin's text. */
/** Indented JSON, but a list or object short enough stays on one line, so a grid reads as rows. */
export function formatInput(value: unknown, indent = ''): string {
  if (!value || typeof value !== 'object') return JSON.stringify(value)
  const flat = JSON.stringify(value)
  const nested = Object.values(value).some((v) => v && typeof v === 'object')
  if ((indent && flat.length <= 80) || (indent && !nested && Array.isArray(value) && flat.length <= 400)) return flat
  const inner = `${indent}  `
  const list = Array.isArray(value)
  const rows = list
    ? value.map((v) => formatInput(v, inner))
    : Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${formatInput(v, inner)}`)
  return `${list ? '[' : '{'}\n${rows.map((r) => inner + r).join(',\n')}\n${indent}${list ? ']' : '}'}`
}

export function describePluginCall({ plugin, tool, input, powers, readOnly, fingerprint }: PluginToolCheck): { appChange: AppChange; line: string; detail: string } {
  const can = powers.length ? ` This plugin can: ${powers.join('; ')}.` : ''
  return {
    line: `${plugin}: ${tool}`,
    detail: Object.keys(input).length ? formatInput(input) : '(no inputs)',
    appChange: {
      verb: `run "${tool}" from the plugin ${plugin}`,
      once: false,
      askInAuto: true,
      note: `This runs the plugin's own code.${readOnly ? ' It says this tool only looks and changes nothing.' : ''}${can}`,
      allowPlugin: `Allow all of ${plugin}'s tools for this chat`,
      allowAlways: { label: `Always allow "${tool}" from ${plugin}`, plugin, tool, fingerprint },
      allowHint: `Allow "${tool}" from ${plugin}, with any inputs, for the rest of the chat`,
    },
  }
}

export function permissionDetail(name: string, input: unknown): string | undefined {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  if (EDIT_TOOLS.has(name)) return editPreview(i)
  // Without the command here, the card asks the user to allow something it doesn't show.
  if ((name === 'Bash' || name === 'PowerShell') && typeof i.command === 'string') return i.command
  if (name === 'WebFetch' && typeof i.url === 'string') return i.url
  return undefined
}

/**
 * The questions in the question tool's input, in the protocol's shape. Anything that
 * isn't a question with at least one option is left out.
 */
export function toQuestions(input: unknown): Question[] {
  const record = (v: unknown) => (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const list = (v: unknown) => (Array.isArray(v) ? v.map(record) : [])
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  return list(record(input).questions).flatMap((q) => {
    const options = list(q.options).flatMap((o) => {
      if (!text(o.label)) return []
      return [{ label: text(o.label), description: text(o.description), ...(text(o.preview) ? { preview: text(o.preview) } : {}) }]
    })
    if (!text(q.question) || !options.length) return []
    return [{ question: text(q.question), header: text(q.header), options, multiSelect: q.multiSelect === true }]
  })
}

export type PolicyDecision =
  | { kind: 'allow' }
  | { kind: 'deny'; message: string }
  /** Ask about one of the browser tools. */
  | { kind: 'ask'; browser: true; pluginCall?: never; pluginEdit?: never; projectEdit?: never; outside?: never; appChange?: never }
  /** read_task, which the gate asks about unless the task is the chat's own. */
  | { kind: 'ask'; task: true; browser?: never; pluginCall?: never; pluginEdit?: never; projectEdit?: never; outside?: never; appChange?: never }
  /** A shared-memory or past-chat call that the data gate judges (dataGate.ts). */
  | { kind: 'ask'; data: true; cardEdit?: never; browser?: never; pluginCall?: never; pluginEdit?: never; projectEdit?: never; outside?: never; appChange?: never }
  /** Ask about a call to a plugin's tool. */
  | { kind: 'ask'; pluginCall: true; pluginEdit?: never; projectEdit?: never; outside?: never; appChange?: never }
  /**
   * Ask the user in the chat. `pluginEdit` is set for an edit in the plugins folder,
   * `projectEdit` for one in the open project, `outside` for an edit anywhere else,
   * `appChange` for a change to a setting or to whether a plugin is on (see
   * `describeChange`).
   */
  | { kind: 'ask'; pluginEdit?: PluginEdit; projectEdit?: true; outside?: true; appChange?: true; cardEdit?: string }

/** Where card templates are kept, beside the plugins folder. */
const cardsFolder = (pluginsDir: string) => join(dirname(pluginsDir), CARDS_FOLDER)

/** The template a path is one of the two files of (`cards/<name>/card.json`), or null. */
export function cardOf(path: string, pluginsDir: string): string | null {
  const parts = relative(cardsFolder(pluginsDir), resolve(path)).split(sep)
  const [name, file] = parts
  return parts.length === 2 && /^[a-z][a-z0-9-]{0,39}$/.test(name!) && Object.values<string>(CARD_FILES).includes(file!) ? name! : null
}

/** Whether a template's file is really where it says: not a link leading somewhere else. */
export async function isCardFile(path: string, pluginsDir: string): Promise<boolean> {
  const name = cardOf(path, pluginsDir)
  if (!name) return false
  try {
    return (await realLocation(path)) === join(await realLocation(cardsFolder(pluginsDir)), name, basename(resolve(path)))
  } catch {
    return false // if in doubt, ask as for any file outside
  }
}

/** Tinkr's own settings file, beside the plugins folder. It records which plugins the user turned on. */
const settingsFile = (pluginsDir: string) => join(dirname(pluginsDir), 'settings.json')

/**
 * A file Claude Code writes for itself: a plan (plan mode saves it before presenting
 * it) or its memory notes. These aren't the user's files, so Tinkr's rules about where
 * Claude may edit don't apply to them.
 */
export function isClaudeOwnFile(path: string, configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')) {
  if (isInside(path, join(configDir, 'plans'))) return true
  const projects = join(configDir, 'projects')
  // projects/<folder>/memory/...; the rest of that folder holds the chat transcripts.
  return isInside(path, projects) && relative(resolve(projects), resolve(path)).split(sep)[1] === 'memory'
}

/**
 * A place where a file can change what runs on this computer or who it lets in: anything
 * in a dot file or folder (".claude", ".git", ".ssh", shell profiles), Tinkr's own config
 * folder, and Windows' startup and PowerShell profile folders. Edits there are asked about
 * one at a time, whatever folder the user allowed.
 */
export function isSensitivePath(path: string, pluginsDir?: string) {
  const parts = resolve(path).split(sep).map((p) => p.toLowerCase())
  if (parts.some((p) => p.startsWith('.') || p === 'startup' || p === 'powershell' || p === 'windowspowershell')) return true
  return !!pluginsDir && isInside(path, dirname(pluginsDir))
}

/**
 * What the card for an edit outside says: where the path really leads, and which folder
 * "for this chat" would cover. There's none for a sensitive file, or where the folder
 * would be too wide to allow at once (a drive's root, the home folder or one above it).
 * Null if the path can't be followed.
 */
export async function outsideEdit(path: string, pluginsDir?: string, home = homedir()): Promise<OutsideEdit | null> {
  let real: string
  try {
    real = await realLocation(path)
  } catch {
    return null
  }
  const folder = dirname(real)
  const tooWide = folder === parse(folder).root || isInside(home, folder)
  return { path: real, folder: tooWide || isSensitivePath(real, pluginsDir) ? null : folder }
}

/**
 * Whether "files in any folder" may cover these: each can be followed, and none is a
 * sensitive file, in Tinkr's folders included. The same for every agent.
 */
export async function coveredAnywhere(files: string[], pluginsDir?: string): Promise<boolean> {
  if (!files.length) return false
  for (const file of files) {
    const edit = await outsideEdit(file, pluginsDir)
    // The name asked for and where it leads both count: either could be the sensitive one.
    if (!edit || isSensitivePath(file, pluginsDir) || isSensitivePath(edit.path, pluginsDir)) return false
  }
  return true
}

/**
 * Tinkr's rules, on top of Claude Code's permission mode. They're applied twice: before
 * every edit (the `PreToolUse` hook, so no mode or allow rule can get around a "deny"),
 * and when Claude Code asks for permission (`canUseTool`). What gets asked about is
 * up to the mode: manual asks about every edit, auto only when it can't decide.
 * - Tinkr's tools that only look, and reload_plugin: allow. A new plugin still needs
 *   the user's OK to run.
 * - Tinkr's tools that change settings, turn plugins on and off or arrange the
 *   panels: deny while planning, otherwise ask. The `PreToolUse` hook lets ordinary changes through in
 *   auto mode; guarded ones (see `describeChange`) are asked about in every mode.
 * - The shared-memory and past-chat tools: the free ones allow, the rest go to the data gate.
 * - Edits to Tinkr's shared memory files, and to chat projects' added files: deny, whoever asks.
 * - Claude Code's own plans and memory notes: allow.
 * - Edits to Tinkr's settings file: deny, or Claude could approve its own plugin.
 * - Edits to the database connections file: deny.
 * - Edits to a plugin's git data: deny. Settings there can name programs for git to run.
 * - Any other edit while planning: deny. Nothing changes until the plan is approved.
 * - Edits in the plugins folder or the project: ask.
 * - Edits anywhere else: ask, in every mode (the hook sees to that). Tinkr can't show
 *   these for review, so the user decides before the change is made.
 * - Everything else: ask the user.
 */
export function decide(toolName: string, input: unknown, project: string | undefined, pluginsDir?: string, planning = false): PolicyDecision {
  if (PLUGIN_TOOLS.has(toolName) || FREE_DATA_TOOLS.has(toolName)) return { kind: 'allow' }
  if (GATED_DATA_TOOLS.has(toolName)) return { kind: 'ask', data: true }
  // Even while planning: it only looks. Whether the user is asked is the gate's (tinkrGate.ts).
  if (toolName === READ_TASK_TOOL) return { kind: 'ask', task: true }
  // Even while planning, since none of them changes the user's files; always asked.
  if (BROWSER_TOOLS.has(toolName)) return { kind: 'ask', browser: true }
  // Always to the gate, which refuses in plan mode all but tools that say they only look.
  if (toolName === CALL_PLUGIN_TOOL) return { kind: 'ask', pluginCall: true }
  if (toolName === SCREENSHOT_TOOL || toolName === RECORD_TOOL) return { kind: 'ask', appChange: true } // even while planning: they only look
  if (CHANGE_TOOLS.has(toolName)) {
    return planning
      ? { kind: 'deny', message: "This chat is in plan mode: don't change settings, plugins, the layout or the pointer until the user approves your plan." }
      : { kind: 'ask', appChange: true }
  }
  const target = editTarget(toolName, input)
  if (target === null && !EDIT_TOOLS.has(toolName)) return { kind: 'ask' }

  if (target !== null) {
    // A relative path means relative to the chat's folder.
    const path = resolve(project ?? homedir(), target)
    // Only the memory tools write there: they ask, and keep who wrote what.
    if (inSharedMemory(target, project ?? homedir(), pluginsDir)) {
      return { kind: 'deny', message: "That's Tinkr's shared memory, which Claude can't edit directly. Use memory_save or memory_delete." }
    }
    // The files the user added to chat projects: only the user changes them, in the app.
    if (inChatProjectFiles(target, project ?? homedir(), pluginsDir)) {
      return { kind: 'deny', message: "That's where Tinkr keeps the files the user added to chat projects. Only the user changes them, in Tinkr." }
    }
    if (isClaudeOwnFile(path)) return { kind: 'allow' }
    if (pluginsDir && isInside(path, settingsFile(pluginsDir))) {
      return { kind: 'deny', message: "Tinkr manages its settings file itself; Claude can't edit it." }
    }
    if (pluginsDir && [pluginsDir, themesFolder(pluginsDir)].some((root) => isInside(path, root) && inGitData(path, root))) {
      return { kind: 'deny', message: "That's a plugin's git data, which Tinkr uses to update it. Claude can't edit it." }
    }
    // A connection says which database a query reaches: only the user makes one.
    if (pluginsDir && isInside(path, join(dirname(pluginsDir), 'data-connections.json'))) {
      return { kind: 'deny', message: 'Only the user adds or changes database connections, in Settings > Data.' }
    }
    if (planning) return { kind: 'deny', message: "This chat is in plan mode: don't change any files until the user approves your plan." }
    const card = pluginsDir ? cardOf(path, pluginsDir) : null
    if (card) return { kind: 'ask', cardEdit: card }
    if (pluginsDir && isInside(path, pluginsDir)) return { kind: 'ask', pluginEdit: pluginOf(path, pluginsDir) }
    if (project && isInside(path, project)) return { kind: 'ask', projectEdit: true }
    return { kind: 'ask', outside: true }
  }

  // An edit tool without a file to point at: there's nothing to show the user.
  return { kind: 'deny', message: "Tinkr couldn't tell which file that edit is for." }
}

/** What a change tool would do, in one line: `appearance.theme → "dusk"`. */
function changeLine(toolName: string, input: unknown) {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  if (toolName === RECORD_TOOL) {
    const seconds = typeof i.seconds === 'number' ? i.seconds : RECORD_LIMITS.seconds.usual
    return `${seconds} seconds${text(i.format) ? ` as ${text(i.format)}` : ''} of ${text(i.panel) ? `the ${text(i.panel)} panel` : "Tinkr's window"}${text(i.save_to) ? `, saved as ${text(i.save_to)}` : ''}`
  }
  if (toolName === SCREENSHOT_TOOL) {
    const r = i.region && typeof i.region === 'object' ? (i.region as Record<string, unknown>) : null
    const area = r ? `a ${Number(r.width)} x ${Number(r.height)} area (at ${Number(r.x)}, ${Number(r.y)}) of ` : ''
    return `${area}${text(i.panel) ? `the ${text(i.panel)} panel` : "Tinkr's window"}${text(i.save_to) ? `, saved as ${text(i.save_to)}` : ''}`
  }
  if (toolName === SET_PLUGIN_TOOL) return `${text(i.name)}: turn ${i.enabled === true ? 'on' : 'off'}`
  if (toolName === LAYOUT_TOOL) return layoutLine(i)
  if (toolName === HAND_OFF_TOOL) return text(i.title) || 'Hand off to a new chat'
  if (toolName === START_CHAT_TOOL) return `${text(i.agent) || 'claude'}: ${chatsToStart(i.chats).map((c) => c.title).join(', ')}`
  if (toolName === RENAME_CHAT_TOOL) return `${text(i.chat_id) ? 'chat ' + text(i.chat_id) : 'this chat'} → ${text(i.title)}`
  if (toolName === MESSAGE_CHAT_TOOL) return `chat ${text(i.chat_id)}: ${text(i.message).replace(/\s+/g, ' ').slice(0, 80)}`
  if (toolName === RUN_COMMAND_TOOL) return text(i.command).trim()
  if (toolName === MOVE_CHAT_TOOL) {
    const what = text(i.chat_id) ? `chat ${text(i.chat_id)}` : 'this chat'
    const where = text(i.under) ? ` under chat ${text(i.under)}` : i.under === '' ? ' to the top level' : ''
    return `${what}${where}${text(i.before) ? ` before chat ${text(i.before)}` : ''}`
  }
  if (toolName === DELETE_CHAT_TOOL) return `chat ${text(i.chat_id)}${i.delete_nested === true ? ' and the chats inside it' : ''}`
  if (toolName === CHANGE_PROJECT_TOOL) return `${text(i.op)} ${text(i.project) || text(i.name) || (text(i.chat_id) ? 'chat ' + text(i.chat_id) : '')}`.trim()
  if (toolName === CHANGE_SCHEDULE_TOOL) return `${text(i.op)} ${text(i.schedule) || text(i.name)}`.trim()
  if (toolName === EXPORT_TOOL) return `${text(i.project) ? 'project ' + text(i.project) : text(i.chat_id) ? 'chat ' + text(i.chat_id) : 'this chat'}${text(i.path) ? ' → ' + text(i.path) : ''}`
  if (toolName === OPEN_FILE_TOOL) return `${text(i.path)}${typeof i.line === 'number' ? `:${i.line}` : ''}`
  if (toolName === CHANGE_CHAT_TOOL) return `${text(i.op)} ${text(i.chat_id) ? 'chat ' + text(i.chat_id) : 'this chat'}${text(i.value) ? ' → ' + text(i.value) : ''}`
  if (toolName === POINTER_TOOL) return text(i.panel) ? `to the ${text(i.panel)} panel` : `to (${Number(i.x)}, ${Number(i.y)})`
  const value = i.value === undefined || i.value === null ? 'its default' : JSON.stringify(i.value)
  return `${i.plugin ? `${text(i.plugin)}: ` : ''}${text(i.key)} → ${value}`
}

/** A change to the dock in one line: `resize files: width 300`. */
function layoutLine(i: Record<string, unknown>) {
  const line = layoutOp(i)
  // `show` and `float` already say it.
  return i.scope === 'window' && i.op !== 'show' && i.op !== 'float' ? `${line}, for every chat` : line
}

function layoutOp(i: Record<string, unknown>) {
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  const op = text(i.op)
  if (op === 'use_layout') return `switch to the layout ${text(i.layout)}`
  if (op === 'chat_layout') return i.on === false ? 'use the shared layout for this chat again' : 'give this chat its own layout'
  if (op === 'float') return `float ${text(i.panel)} ${i.scope === 'window' ? 'over every chat' : 'in this chat'}`
  if (op === 'show') return `show ${text(i.panel)} ${i.scope === 'window' ? 'for every chat (in the shared layout)' : 'in this chat only'}`
  if (op === 'dock') return `dock ${text(i.panel)}`
  if (op === 'group') return `group ${text(i.panel)} with ${text(i.to)}`
  const line = `${op} ${text(i.panel)}`
  if (op === 'resize') {
    const sizes = (['width', 'height'] as const).flatMap((k) => (typeof i[k] === 'number' ? [`${k} ${i[k]}`] : []))
    return `${line}: ${sizes.join(', ')}`
  }
  if (op !== 'move') return line
  const side = text(i.side)
  if (!text(i.to)) return `${line} to the ${side} edge`
  return side === 'tab' ? `${line} onto the card of ${text(i.to)}` : `${line} to the ${side} of ${text(i.to)}`
}

/** A plugin asking for one of these can run commands, so its settings may end up in one. */
const runsCommands = (permission: unknown) => typeof permission === 'string' && /^(pty(:startup)?$|run:)/.test(permission)

/** Does the plugin in this folder run commands? True too if that can't be told. */
async function pluginRunsCommands(name: string, pluginsDir: string | undefined) {
  // Only a plain folder name: nothing that would read a file elsewhere.
  if (!pluginsDir || !/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(name)) return true
  try {
    // In the plugins folder, or (a theme) in the themes folder.
    const text = await readFile(join(pluginsDir, name, 'plugin.json'), 'utf8').catch(() => readFile(join(themesFolder(pluginsDir), name, 'plugin.json'), 'utf8'))
    const manifest = JSON.parse(text)
    const permissions: unknown = manifest?.permissions
    return Array.isArray(permissions) && permissions.some(runsCommands)
  } catch {
    return true // if in doubt, ask
  }
}

export interface ChangeRequest {
  /** What the permission card says. `once` = it's guarded: asked about in every mode. */
  appChange: AppChange
  /** The change in one line. */
  line: string
}

/**
 * How to ask about one of the change tools, and whether the change is guarded. Guarded:
 * turning a plugin on, the settings in `GUARDED_SETTINGS`, and the settings of a plugin
 * that runs commands. Everything else follows the chat's mode.
 */
export async function describeChange(toolName: string, input: unknown, pluginsDir?: string): Promise<ChangeRequest> {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const line = changeLine(toolName, i)
  // A change with a note is a guarded one.
  if (toolName === SCREENSHOT_TOOL) {
    return {
      line,
      appChange: {
        verb: 'take a picture of the Tinkr window',
        once: false,
        note: 'The picture goes to the agent and is shown in the chat. It can include anything visible in Tinkr: your files, chats and other plugins. It is a picture of the screen, so it includes the web page in the Browser panel, and you should keep other windows off Tinkr while it is taken.',
        allowHint: 'Allow more pictures of the Tinkr window for the rest of the chat',
      },
    }
  }
  if (toolName === RECORD_TOOL) {
    return {
      line,
      appChange: {
        verb: 'record the Tinkr window',
        once: false,
        note: 'The recording is shown in the chat, and the agent sees frames from it. It can include anything visible in Tinkr while it runs: your files, chats, terminals and other plugins. It records the screen, so it includes the web page in the Browser panel, and you should keep other windows off Tinkr until it is done. A video (mp4 or webm) also has the sound Tinkr itself plays, never the sound of other programs.',
        allowHint: 'Allow more recordings of the Tinkr window for the rest of the chat',
      },
    }
  }
  if (toolName === LAYOUT_TOOL) {
    // A change for every chat changes the chat the user is looking at too: asked each time, with a
    // box (ticked) to keep it to this chat. Without `scope`, a change is for the asking chat alone.
    const everywhere = i.scope === 'window' && !i.chat_id
    // Another chat's panels are changed behind that chat's back: asked about each time, naming the chat.
    const other = typeof i.chat_id === 'string' && !!i.chat_id
    return {
      line,
      appChange: {
        verb: other ? "change another chat's panels" : 'change the panel layout',
        once: everywhere || other,
        ...(other
          ? { note: "This changes how that chat's panels are arranged, which you see when you open it. Nothing in the chat you are looking at moves, unless it is that chat." }
          : everywhere
          ? { layoutScope: true, note: 'This is for every chat, not just this one. Leave the box ticked to keep it to this chat.' }
          : { allowHint: 'Allow more changes to the panel layout for the rest of the chat' }),
      },
    }
  }
  if (toolName === HAND_OFF_TOOL) {
    return { line, appChange: { verb: 'hand this chat off to a new one', once: true, askInAuto: true, note: 'A new chat starts from a brief and carries the work on.' } }
  }
  if (toolName === START_CHAT_TOOL) {
    const chats = chatsToStart(i.chats)
    const agent = AGENT_IDS.find((a) => a === i.agent)
    const report = i.report === true
    const followUps = report ? followUpTitles(i.then) : []
    return {
      line,
      appChange: {
        verb: chats.length > 1 ? `start ${chats.length} chats` : 'start another chat',
        // Asked about each time: what the next ones are for can be quite different.
        once: true,
        askInAuto: true,
        startChat: { chats, ...(agent ? { agent } : {}), nest: i.nest !== false, report },
        ...(followUps.length ? { followUps } : {}),
      },
    }
  }
  if (toolName === RUN_COMMAND_TOOL) {
    return { line, appChange: { verb: 'run a command in this chat', once: true, note: 'It runs when the reply ends, as if you had typed it. Allow it only if you asked for it.' } }
  }
  if (toolName === MOVE_CHAT_TOOL) {
    return { line, appChange: { verb: 'rearrange your chats', once: false, allowHint: 'Allow more rearranging for the rest of the chat' } }
  }
  if (toolName === MESSAGE_CHAT_TOOL) {
    return { line, appChange: { verb: 'send a message to a chat it started', once: false, allowHint: 'Allow more messages to the chats it started for the rest of the chat', note: 'The chat is told the message is from this chat, not from you. It may act on it, and its reply comes back here.' } }
  }
  if (toolName === DELETE_CHAT_TOOL) {
    // Asked about each time, whatever the mode: it can't be undone.
    return { line, appChange: { verb: 'delete a chat', once: true, askInAuto: true, note: "This can't be undone. If the chat is running, it is stopped first." } }
  }
  if (toolName === CHANGE_PROJECT_TOOL) {
    // The widening or irreversible ones are asked about each time, whatever the mode.
    const op = i.op as ProjectOp
    const risky = RISKY_PROJECT_OPS.includes(op)
    const notes: Partial<Record<ProjectOp, string>> = {
      delete: "This can't be undone: the project's memories and added files are deleted. Its chats and folders stay.",
      add_folder: 'Chats in the project may read what is in this folder, and new chats opened in it join the project.',
      add_file: Array.isArray(i.paths) ? 'Every chat in the project may read these files.' : 'Every chat in the project may read this file.',
      move_chat: "A chat in a project may search and read the project's other chats, and is told its About text.",
    }
    return {
      line,
      appChange: {
        verb: 'change a chat project',
        once: risky,
        ...(risky ? { askInAuto: true, note: notes[op] } : { allowHint: 'Allow more changes to chat projects for the rest of the chat' }),
      },
    }
  }
  if (toolName === CHANGE_SCHEDULE_TOOL) {
    const risky = RISKY_SCHEDULE_OPS.includes(i.op as ScheduleOp)
    return {
      line,
      appChange: {
        verb: 'change your scheduled chats',
        once: risky,
        ...(risky
          ? { askInAuto: true, note: 'A scheduled chat starts on its own later, with nobody watching. Check what it asks, which agent runs it and when.' }
          : { allowHint: 'Allow more changes to scheduled chats for the rest of the chat' }),
      },
    }
  }
  if (toolName === EXPORT_TOOL) {
    return { line, appChange: { verb: 'export to a zip file', once: false, allowHint: 'Allow more exports for the rest of the chat' } }
  }
  if (toolName === OPEN_FILE_TOOL) {
    return { line, appChange: { verb: 'open a file in the editor', once: false, allowHint: 'Allow more files to be opened in the editor for the rest of the chat' } }
  }
  if (toolName === CHANGE_CHAT_TOOL) {
    // Moving a chat widens what it can read and change, so it is asked about each time.
    if (i.op === 'set_folder') {
      return { line, appChange: { verb: 'move a chat to a folder', once: true, askInAuto: true, note: 'The chat will work in that folder: it can read what is there and change its files. Earlier edits can no longer be rewound.' } }
    }
    return { line, appChange: { verb: 'change a chat', once: false, allowHint: 'Allow more changes to chats (pinning, model, effort) for the rest of the chat' } }
  }
  if (toolName === RENAME_CHAT_TOOL) {
    return { line, appChange: { verb: 'rename a chat', once: false, allowHint: 'Allow more renaming for the rest of the chat' } }
  }
  if (toolName === POINTER_TOOL) {
    return { line, appChange: { verb: 'move your mouse pointer', once: false, allowHint: 'Allow more pointer moves for the rest of the chat' } }
  }
  const ask = (verb: string, note?: string): ChangeRequest => ({ appChange: { verb, once: note !== undefined, ...(note ? { note } : {}) }, line })
  if (toolName === SET_PLUGIN_TOOL) {
    const name = typeof i.name === 'string' ? i.name : ''
    return i.enabled === true
      ? ask(`turn on the plugin ${name}`, 'Plugin code runs inside Tinkr, with access to your files, terminals and Claude.')
      : ask(`turn off the plugin ${name}`)
  }
  if (typeof i.plugin === 'string' && i.plugin) {
    const commands = await pluginRunsCommands(i.plugin, pluginsDir)
    return ask(`change a setting of the plugin ${i.plugin}`, commands ? 'This plugin can run commands, and may use its settings in them.' : undefined)
  }
  const guarded = typeof i.key === 'string' && GUARDED_SETTINGS.includes(i.key)
  return ask('change a Tinkr setting', guarded ? 'This setting controls what the agent or plugins may do.' : undefined)
}

/** Where `path` really leads once links are followed; the end of it needn't exist yet. */
async function realLocation(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
    // A link to something that doesn't exist: writing to it would create the target.
    if (await lstat(path).then(() => true, () => false)) throw e
    const parent = dirname(path)
    return parent === path ? path : join(await realLocation(parent), basename(path))
  }
}

/**
 * Is this an ordinary file of one plugin? The user can let auto mode change those
 * without asking. Not covered: the plugins folder's own files (its CLAUDE.md and
 * ".claude" instruct Claude), any ".claude" or ".git" inside a plugin, and a path
 * that goes through a link to somewhere outside the plugin.
 */
export async function isOrdinaryPluginFile(path: string, pluginsDir: string): Promise<boolean> {
  const { plugin } = pluginOf(path, pluginsDir)
  if (!plugin || !isInside(path, pluginsDir)) return false
  try {
    const folder = await realLocation(join(pluginsDir, plugin))
    const file = await realLocation(path)
    const parts = relative(folder, file).split(sep)
    return isInside(file, folder) && !parts.some((p) => ['.claude', '.git'].includes(p.toLowerCase()))
  } catch {
    return false // if in doubt, ask
  }
}

/**
 * For "allow for this chat": Claude Code suggests rules to remember, often saved to
 * the project's `.claude/settings.local.json`. Tinkr keeps them for this session only,
 * so it never writes to the user's settings files. A suggestion to change the
 * permission mode is dropped: only the mode picker (or approving a plan) does that.
 */
export function forThisChat(suggestions: PermissionUpdate[] | undefined): PermissionUpdate[] {
  return (suggestions ?? []).filter((s) => s.type !== 'setMode').map((s) => ({ ...s, destination: 'session' }) as PermissionUpdate)
}

/**
 * The text of a file before an edit, for review. null = the file doesn't exist yet.
 * undefined = it can't be diffed (too big, binary, unreadable), so it isn't reviewed.
 */
export async function readBaseline(path: string): Promise<string | null | undefined> {
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size > MAX_BASELINE_BYTES) return undefined
    const text = await readFile(path, 'utf8')
    return text.includes('\u0000') ? undefined : text
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : undefined
  }
}
