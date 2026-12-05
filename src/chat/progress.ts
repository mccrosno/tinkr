// What the chat says about the step Claude is on: a label for the tool running now, a
// one-line summary of a run of tool calls, and the tail of Claude's thinking. Pure text
// helpers, so they're tested without a page (test/progress.test.ts).

/** Tinkr's shared memory and past-chat tools: what each is doing, with and without something to name. */
const DATA_LABELS: Record<string, [string, (target: string) => string]> = {
  memory_search: ['Searching memory', (t) => `Searching memory for ${t}`],
  memory_read: ['Reading a memory', (t) => `Reading memory ${t}`],
  memory_save: ['Saving a memory', (t) => `Saving memory ${t}`],
  memory_delete: ['Deleting a memory', (t) => `Deleting memory ${t}`],
  chats_search: ['Searching past chats', (t) => `Searching past chats for ${t}`],
  chats_read: ['Reading a past chat', (t) => `Reading past chat ${t}`],
}

/** A tool's name without the "mcp__tinkr__" Claude Code puts on Tinkr's own. */
const ownName = (tool: string) => tool.replace(/^mcp__tinkr__/, '')

/**
 * "Reading src/main.ts", "Running bun test": the tool's name made into what it's doing.
 * Null if there is nothing better to say than the caller's plain label.
 */
export function progressLabel(tool: string, summary: string): string | null {
  const target = summary.trim()
  const data = DATA_LABELS[ownName(tool)]
  if (data) return target ? data[1](target) : data[0]
  if (!target) return null
  switch (tool) {
    case 'Read':
      return `Reading ${target}`
    case 'Write':
      return `Writing ${target}`
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `Editing ${target}`
    case 'Bash':
    case 'PowerShell':
      return `Running ${target}`
    case 'Grep':
      return `Searching for ${target}`
    case 'Glob':
      return `Finding ${target}`
    case 'WebFetch':
      return `Fetching ${target}`
    case 'WebSearch':
      return `Searching the web for ${target}`
    case 'Task':
    case 'Agent':
      return `Sub-agent: ${target}`
    default:
      return null
  }
}

/** What a tool call counts as, for the summary of a run of them. */
type Category = 'read' | 'edit' | 'command' | 'search' | 'web' | 'agent' | 'memory' | 'chats' | 'other'

const CATEGORY: Record<string, Category> = {
  Read: 'read',
  Write: 'edit',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Bash: 'command',
  PowerShell: 'command',
  Grep: 'search',
  Glob: 'search',
  WebFetch: 'web',
  WebSearch: 'web',
  Task: 'agent',
  Agent: 'agent',
  memory_search: 'memory',
  memory_read: 'memory',
  memory_save: 'memory',
  memory_delete: 'memory',
  chats_search: 'chats',
  chats_read: 'chats',
}

const PHRASES: Record<Category, (n: number) => string> = {
  read: (n) => `read ${n} ${n === 1 ? 'file' : 'files'}`,
  edit: (n) => `edited ${n} ${n === 1 ? 'file' : 'files'}`,
  command: (n) => `ran ${n} ${n === 1 ? 'command' : 'commands'}`,
  search: (n) => `searched ${n} ${n === 1 ? 'time' : 'times'}`,
  web: (n) => `looked up ${n} ${n === 1 ? 'web page' : 'web pages'}`,
  agent: (n) => `started ${n} ${n === 1 ? 'sub-agent' : 'sub-agents'}`,
  memory: (n) => `used memory ${n} ${n === 1 ? 'time' : 'times'}`,
  chats: (n) => `looked through past chats ${n} ${n === 1 ? 'time' : 'times'}`,
  other: (n) => `used ${n} other ${n === 1 ? 'tool' : 'tools'}`,
}

const ORDER: Category[] = ['read', 'search', 'edit', 'command', 'web', 'agent', 'memory', 'chats', 'other']

/** "Read 3 files, searched 2 times, ran 1 command": what a run of tool calls did. */
export function summarizeTools(names: string[]): string {
  const counts = new Map<Category, number>()
  for (const name of names) {
    const c = CATEGORY[ownName(name)] ?? 'other'
    counts.set(c, (counts.get(c) ?? 0) + 1)
  }
  const text = ORDER.filter((c) => counts.has(c))
    .map((c) => PHRASES[c](counts.get(c)!))
    .join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * The end of Claude's thinking, for a line under "Thinking…": the newest `max` characters,
 * starting at a word boundary so the line doesn't open mid-word.
 */
export function thinkingSnippet(text: string, max = 140): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (!flat) return ''
  if (flat.length <= max) return flat
  const tail = flat.slice(-max)
  const space = tail.indexOf(' ')
  return `…${space >= 0 && space < 24 ? tail.slice(space + 1) : tail}`
}

/** A run of consecutive tool calls shown as one row, or a single other message. */
export type Row<T> = { kind: 'message'; message: T } | { kind: 'tools'; id: number; tools: T[] }

/**
 * Gather runs of two or more consecutive tool calls (`isTool`) into one row, keeping
 * everything else as it is. `idOf` names a group by its first call, which stays the same
 * as the run grows.
 */
export function groupRuns<T>(messages: T[], isTool: (m: T) => boolean, idOf: (m: T) => number): Row<T>[] {
  const rows: Row<T>[] = []
  let run: T[] = []
  const flush = () => {
    if (run.length >= 2) rows.push({ kind: 'tools', id: idOf(run[0]), tools: run })
    else for (const m of run) rows.push({ kind: 'message', message: m })
    run = []
  }
  for (const m of messages) {
    if (isTool(m)) run.push(m)
    else {
      flush()
      rows.push({ kind: 'message', message: m })
    }
  }
  flush()
  return rows
}
