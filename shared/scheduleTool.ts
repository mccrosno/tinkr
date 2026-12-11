// What the agent's change_schedule and change_chat ask for. The app does the work (src/app/scheduleTool.ts,
// src/app/chatTool.ts); the sidecar only gates them.

/** What `change_schedule` can do. */
export const SCHEDULE_OPS = ['create', 'edit', 'pause', 'resume', 'delete', 'run_now'] as const
export type ScheduleOp = (typeof SCHEDULE_OPS)[number]

/**
 * Asked about every time, in every mode: a schedule starts chats later with nobody there, so
 * what it asks and when is looked at before it exists (create, edit), and running one starts a chat now.
 */
export const RISKY_SCHEDULE_OPS: readonly ScheduleOp[] = ['create', 'edit', 'run_now']

/** How often, as the schedule form offers it: every N hours, days or weeks. */
export interface ScheduleRepeatAsk {
  unit: 'hours' | 'days' | 'weeks'
  every: number
  /** For weeks: the days of the week (0 is Sunday). Left out, Monday to Friday. */
  days?: number[]
  /** A time of day such as "8:00", for days and weeks. */
  at?: string
}

export interface ScheduleChange {
  op: ScheduleOp
  /** A schedule's id or its exact name. Not needed for `create`. */
  schedule?: string
  name?: string
  prompt?: string
  /** A folder path; "" for a chat without one. Left out on create, the asking chat's folder. */
  folder?: string
  agent?: string
  model?: string
  /** Never auto: nobody is there to watch it. */
  mode?: 'default' | 'plan'
  repeat?: ScheduleRepeatAsk
}

/** What `change_chat` can do to a chat. */
export const CHAT_OPS = ['pin', 'unpin', 'set_model', 'set_effort', 'set_folder'] as const
export type ChatOp = (typeof CHAT_OPS)[number]

export interface ChatChange {
  op: ChatOp
  /** A session id from chats_search, or the id start_chat returned; left out, the asking chat. */
  chatId?: string
  /** set_model: a model value from the picker ("default" or an id). set_effort: low, medium, high, xhigh, max or "default". set_folder: a full path. */
  value?: string
}
