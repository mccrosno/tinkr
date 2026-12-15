// Slash commands in the message box: telling one from ordinary text, and picking and
// ranking what to offer while it's typed. Pure, tested in test/slash.test.ts.

/** A command name: letters, digits and `_ - . :` ("review", "plugin:skill"). */
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/

export const isCommandName = (name: string) => NAME.test(name)

/** Text such as "/model opus" split into the name and what follows it; null if it isn't a command. */
export function parseSlash(text: string): { name: string; args: string } | null {
  const m = /^\/(\S*)(?:\s+([\s\S]*))?$/.exec(text.trim())
  // "/usr/bin" and "/" alone are not commands.
  if (!m || !NAME.test(m[1])) return null
  return { name: m[1], args: (m[2] ?? '').trim() }
}

/** Where a command comes from, for the badge in the list. */
/**
 * Claude Code commands that can't do anything useful in Tinkr, so the list leaves them out.
 * Only things that are wrong for Tinkr itself: commands for the terminal screen, for sessions
 * a server starts, or for the Claude desktop app, and old names of newer commands. Skills that
 * merely need some setup (a connector, an MCP server) stay: they're the user's own.
 */
export const HIDDEN_CLAUDE_COMMANDS: ReadonlySet<string> = new Set([
  // Change Claude Code's own terminal screen, or open its interactive manager (use `claude mcp`
  // in a terminal). Tinkr's own /mcp, which only shows the servers' status, takes the name.
  'color', 'focus', 'mcp', 'heapdump',
  // Only run in sessions that a server starts.
  '__remote-workflow', 'workflow-launch-exec',
  // Instructions for tools that exist only in the Claude desktop app (or its browser extension).
  'built-in-browser', 'computer-use', 'chrome-browser', 'theme-builder', 'plugin-authoring',
  // Old names: they only point at the new command.
  'extra-usage', 'ultrareview',
])

export const visibleClaudeCommands = <T extends { name: string }>(list: T[]): T[] => list.filter((c) => !HIDDEN_CLAUDE_COMMANDS.has(c.name.toLowerCase()))

export type SlashSource = 'tinkr' | 'plugin' | 'panel' | 'claude' | 'agent'

/** What the list needs to know about a command. */
export interface SlashEntry {
  name: string
  description: string
  argumentHint: string
  aliases: string[]
  source: SlashSource
}

/**
 * The commands to offer for what's been typed after the slash: names that start with it
 * first, then names that contain it, then those whose description does. Each group is in
 * alphabetical order. An empty query offers everything.
 */
export function matchCommands(entries: SlashEntry[], query: string): SlashEntry[] {
  const q = query.toLowerCase()
  if (!q) return entries.slice().sort((a, b) => a.name.localeCompare(b.name))
  const rank = (e: SlashEntry) => {
    if (e.name.toLowerCase().startsWith(q)) return 0
    if (e.aliases.some((a) => a.toLowerCase().startsWith(q))) return 1
    if ([e.name, ...e.aliases].some((n) => n.toLowerCase().includes(q))) return 2
    if (e.description.toLowerCase().includes(q)) return 3
    return -1
  }
  return entries
    .map((e) => ({ e, r: rank(e) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.e.name.localeCompare(b.e.name))
    .map((x) => x.e)
}

/**
 * The command name being typed in the message box: the text after a leading slash, while
 * there's no space yet. Null once there's a space (the name is done) or if the text isn't
 * a command at all.
 */
export function typedName(draft: string): string | null {
  const m = /^\/([^\s/]*)$/.exec(draft)
  return m ? m[1] : null
}

/** The "/" word being typed: a command at the start of the message, or a name in the middle of one. */
export interface SlashWord {
  /** Where the "/" is, and where the word it starts ends. */
  start: number
  end: number
  /** What has been typed after the "/", up to the caret. */
  query: string
  /** The whole message is this command's name (it runs as a command when sent). */
  atStart: boolean
}

/**
 * The "/" word to offer commands for. At the start of the message that's as before: the draft
 * is only "/name". Anywhere else the "/" has to start a word (so "src/app" and "https://" don't
 * count) and the caret has to be in it, as with "@" for files. A command typed first and
 * followed by its arguments is not offered again.
 */
export function slashAt(text: string, caret: number): SlashWord | null {
  const whole = typedName(text)
  if (whole !== null) return { start: 0, end: text.length, query: whole, atStart: true }
  const typed = /(?:^|\s)\/([^\s/]*)$/.exec(text.slice(0, caret))
  if (!typed) return null
  const start = caret - typed[1]!.length - 1
  if (!text.slice(0, start).trim()) return null
  const rest = /^[^\s]*/.exec(text.slice(caret))![0]
  return { start, end: caret + rest.length, query: typed[1]!, atStart: false }
}

/**
 * What is offered for a "/" word. In the middle of a message nothing runs as a command, so
 * only the names an agent understands in text (Claude's skills) are offered there, not Tinkr's
 * own commands, which would do nothing.
 */
export const commandsFor = (entries: SlashEntry[], word: SlashWord) => (word.atStart ? entries : entries.filter((e) => e.source === 'claude'))

/** The message with the "/" word replaced by `/name `, and where the caret goes. */
export function applySlash(text: string, word: SlashWord, name: string) {
  const insert = `/${name} `
  // Keep the space that followed the word, if there was one.
  const after = text.slice(word.end).replace(/^ /, '')
  return { text: text.slice(0, word.start) + insert + after, caret: word.start + insert.length }
}
