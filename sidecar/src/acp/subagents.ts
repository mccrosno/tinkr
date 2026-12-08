// Sub-agents of an ACP agent (agentclientprotocol.com, "Subagents"), turned into the same
// task and step events Claude's are, so the Tasks panel shows them alike. The agent
// announces each as a child session with `subagent_update`, then reports that session's
// work with ordinary `session/update`s. Pure; tested in test/subagents.test.ts.

import type { StepUpdate, TaskInfo } from '../../../shared/protocol'
import { STEP_LIMITS, stepInput } from '../steps'

/** How many one turn keeps, against an agent announcing without end. */
const MAX_CHILDREN = 50

interface Child {
  task: TaskInfo
  /** Text steps so far, by message id, since text arrives in pieces. */
  said: Map<string, string>
  /** Where unnumbered text goes; a tool call ends it. */
  open: number
  cancel: boolean
}

export interface ChildChange {
  task?: TaskInfo
  step?: StepUpdate
}

const textOf = (content: unknown): string =>
  (Array.isArray(content) ? content : [content]).map((c: any) => (c?.type === 'text' ? String(c.text) : '')).join('')

const STOPPED: Record<string, TaskInfo['status']> = { end_turn: 'completed', cancelled: 'stopped', error: 'failed', refusal: 'failed', max_tokens: 'failed', max_turn_requests: 'failed' }

export class Subagents {
  private children = new Map<string, Child>()

  constructor(private now: () => number = Date.now) {}

  has(sessionId: unknown): boolean {
    return typeof sessionId === 'string' && this.children.has(sessionId)
  }

  title(sessionId: string): string {
    return this.children.get(sessionId)?.task.description ?? 'Sub-agent'
  }

  /** May this one be stopped by itself? Only if the agent said so. */
  canCancel(sessionId: string): boolean {
    const child = this.children.get(sessionId)
    return !!child?.cancel && child.task.status === 'running'
  }

  running(): boolean {
    return [...this.children.values()].some((c) => c.task.status === 'running' || c.task.status === 'paused')
  }

  /** A `subagent_update`, from the session that started the child. Fields left out are unchanged. */
  announce(u: any, parent: string | null): ChildChange {
    const id = typeof u?.sessionId === 'string' ? u.sessionId : ''
    if (!id) return {}
    let child = this.children.get(id)
    if (!child) {
      if (this.children.size >= MAX_CHILDREN) return {}
      const task: TaskInfo = { id, toolUseId: id, kind: 'local_agent', description: 'Sub-agent', status: 'running', background: false, startedAt: this.now(), noStop: true, ...(parent && this.children.has(parent) ? { parentTaskId: parent } : {}) }
      child = { task, said: new Map(), open: 0, cancel: false }
      this.children.set(id, child)
    }
    const { task } = child
    const name = u.title || u.description
    if (typeof name === 'string' && name) task.description = name.slice(0, 200)
    // Capabilities are replaced as a whole, unlike the other fields.
    if ('capabilities' in u) child.cancel = !!u.capabilities?.cancel
    task.noStop = !child.cancel
    const state = u.state?.state
    if (state === 'running') [task.status, task.endedAt] = ['running', undefined]
    else if (state === 'requires_action') task.status = 'paused'
    else if (state === 'idle') {
      task.status = STOPPED[String(u.state.stopReason)] ?? 'completed'
      task.endedAt = this.now()
      if (u.state.error) task.error = String(u.state.error?.message ?? u.state.error).slice(0, 1000)
    }
    return { task: { ...task } }
  }

  /** An update in a child's own session. */
  take(sessionId: string, u: any): ChildChange {
    const child = this.children.get(sessionId)
    if (!child) return {}
    const kind = u?.sessionUpdate
    if (kind === 'session_message' || kind === 'session_message_chunk') {
      const text = textOf(u.content)
      // What it was sent is its task; what it sends is something it said.
      if (u.senderSessionId && u.senderSessionId !== sessionId) {
        const before = kind === 'session_message_chunk' ? (child.task.prompt ?? '') : ''
        if (child.task.prompt && kind === 'session_message') return {}
        child.task.prompt = (before + text).slice(0, STEP_LIMITS.text)
        return { task: { ...child.task } }
      }
      return this.say(child, `${sessionId}:${u.messageId}`, text, kind === 'session_message')
    }
    if (kind === 'agent_message_chunk') return this.say(child, `${sessionId}:${u.messageId ?? `text${child.open}`}`, textOf(u.content), false)
    if (kind === 'tool_call' || kind === 'tool_call_update') {
      child.open++
      const status = u.status === 'completed' ? 'done' : u.status === 'failed' ? 'error' : u.status ? 'running' : undefined
      const output = textOf((u.content ?? []).map((c: any) => c?.content))
      return {
        step: {
          id: `${sessionId}:${u.toolCallId}`,
          kind: 'tool',
          ...(u.kind ? { name: String(u.kind) } : {}),
          ...(u.title ? { summary: String(u.title).slice(0, 200) } : {}),
          ...(u.rawInput ? { input: stepInput(u.rawInput) } : {}),
          ...(output ? { output: output.slice(0, STEP_LIMITS.output) } : {}),
          ...(status ? { status } : {}),
        },
      }
    }
    return {}
  }

  private say(child: Child, id: string, text: string, whole: boolean): ChildChange {
    const all = ((whole ? '' : (child.said.get(id) ?? '')) + text).slice(0, STEP_LIMITS.text)
    if (!all.trim()) return {}
    child.said.set(id, all)
    return { step: { id, kind: 'text', summary: all } }
  }

  /** The connection is closing: whatever still runs ends with it. */
  settle(): TaskInfo[] {
    const cut = [...this.children.values()].filter((c) => c.task.status === 'running' || c.task.status === 'paused')
    return cut.map((c) => ({ ...Object.assign(c.task, { status: 'stopped' as const, endedAt: this.now() }) }))
  }
}
