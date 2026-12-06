// Claude's own to-do list (the TodoWrite tool) as the chat shows it: checked, since the
// input comes from the model. Pure, tested in test/todos.test.ts.

import type { TodoItem } from '../../shared/protocol'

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
