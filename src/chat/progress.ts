// What the chat says about the step Claude is on: a label for the tool running now, a
// one-line summary of a run of tool calls, and the tail of Claude's thinking. Pure text
// helpers, so they're tested without a page (test/progress.test.ts).

/** "Reading src/main.ts", "Running bun test": the tool's name made into what it's doing. Null if the tool has no target to name. */
export function progressLabel(tool: string, summary: string): string | null {
  const target = summary.trim()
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
type Category = 'read' | 'edit' | 'command' | 'search' | 'web' | 'agent' | 'other'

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
}

const PHRASES: Record<Category, (n: number) => string> = {
  read: (n) => `read ${n} ${n === 1 ? 'file' : 'files'}`,
  edit: (n) => `edited ${n} ${n === 1 ? 'file' : 'files'}`,
  command: (n) => `ran ${n} ${n === 1 ? 'command' : 'commands'}`,
  search: (n) => `searched ${n} ${n === 1 ? 'time' : 'times'}`,
  web: (n) => `looked up ${n} ${n === 1 ? 'web page' : 'web pages'}`,
  agent: (n) => `started ${n} ${n === 1 ? 'sub-agent' : 'sub-agents'}`,
  other: (n) => `used ${n} other ${n === 1 ? 'tool' : 'tools'}`,
}

const ORDER: Category[] = ['read', 'search', 'edit', 'command', 'web', 'agent', 'other']

/** "Read 3 files, searched 2 times, ran 1 command": what a run of tool calls did. */
export function summarizeTools(names: string[]): string {
  const counts = new Map<Category, number>()
  for (const name of names) {
    const c = CATEGORY[name] ?? 'other'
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
