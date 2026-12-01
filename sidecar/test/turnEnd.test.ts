import { describe, expect, test } from 'bun:test'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { TurnEnd } from '../src/turnEnd'

// The messages below are the ones the real CLI sent in the probes recorded in SPEC.md
// ("Background work notes"), cut down to the fields TurnEnd reads.
const as = (m: unknown) => m as SDKMessage
const state = (s: 'running' | 'idle') => as({ type: 'system', subtype: 'session_state_changed', state: s })
const tasks = (...ids: string[]) =>
  as({ type: 'system', subtype: 'background_tasks_changed', tasks: ids.map((task_id) => ({ task_id, task_type: 'local_bash', description: '' })) })
const result = (extra: Record<string, unknown> = {}) =>
  as({ type: 'result', subtype: 'success', is_error: false, result: '', total_cost_usd: 0.01, ...extra })
const fromNotification = { origin: { kind: 'task-notification' } }

/** Feed messages in order; returns the index at which the turn ended, or -1. */
function run(messages: SDKMessage[], end = new TurnEnd()) {
  return messages.findIndex((m) => end.take(m))
}

describe('TurnEnd', () => {
  test('an ordinary turn ends when the CLI goes idle after its result', () => {
    const end = new TurnEnd()
    expect(run([state('running'), result(), state('idle')], end)).toBe(2)
    expect(end.outcome?.success).toBe(true)
  })

  test('background command: idle with the command still running does not end the turn', () => {
    const end = new TurnEnd()
    const first = [state('running'), tasks('b1'), result(), state('idle')]
    expect(run(first, end)).toBe(-1)
    expect(end.background).toBe(1)
    // The command ends: the task list empties, and the CLI's own "running" follows at once.
    // The empty list alone must not end the turn.
    expect(end.take(tasks())).toBe(false)
    expect(end.take(state('running'))).toBe(false)
    expect(end.take(result(fromNotification))).toBe(false)
    expect(end.take(state('idle'))).toBe(true)
  })

  test('background agent that finishes before the first result: the follow-up round is still waited for', () => {
    const end = new TurnEnd()
    // No idle between the two results, so nothing ends the turn at the first one.
    expect(run([state('running'), tasks('a1'), tasks(), result(), result(fromNotification), state('idle')], end)).toBe(5)
  })

  test('work started in a follow-up round holds the turn open again', () => {
    const end = new TurnEnd()
    expect(run([state('running'), tasks('b1'), result(), state('idle'), tasks(), state('running'), tasks('b2'), result(fromNotification), state('idle')], end)).toBe(-1)
    expect(end.take(tasks())).toBe(false)
    expect(run([state('running'), result(fromNotification), state('idle')], end)).toBe(2)
  })

  test('the empty result for a notification held over from an earlier run is not the answer', () => {
    const end = new TurnEnd()
    // Measured after resuming a chat whose command was cut off: an empty notification
    // result arrives first, and the answer to the user's message after it.
    expect(run([state('running'), result({ origin: { kind: 'task-notification' } }), result({ result: '4' }), state('idle')], end)).toBe(3)
  })

  test('ambient housekeeping tasks do not hold the turn open', () => {
    const end = new TurnEnd()
    const ambient = as({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'w', task_type: 'watcher', description: '', ambient: true }] })
    expect(run([state('running'), ambient, result(), state('idle')], end)).toBe(3)
    expect(end.background).toBe(0)
  })

  test('a failure is kept even if a later round succeeds', () => {
    const end = new TurnEnd()
    const failed = as({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['boom'], total_cost_usd: 0.02 })
    run([state('running'), failed, result(fromNotification), state('idle')], end)
    expect(end.outcome).toMatchObject({ success: false, error: 'boom' })
  })

  test('a CLI that reports no state: the result ends the turn, unless tasks are alive or it is a held notification', () => {
    expect(run([result()])).toBe(0)
    expect(run([tasks('b1'), result()])).toBe(-1)
    expect(run([result(fromNotification), result()])).toBe(1)
  })

  test('nothing more is taken once the turn is over', () => {
    const end = new TurnEnd()
    run([state('running'), result(), state('idle')], end)
    expect(end.done).toBe(true)
    expect(end.take(state('idle'))).toBe(false)
  })
})
