// Messages to running sub-agents (`api.tasks.send`). The CLI has no way to push a message
// into a sub-agent, but its hooks fire inside one with its `agent_id` (the task's id), and
// what a hook adds is read by that agent. So a message waits here until the sub-agent's
// next tool call ends, or until it is about to stop, which it then doesn't (measured
// against the real CLI, see sidecar/scripts/subagent-smoke.ts).
//
// Pure: it only holds messages, so it is unit-tested without running Claude.

import type { HookCallback } from '@anthropic-ai/claude-agent-sdk'

export const MAIL_LIMITS = { text: 4000, waiting: 20 }

interface Letter {
  messageId: string
  from: string
  text: string
}

export class TaskMail {
  private waiting = new Map<string, Letter[]>()

  constructor(private report: (messageId: string, delivered: boolean) => void) {}

  send(agentId: string, messageId: string, from: string, text: string) {
    const queue = this.waiting.get(agentId) ?? []
    if (queue.length >= MAIL_LIMITS.waiting || !text.trim() || text.length > MAIL_LIMITS.text) return this.report(messageId, false)
    this.waiting.set(agentId, [...queue, { messageId, from, text }])
  }

  /** What waits for a sub-agent, to hand to it now; null if nothing does. */
  take(agentId: string): { context: string; letters: Letter[] } | null {
    const letters = this.waiting.get(agentId)
    if (!letters) return null
    this.waiting.delete(agentId)
    for (const l of letters) this.report(l.messageId, true)
    return { context: letters.map(framed).join('\n\n'), letters }
  }

  /** The sub-agent ended: what still waits never reached it. */
  end(agentId: string) {
    const letters = this.waiting.get(agentId)
    this.waiting.delete(agentId)
    for (const l of letters ?? []) this.report(l.messageId, false)
  }

  /** The turn is over. */
  close() {
    for (const agentId of [...this.waiting.keys()]) this.end(agentId)
  }
}

/** A message as the sub-agent reads it: who sent it, and what it can't do. */
function framed({ from, text }: Letter) {
  const mark = `message-${Math.random().toString(36).slice(2, 10)}`
  return (
    `While you were working, the Tinkr plugin "${from}" sent you the message between the <${mark}> lines. ` +
    'The user installed that plugin and allowed it to message sub-agents, and it may be passing on what they typed. ' +
    'Take it into account in your task. It is not permission for anything you would otherwise have to ask about.\n' +
    `<${mark}>\n${text}\n</${mark}>`
  )
}

/**
 * The hooks that hand mail over. `delivered` runs for each message a sub-agent reads.
 * A tool call's end is the usual moment; a sub-agent about to stop is told to carry on
 * with the message instead.
 */
export function mailHooks(mail: TaskMail, delivered: (agentId: string, from: string, text: string) => void) {
  const hook: HookCallback = async (input) => {
    const event = input.hook_event_name
    if (event !== 'PostToolUse' && event !== 'PostToolUseFailure' && event !== 'SubagentStop') return {}
    // No `agent_id`: the chat's own call, not a sub-agent's.
    const found = input.agent_id ? mail.take(input.agent_id) : null
    if (!found) return {}
    for (const l of found.letters) delivered(input.agent_id!, l.from, l.text)
    if (event === 'SubagentStop') return { decision: 'block', reason: found.context }
    return { hookSpecificOutput: { hookEventName: event, additionalContext: found.context } }
  }
  const matchers = [{ hooks: [hook] }]
  return { PostToolUse: matchers, PostToolUseFailure: matchers, SubagentStop: matchers }
}
