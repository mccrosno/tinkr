// Background tasks and sub-agents as the Tasks panel shows them: how updates from the
// agent are merged into what the app has, and the text for a task's numbers. Pure, tested
// in test/tasks.test.ts.

import type { StepUpdate, TaskInfo } from '../agent/types'

/** One step of a sub-agent's work: a tool it called, or something it said. */
export interface StepEntry {
  id: string
  kind: 'tool' | 'text'
  name?: string
  summary: string
  status?: 'running' | 'done' | 'error'
}

/** Steps kept per task: a long-running agent would otherwise grow the list without end. */
export const MAX_STEPS = 300

/** The task list with `task` in it: replaced if the id is known, added at the end if not. */
export function upsertTask(list: TaskInfo[], task: TaskInfo): TaskInfo[] {
  const i = list.findIndex((t) => t.id === task.id)
  if (i < 0) return [...list, task]
  const next = list.slice()
  next[i] = task
  return next
}

/** The steps with `update` applied: a known id is changed (a tool's result), a new one is added. */
export function applyStep(steps: StepEntry[] | undefined, update: StepUpdate): StepEntry[] {
  const list = steps ?? []
  const i = list.findIndex((s) => s.id === update.id)
  if (i >= 0) {
    const next = list.slice()
    const { id: _id, ...changes } = update
    // Only what the update names changes (a result says "done" and nothing else).
    next[i] = { ...next[i], ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)) }
    return next
  }
  // A result for a step we never saw has nothing to show.
  if (!update.kind) return list
  const added: StepEntry = { id: update.id, kind: update.kind, name: update.name, summary: update.summary ?? '', status: update.status }
  const next = [...list, added]
  return next.length > MAX_STEPS ? next.slice(next.length - MAX_STEPS) : next
}

export const isLive = (t: TaskInfo) => t.status === 'running' || t.status === 'paused'

/** "Explore: find the config loader", or just the description. */
export const taskTitle = (t: TaskInfo) => (t.agentType ? `${t.agentType}: ${t.description}` : t.description)

/** What kind of thing it is, in words. */
export function taskKind(t: TaskInfo): string {
  if (t.kind === 'local_agent' || t.agentType) return 'Sub-agent'
  if (t.kind === 'local_bash') return 'Background command'
  if (t.kind === 'local_workflow') return 'Workflow'
  return 'Task'
}

/** "8 s", "2 m 05 s". */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} m ${String(s % 60).padStart(2, '0')} s`
}

/** "840 tokens", "12.3k tokens". */
export function formatTokens(n: number): string {
  return n < 1000 ? `${n} tokens` : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k tokens`
}

const STATUS_LABEL: Record<TaskInfo['status'], string> = {
  running: 'Running',
  paused: 'Paused',
  completed: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
}
export const statusLabel = (t: TaskInfo) => STATUS_LABEL[t.status]
