// Follows the background tasks and sub-agents of a turn, from the CLI's `task_*` messages.
//
// The CLI reports a task in pieces: `task_started` (what it is), `task_progress` (token and
// tool counts, the latest tool), `task_updated` (a patch: status, description) and
// `task_notification` (how it ended). The app wants one picture per task, so this keeps the
// latest state of each and returns it whenever a message changes it.
//
// Pure: it only looks at messages, so it is unit-tested without running Claude.

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { TaskInfo } from '../../shared/protocol'

/** The tasks that count as work the user would want to look at (not the CLI's housekeeping). */
export class TaskTracker {
  private tasks = new Map<string, TaskInfo>()

  constructor(private now: () => number = Date.now) {}

  /** Every task seen so far, in the order they started. */
  get all(): TaskInfo[] {
    return [...this.tasks.values()]
  }

  /** Note the model a task's own messages name. Returns the task if that is news. */
  ranOn(toolUseId: string, model: string | undefined): TaskInfo | null {
    const task = model ? this.all.find((t) => t.toolUseId === toolUseId) : undefined
    if (!task || task.model) return null
    task.model = model
    return { ...task }
  }

  /** Take the next message. Returns the task it changed (a copy), or null if it changed none. */
  take(m: SDKMessage): TaskInfo | null {
    if (m.type !== 'system') return null

    if (m.subtype === 'task_started') {
      // Housekeeping tasks (the CLI marks them "ambient") aren't kept, so later messages about them are ignored.
      if (m.ambient || m.skip_transcript) return null
      const task: TaskInfo = {
        id: m.task_id,
        toolUseId: m.tool_use_id,
        kind: m.task_type ?? (m.subagent_type ? 'local_agent' : 'task'),
        agentType: m.subagent_type,
        description: m.description,
        prompt: m.prompt,
        status: 'running',
        background: m.is_backgrounded === true,
        parentTaskId: m.parent_task_id,
        startedAt: this.now(),
      }
      this.tasks.set(task.id, task)
      return { ...task }
    }

    if (m.subtype === 'task_progress') {
      const task = this.tasks.get(m.task_id)
      if (!task) return null
      task.tokens = m.usage.total_tokens
      task.toolUses = m.usage.tool_uses
      if (m.last_tool_name) task.lastTool = m.last_tool_name
      if (m.summary) task.summary = m.summary
      // A sub-agent's progress describes its current step. Its name stays the one it started with.
      if (m.description) {
        if (task.kind === 'local_agent') task.activity = m.description
        else task.description = m.description
      }
      return { ...task }
    }

    if (m.subtype === 'task_updated') {
      const task = this.tasks.get(m.task_id)
      if (!task) return null
      const { patch } = m
      if (patch.status) task.status = patch.status === 'killed' ? 'stopped' : patch.status === 'pending' ? 'running' : patch.status
      if (patch.description) task.description = patch.description
      if (patch.is_backgrounded !== undefined) task.background = patch.is_backgrounded
      if (patch.error) task.error = patch.error
      if (patch.end_time !== undefined) task.endedAt = patch.end_time
      if (task.status !== 'running' && task.status !== 'paused') task.endedAt ??= this.now()
      return { ...task }
    }

    if (m.subtype === 'task_notification') {
      const task = this.tasks.get(m.task_id)
      if (!task) return null
      task.status = m.status
      task.endedAt ??= this.now()
      // A sub-agent that hands its report straight to Claude has only a note to Claude here.
      // Without a summary the panel says how the task ended.
      if (m.summary?.startsWith("This agent's report was delivered to you")) delete task.summary
      else if (m.summary) task.summary = m.summary
      if (m.usage) {
        task.tokens = m.usage.total_tokens
        task.toolUses = m.usage.tool_uses
      }
      return { ...task }
    }

    return null
  }

  /** The turn is over: anything still marked running was cut off. */
  settle(): TaskInfo[] {
    const changed: TaskInfo[] = []
    for (const task of this.tasks.values()) {
      if (task.status !== 'running' && task.status !== 'paused') continue
      task.status = 'stopped'
      task.endedAt = this.now()
      changed.push({ ...task })
    }
    return changed
  }
}
