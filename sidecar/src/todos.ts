// Claude's own to-do list as the chat shows it: checked, since it comes from the model.
// Tested in test/todos.test.ts.

import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { TodoItem } from '../../shared/protocol'

/** The tools that keep Claude's to-do list: shown as the checklist, not as lines of tool calls. */
export const LIST_TOOLS = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskGet', 'TaskList'])

const MAX_ITEMS = 50
const MAX_TEXT = 200
const STATUSES = new Set(['pending', 'in_progress', 'completed'])

/** The items of a TodoWrite call, or null if its input isn't a list of them. */
export function todosOf(input: unknown): TodoItem[] | null {
  const list = (input as { todos?: unknown } | null)?.todos
  if (!Array.isArray(list)) return null
  const items: TodoItem[] = []
  for (const raw of list.slice(0, MAX_ITEMS)) {
    const t = raw as { content?: unknown; activeForm?: unknown; status?: unknown } | null
    if (typeof t?.content !== 'string' || !t.content.trim()) continue
    const text = t.content.trim().slice(0, MAX_TEXT)
    const doing = typeof t.activeForm === 'string' && t.activeForm.trim() ? t.activeForm.trim().slice(0, MAX_TEXT) : text
    const status = typeof t.status === 'string' && STATUSES.has(t.status) ? (t.status as TodoItem['status']) : 'pending'
    items.push({ text, doing, status })
  }
  return items
}

/** The text a tool result carries, whether the SDK gave a string or a list of text parts. */
export function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((c) => (typeof (c as { text?: unknown })?.text === 'string' ? (c as { text: string }).text : '')).join('\n')
}

/** What a TaskCreate call asks for, checked; null if it names nothing. */
export function taskToCreate(input: unknown): { text: string; doing: string } | null {
  const i = input as { subject?: unknown; activeForm?: unknown } | null
  if (typeof i?.subject !== 'string' || !i.subject.trim()) return null
  const text = i.subject.trim().slice(0, MAX_TEXT)
  const doing = typeof i.activeForm === 'string' && i.activeForm.trim() ? i.activeForm.trim().slice(0, MAX_TEXT) : text
  return { text, doing }
}

/** The number Claude Code gave a new task, from the result of its TaskCreate ("Task #3 created successfully: ..."). */
export const createdTaskId = (result: string): string | null => /Task #(\d+)/.exec(result)?.[1] ?? null

/** Where Claude Code keeps each chat's tasks. */
const tasksDir = () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'tasks')

/**
 * The tasks Claude Code has saved for a chat (one `<number>.json` each), from the first of
 * `sessions` that has any. Null if none does: the files aren't a documented format, so the
 * list built from the calls still stands without them.
 */
export function savedTasks(sessions: readonly (string | null)[], root = tasksDir()): [string, TodoItem][] | null {
  for (const session of sessions) {
    if (!session || !/^[\w-]+$/.test(session)) continue
    const found: [string, TodoItem][] = []
    try {
      for (const name of readdirSync(join(root, session))) {
        const id = /^(\d+)\.json$/.exec(name)?.[1]
        if (!id) continue
        try {
          const saved = JSON.parse(readFileSync(join(root, session, name), 'utf8')) as { status?: unknown }
          const task = taskToCreate(saved)
          const status = typeof saved.status === 'string' && STATUSES.has(saved.status) ? (saved.status as TodoItem['status']) : null
          if (task && status) found.push([id, { ...task, status }])
        } catch {
          // Being written, or not a task.
        }
      }
    } catch {
      continue
    }
    if (found.length) return found
  }
  return null
}

/** Finished first, then what's being worked on, then what's left. */
const RANK: Record<TodoItem['status'], number> = { completed: 0, in_progress: 1, pending: 2 }

/**
 * Claude's task list as Claude Code's task tools build it up one call at a time (TaskCreate
 * adds one, TaskUpdate changes one), kept per chat so the app can be sent the whole list.
 */
export class TaskList {
  private tasks = new Map<string, Map<string, TodoItem>>()
  /** Tasks finished in earlier turns, which the saved files still hold. */
  private hidden = new Map<string, Set<string>>()

  private of(chat: string) {
    let list = this.tasks.get(chat)
    if (!list) this.tasks.set(chat, (list = new Map()))
    return list
  }

  items(chat: string): TodoItem[] {
    return [...this.of(chat)]
      .sort(([a, x], [b, y]) => RANK[x.status] - RANK[y.status] || Number(a) - Number(b))
      .map(([, task]) => ({ ...task }))
      .slice(0, MAX_ITEMS)
  }

  /** Take the saved tasks as the truth. */
  sync(chat: string, saved: readonly [string, TodoItem][]): TodoItem[] {
    const old = this.hidden.get(chat)
    this.tasks.set(chat, new Map(saved.filter(([id, t]) => t.status !== 'completed' || !old?.has(id))))
    return this.items(chat)
  }

  add(chat: string, id: string, task: { text: string; doing: string }): TodoItem[] {
    this.of(chat).set(id, { ...task, status: 'pending' })
    return this.items(chat)
  }

  /** Apply a TaskUpdate. Null if it changes nothing we show (an unknown task, or nothing we keep). */
  update(chat: string, input: unknown): TodoItem[] | null {
    const i = input as { taskId?: unknown; status?: unknown; subject?: unknown; activeForm?: unknown } | null
    const list = this.of(chat)
    const id = typeof i?.taskId === 'string' || typeof i?.taskId === 'number' ? String(i.taskId) : ''
    const task = list.get(id)
    if (!task) return null
    if (i?.status === 'deleted') list.delete(id)
    else {
      if (typeof i?.status === 'string' && STATUSES.has(i.status)) task.status = i.status as TodoItem['status']
      if (typeof i?.subject === 'string' && i.subject.trim()) task.text = i.subject.trim().slice(0, MAX_TEXT)
      if (typeof i?.activeForm === 'string' && i.activeForm.trim()) task.doing = i.activeForm.trim().slice(0, MAX_TEXT)
    }
    return this.items(chat)
  }

  /** A new turn: what was finished in earlier ones is no longer news. */
  dropCompleted(chat: string) {
    const list = this.of(chat)
    const old = this.hidden.get(chat) ?? new Set<string>()
    for (const [id, t] of list) {
      if (t.status !== 'completed') continue
      list.delete(id)
      old.add(id)
    }
    this.hidden.set(chat, old)
  }
}
