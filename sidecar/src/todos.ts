// Claude's own to-do list (the TodoWrite tool) as the chat shows it: checked, since the
// input comes from the model. Pure, tested in test/todos.test.ts.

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

/**
 * Claude's task list as Claude Code's task tools build it up one call at a time (TaskCreate
 * adds one, TaskUpdate changes one), kept per chat so the app can be sent the whole list.
 */
export class TaskList {
  private tasks = new Map<string, Map<string, TodoItem>>()

  private of(chat: string) {
    let list = this.tasks.get(chat)
    if (!list) this.tasks.set(chat, (list = new Map()))
    return list
  }

  items(chat: string): TodoItem[] {
    return [...this.of(chat).values()].slice(0, MAX_ITEMS)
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
    for (const [id, t] of list) if (t.status === 'completed') list.delete(id)
  }
}
