// How tasks are arranged in the Tasks panel and the chat's task block: which sits under
// which, what each row says about the ones under it, and what the chat shows. Pure,
// tested in test/taskTree.test.ts.

import { isAgentTask, isLive, taskDoing, taskTitle, type StepEntry } from './tasks'
import type { TaskInfo } from '../agent/types'

/** What a row's dot says. "waiting" wants the user, or has replied and still has work running. */
export type RowState = 'running' | 'waiting' | 'completed' | 'failed' | 'stopped'

/** A state in words. */
export const stateLabel = (state: RowState, needsYou = false) =>
  ({ running: 'Running', waiting: needsYou ? 'Needs you' : 'Waiting', completed: 'Done', failed: 'Failed', stopped: 'Stopped' })[state]

/** What the list can be narrowed to. */
export type TaskFilter = 'all' | 'needsYou' | 'running' | 'failed'

export const matchesFilter = (r: { state: RowState; needsYou: boolean }, filter: TaskFilter) =>
  filter === 'all' || (filter === 'needsYou' ? r.needsYou : r.state === filter)

/**
 * The rows matching `filter`, with the ones they sit under so the nesting still reads.
 * `rows` must be unfolded: a folded row's tasks aren't in it.
 */
export function filterRows(rows: TaskRow[], filter: TaskFilter): TaskRow[] {
  if (filter === 'all') return rows
  const kept: TaskRow[] = []
  // Backwards: `below` is the depth of the nearest kept row still looking for its parent.
  let below = 0
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!
    const parent = r.depth < below
    if (!parent && !matchesFilter(r, filter)) continue
    kept.push(r)
    below = r.depth
  }
  return kept.reverse()
}

export interface TaskRow {
  task: TaskInfo
  title: string
  doing: string
  state: RowState
  /** The user's answer is wanted, by this task or one under it. */
  needsYou: boolean
  depth: number
  /** The last of its parent's children. */
  last: boolean
  /** For each level above the parent's, whether its line carries on past this row. */
  rails: boolean[]
  /** It has tasks under it. */
  nested: boolean
  open: boolean
  /** Everything folded away under it. */
  hidden: { id: string; state: RowState }[]
}

interface Node {
  task: TaskInfo
  children: Node[]
}

/** The tasks as trees. A parent that isn't in the list (or a loop) counts as no parent. */
function forest(tasks: TaskInfo[]): Node[] {
  const nodes = new Map(tasks.map((t) => [t.id, { task: t, children: [] as Node[] }]))
  const loops = (t: TaskInfo) => {
    const seen = new Set([t.id])
    for (let p = t.parentTaskId; p && nodes.has(p); p = nodes.get(p)!.task.parentTaskId) {
      if (seen.has(p)) return true
      seen.add(p)
    }
    return false
  }
  const roots: Node[] = []
  for (const node of nodes.values()) {
    const parent = node.task.parentTaskId ? nodes.get(node.task.parentTaskId) : undefined
    if (parent && !loops(node.task)) parent.children.push(node)
    else roots.push(node)
  }
  for (const node of nodes.values()) node.children.sort((a, b) => a.task.startedAt - b.task.startedAt)
  // Newest first, and a row never moves because its state changed.
  return roots.sort((a, b) => b.task.startedAt - a.task.startedAt)
}

const under = (n: Node): Node[] => n.children.flatMap((c) => [c, ...under(c)])

/** "2 agents and 1 command". */
export function counted(tasks: TaskInfo[]): string {
  const agents = tasks.filter(isAgentTask).length
  const commands = tasks.length - agents
  const say = (n: number, word: string) => (n ? `${n} ${word}${n === 1 ? '' : 's'}` : '')
  return [say(agents, 'agent'), say(commands, 'command')].filter(Boolean).join(' and ')
}

/** Names used more than once get a number, in the order they started. */
export function numberedTitles(tasks: TaskInfo[]): Map<string, string> {
  const same = new Map<string, TaskInfo[]>()
  for (const t of tasks) same.set(taskTitle(t), [...(same.get(taskTitle(t)) ?? []), t])
  const titles = new Map<string, string>()
  for (const [title, list] of same) {
    list.sort((a, b) => a.startedAt - b.startedAt)
    list.forEach((t, i) => titles.set(t.id, list.length > 1 ? `${title} (${i + 1})` : title))
  }
  return titles
}

/** The first line of what a sub-agent reported, without Markdown marks; '' if it said nothing. */
export function resultLine(text: string): string {
  const line = text.split('\n').find((l) => l.trim() && !l.trim().startsWith('```')) ?? ''
  return line.replace(/^\s*(?:#+|[-*>]|\d+\.)\s+/, '').replace(/\*\*|__|`/g, '').trim().slice(0, 200)
}

/** A finished sub-agent's report: what it handed back, or else the last thing it wrote. */
export function resultOf(steps: StepEntry[]): string {
  const handed = steps.findLast((s) => s.name === 'SubagentHandback')?.input
  if (handed) {
    try {
      const strings = Object.values(JSON.parse(handed) as Record<string, unknown>).filter((v): v is string => typeof v === 'string')
      const longest = strings.sort((a, b) => b.length - a.length)[0]
      if (longest) return longest
    } catch {
      return handed
    }
  }
  return steps.findLast((s) => s.kind === 'text')?.summary ?? ''
}

interface Said {
  title: string
  doing: string
  state: RowState
  needsYou: boolean
}

/** What one row says, given the tasks under it. `asking` holds the ids waiting for an answer. */
function say(node: Node, title: string, asking: ReadonlySet<string>, result: (t: TaskInfo) => string): Said {
  const t = node.task
  const below = under(node)
  const wants = (x: TaskInfo) => isLive(x) && (asking.has(x.id) || x.status === 'paused')
  const live = below.filter((c) => isLive(c.task)).map((c) => c.task)
  const failed = below.filter((c) => c.task.status === 'failed').map((c) => c.task)
  const line = (state: RowState, doing: string, needsYou = false): Said => ({ title, doing, state, needsYou })

  if (wants(t)) return line('waiting', 'Needs your answer', true)
  if (below.some((c) => wants(c.task))) return line('waiting', 'An agent under it needs your answer', true)
  if (isLive(t)) return line('running', !t.lastTool && !t.activity && live.length ? `Waiting on ${counted(live)}` : taskDoing(t))
  // Replied, but something it started is still going.
  if (t.status === 'completed' && live.length) return line('waiting', `Replied, still waiting on ${counted(live)}`)
  if (t.status === 'failed') return line('failed', t.error ? `Failed: ${resultLine(t.error)}` : 'Failed')
  const ended = t.status === 'completed' ? resultLine(result(t)) || taskDoing(t) : 'Stopped'
  return line(t.status as RowState, failed.length ? `${ended} · ${counted(failed)} under it failed` : ended)
}

/** The rows to draw, top to bottom, drawn as the chat list draws nested chats. */
export function taskRows(
  tasks: TaskInfo[],
  shut: ReadonlySet<string>,
  asking: ReadonlySet<string> = new Set(),
  result: (t: TaskInfo) => string = () => '',
): TaskRow[] {
  const titles = numberedTitles(tasks)
  const rows: TaskRow[] = []
  const walk = (nodes: Node[], depth: number, rails: boolean[]) =>
    nodes.forEach((node, i) => {
      const last = i === nodes.length - 1
      const nested = node.children.length > 0
      const open = nested && !shut.has(node.task.id)
      const hidden = open ? [] : under(node).map((n) => ({ id: n.task.id, state: say(n, '', asking, result).state }))
      rows.push({ task: node.task, ...say(node, titles.get(node.task.id)!, asking, result), depth, last, rails, nested, open, hidden })
      if (open) walk(node.children, depth + 1, depth ? [...rails, !last] : [])
    })
  walk(forest(tasks), 0, [])
  return rows
}

/** How many agent lines the chat shows before "+N more". */
export const BLOCK_LINES = 4

export interface TaskBlock {
  /** Agents still going (or wanting the user), most pressing first, at most BLOCK_LINES. */
  agents: TaskRow[]
  /** "+8 more: 5 running, 3 done", or ''. */
  more: string
  /** The agents that line stands for, to be listed when it is opened. */
  rest: TaskRow[]
  /** Background commands of Claude's own that are still going, or failed ones when all is over. */
  commands: TaskRow[]
  /** Finished work, folded into one line: "2 sub-agents finished · 1 failed". */
  done: { label: string; rows: TaskRow[] } | null
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** What the chat's task block shows, or null for nothing. */
export function taskBlock(tasks: TaskInfo[], asking: ReadonlySet<string> = new Set(), result: (t: TaskInfo) => string = () => ''): TaskBlock | null {
  // A command Claude is waiting on is already on the working line.
  const shown = tasks.filter((t) => !(t.kind === 'local_bash' && !t.background))
  if (!shown.length) return null
  const roots = taskRows(shown, new Set(shown.map((t) => t.id)), asking, result)
  const going = (r: TaskRow) => isLive(r.task) || r.needsYou || r.hidden.some((h) => h.state === 'running' || h.state === 'waiting')
  // The chat reads downwards, so the block lists in the order things started.
  const inOrder = [...roots].reverse()
  const agents = inOrder.filter((r) => isAgentTask(r.task))
  const commands = inOrder.filter((r) => !isAgentTask(r.task))
  const liveAgents = agents.filter(going)
  const liveCommands = commands.filter(going)
  const over = agents.filter((r) => !going(r))
  const ended = commands.filter((r) => !going(r))

  // While agents work, finished ones stay in view only through "+N more" and the fold.
  const rank = (r: TaskRow) => (r.needsYou ? 0 : r.state === 'failed' ? 1 : 2)
  const pressing = liveAgents.length ? [...liveAgents, ...over.filter((r) => r.state === 'failed')].sort((a, b) => rank(a) - rank(b)) : []
  const lines = pressing.slice(0, BLOCK_LINES)
  const extra = pressing.slice(BLOCK_LINES)
  const folded = over.filter((r) => !pressing.includes(r))
  const running = extra.filter(going).length
  const more =
    pressing.length > BLOCK_LINES || (liveAgents.length && folded.length)
      ? `+${extra.length + folded.length} more: ${[running && `${running} running`, extra.length + folded.length - running && `${extra.length + folded.length - running} done`].filter(Boolean).join(', ')}`
      : ''

  const finished = [...(liveAgents.length ? [] : over), ...(liveAgents.length || liveCommands.length ? [] : ended)]
  let done: TaskBlock['done'] = null
  if (finished.length) {
    const nAgents = finished.filter((r) => isAgentTask(r.task)).length
    const nCommands = finished.length - nAgents
    const count = (status: string) => finished.filter((r) => r.task.status === status).length
    const label = [
      [nAgents && plural(nAgents, 'sub-agent'), nCommands && plural(nCommands, 'command')].filter(Boolean).join(' and ') + ' finished',
      count('failed') && `${count('failed')} failed`,
      count('stopped') && `${count('stopped')} stopped`,
    ]
    done = { label: label.filter(Boolean).join(' · '), rows: finished }
  }
  return { agents: lines, more, rest: more ? [...extra, ...folded] : [], commands: liveCommands, done }
}
