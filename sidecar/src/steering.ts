// "Steering": messages the user sends while a turn runs. The CLI queues them and reads
// each at its next step. What it does with them was measured against the real CLI (see
// SPEC.md "Steering notes" and sidecar/scripts/steer-smoke.ts).

import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { SteerState } from '../../shared/protocol'
import type { ContentBlock } from './attachments'
import type { InputStream } from './inputStream'
import type { TurnEnd } from './turnEnd'

/** What the CLI lists in its init message if it reports what became of each message. */
const LIFECYCLE = 'msg_lifecycle_v1'

export class Steering {
  /** Messages pushed that the CLI hasn't started on yet. */
  private waiting = new Set<string>()
  /** Ones being taken back, with what to report for it. */
  private withdrawing = new Map<string, SteerState>()
  /** False until the CLI says it reports on messages; without that they can't be followed. */
  private supported = false
  private closed = false
  private cancel: ((messageId: string) => Promise<boolean>) | null = null

  constructor(
    private input: InputStream<SDKUserMessage>,
    private end: TurnEnd,
    private report: (messageId: string, state: SteerState) => void,
  ) {}

  /** The running query, for taking messages back. */
  attach(query: object) {
    // The SDK has this method but leaves it out of its public type.
    const q = query as { cancelAsyncMessage?: (id: string) => Promise<boolean> }
    this.cancel = q.cancelAsyncMessage ? (id) => q.cancelAsyncMessage!(id) : null
  }

  send(messageId: string, content: ContentBlock[]) {
    if (this.closed || !this.supported) return this.report(messageId, 'returned')
    this.waiting.add(messageId)
    this.end.expect(messageId)
    const uuid = messageId as SDKUserMessage['uuid']
    this.input.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, uuid })
  }

  /** Look at each message from the CLI, before `TurnEnd` does. */
  take(m: SDKMessage) {
    const event = m as { type: string; subtype?: string; capabilities?: string[]; command_uuid?: string; state?: string }
    if (event.type === 'system' && event.subtype === 'init') {
      this.supported = event.capabilities?.includes(LIFECYCLE) === true
      return
    }
    if (event.type !== 'command_lifecycle' || !event.command_uuid || event.state === 'queued') return
    // "started" (or already "completed"): Claude has it. Anything else: it was dropped.
    const taken = event.state === 'started' || event.state === 'completed'
    this.done(event.command_uuid, taken ? 'taken' : (this.withdrawing.get(event.command_uuid) ?? 'returned'))
  }

  /** Take one back. If Claude already has it, its "taken" report says so. */
  async withdraw(messageId: string, state: SteerState = 'withdrawn') {
    if (!this.waiting.has(messageId) || !this.cancel) return
    // The CLI reports "cancelled" before it answers, so say what that will mean first.
    this.withdrawing.set(messageId, state)
    // If this fails it stays waiting: the CLI will report what happened to it.
    if (await this.cancel(messageId).catch(() => false)) this.done(messageId, state)
    else this.withdrawing.delete(messageId)
  }

  /** The turn is being stopped: take back everything unread. */
  async withdrawAll() {
    await Promise.all([...this.waiting].map((id) => this.withdraw(id, 'returned')))
  }

  /** The turn is over: whatever is still waiting never reached Claude. */
  close() {
    this.closed = true
    for (const id of [...this.waiting]) this.done(id, 'returned')
  }

  private done(messageId: string, state: SteerState) {
    if (!this.waiting.delete(messageId)) return
    this.withdrawing.delete(messageId)
    this.end.settle(messageId)
    this.report(messageId, state)
  }
}
