// Decides when a turn is really over.
//
// The CLI sends a `result` message when it finishes answering, but that is not always
// the end of the turn from the user's point of view. If Claude started background work
// (an agent with `run_in_background`, a background shell command), the CLI answers,
// goes quiet, and later wakes itself up when that work finishes: it runs a second
// round and sends a second `result` (with `origin.kind === 'task-notification'`).
// Closing the CLI at the first `result` therefore throws that second answer away, and
// kills the background work with it.
//
// What the CLI offers for this (measured against the real CLI):
//   - `background_tasks_changed`: the full list of live background tasks, each time it changes.
//   - `command_lifecycle`: what became of each message sent to the CLI. A message pushed
//     into a running turn ("steering") as it ends is run only after the CLI has already
//     reported "idle", so a turn also waits for those (`expect` / `settle`).
//   - `session_state_changed`: "running" / "idle". "idle" is sent once the CLI has nothing
//     queued. It is not enough alone: with a background *shell* command it is sent
//     while the command is still running (the CLI will wake up again when it ends).
// So a turn is over when the CLI is idle and no background task is alive.
//
// Pure: it only looks at messages, so it is unit-tested without running Claude.

import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'

/** The part of a result message that matters here. */
export interface ResultInfo {
  success: boolean
  /** The error text, for a failed result. */
  error?: string
  costUsd?: number
}

export class TurnEnd {
  /** Ids of the live background tasks that count (the CLI marks housekeeping ones "ambient"). */
  private live = new Set<string>()
  /** Is one of them a sub-agent? */
  private agents = false
  /** The CLI's last reported state; null until it reports one (older CLIs never do). */
  private state: 'running' | 'idle' | null = null
  private sawResult = false
  /** The first failed result, if any: later answers don't hide it. */
  private failure: ResultInfo | null = null
  private last: ResultInfo | null = null
  private finished = false
  /** Ids of messages pushed into the turn that the CLI hasn't started on or dropped yet. */
  private expected = new Set<string>()
  /** Claude has answered in the round that is still going (a result came and the CLI isn't idle yet). */
  private answered = false
  /** The CLI went idle after an answer with background tasks alive; `takeParked` reports it once. */
  private parked = false

  /**
   * Did Claude just finish answering while background tasks keep the turn open? True once
   * per such answer, so the app can say "finished" without the turn being over (the sound,
   * the desktop notification). A follow-up answer parks again, and says so again.
   */
  takeParked() {
    const was = this.parked
    this.parked = false
    return was
  }

  /** The user stopped Claude's answer: the next result is that answer being cut off. */
  private interrupting = false
  private cutOff = false

  /** Claude's answer is being interrupted while its background tasks carry on. */
  interrupt() {
    this.interrupting = true
  }

  /** Was the last answer one the user stopped (so no later round has answered since)? */
  get stopped() {
    return this.cutOff
  }

  /** How the CLI last said it was: "idle" once it has nothing to do but wait. */
  get idle() {
    return this.state === 'idle'
  }

  /** A message was pushed into the turn: it isn't over until the CLI has dealt with it. */
  expect(messageId: string) {
    this.expected.add(messageId)
  }

  /** The CLI started on a pushed message, or dropped it. */
  settle(messageId: string) {
    this.expected.delete(messageId)
  }

  /** Nothing keeps the turn open once the CLI is idle. */
  private get quiet() {
    return this.live.size === 0 && this.expected.size === 0
  }

  /** How many background tasks are alive now. */
  get background() {
    return this.live.size
  }

  /** Has the whole turn ended (including any follow-up rounds)? */
  get done() {
    return this.finished
  }

  /** How the turn went: the first failure, else the last result. Null if there was no result. */
  get outcome(): ResultInfo | null {
    return this.failure ?? this.last
  }

  /**
   * Take the next message from the CLI. Returns true when this message made the turn end.
   * Only an "idle" report (or, for a CLI that sends none, a result) can end the turn:
   * when the last task ends, the CLI's own "running" report follows right behind it, so
   * the task list going empty must not count by itself.
   */
  take(m: SDKMessage): boolean {
    if (this.finished) return false

    if (m.type === 'system' && m.subtype === 'background_tasks_changed') {
      const tasks = m.tasks.filter((t) => !t.ambient)
      this.live = new Set(tasks.map((t) => t.task_id))
      this.agents = tasks.some((t) => t.task_type === 'local_agent')
      return false
    }

    if (m.type === 'system' && m.subtype === 'session_state_changed') {
      this.state = m.state === 'idle' ? 'idle' : 'running' // "requires_action" is still a running turn
      if (m.state === 'idle' && this.sawResult && this.quiet) return (this.finished = true)
      if (m.state === 'idle') {
        if (this.answered && this.live.size > 0) this.parked = true
        this.answered = false
      }
      return false
    }

    if (m.type === 'result') {
      // An answer the user stopped ends in an error, which isn't a failure of the turn.
      this.cutOff = this.interrupting
      this.interrupting = false
      const info: ResultInfo =
        this.cutOff || (m.subtype === 'success' && !m.is_error)
          ? { success: true, costUsd: m.total_cost_usd }
          : { success: false, error: m.subtype === 'success' ? m.result : m.errors.join('\n') || m.subtype, costUsd: m.total_cost_usd }
      // The empty result the CLI sends for a notification it was holding from an earlier
      // run (after Tinkr was closed, say) is not the answer to this message.
      const fromNotification = m.origin?.kind === 'task-notification'
      if (this.state !== null || !fromNotification) {
        this.sawResult = true
        this.answered = true
        this.last = info
        if (!info.success) this.failure ??= info
      }
      // The CLI sends no "idle" while background agents run, or after an interrupted answer
      // with tasks left, so the answer itself says Claude is waiting. It reports "running"
      // again when it takes up more work.
      const waiting = this.cutOff ? this.live.size > 0 : this.agents
      if (this.state !== null && waiting && this.expected.size === 0) {
        this.state = 'idle'
        this.answered = false
        this.parked = true
      }
      // A CLI that reports no state: the result is all there is to go on.
      if (this.state === null && this.sawResult && this.quiet) return (this.finished = true)
    }
    return false
  }
}
