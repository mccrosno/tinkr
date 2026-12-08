import { describe, expect, test } from 'bun:test'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { TaskTracker } from '../src/tasks'
import { toUsageReport } from '../src/sessionInfo'
import { toReading } from '../src/rateLimits'

// Messages as the CLI sends them; only the fields the tracker reads.
const msg = (subtype: string, fields: Record<string, unknown>) => ({ type: 'system', subtype, uuid: 'u', session_id: 's', ...fields }) as unknown as SDKMessage

const started = (over: Record<string, unknown> = {}) =>
  msg('task_started', { task_id: 'a1', tool_use_id: 'tu1', description: 'find the loader', subagent_type: 'Explore', task_type: 'local_agent', prompt: 'Look for it', is_backgrounded: false, ...over })

describe('following a task', () => {
  let t = 0
  const tracker = () => new TaskTracker(() => ++t * 1000)

  test('a start makes the task, with what it was asked', () => {
    expect(tracker().take(started())).toMatchObject({
      id: 'a1',
      toolUseId: 'tu1',
      kind: 'local_agent',
      agentType: 'Explore',
      description: 'find the loader',
      prompt: 'Look for it',
      status: 'running',
      background: false,
    })
  })

  test('progress adds the numbers and the latest tool', () => {
    const k = tracker()
    k.take(started())
    const task = k.take(msg('task_progress', { task_id: 'a1', description: 'find the loader', usage: { total_tokens: 900, tool_uses: 3, duration_ms: 10 }, last_tool_name: 'Grep', summary: 'Searching the config code' }))
    expect(task).toMatchObject({ tokens: 900, toolUses: 3, lastTool: 'Grep', summary: 'Searching the config code' })
  })

  test('an update patch changes the status and whether it runs on its own', () => {
    const k = tracker()
    k.take(started())
    expect(k.take(msg('task_updated', { task_id: 'a1', patch: { is_backgrounded: true } }))).toMatchObject({ background: true, status: 'running' })
    const killed = k.take(msg('task_updated', { task_id: 'a1', patch: { status: 'killed' } }))
    expect(killed?.status).toBe('stopped')
    expect(killed?.endedAt).toBeDefined()
  })

  test('the notification says how it ended', () => {
    const k = tracker()
    k.take(started())
    const task = k.take(msg('task_notification', { task_id: 'a1', status: 'completed', summary: 'Found it', output_file: '/x', usage: { total_tokens: 2000, tool_uses: 5, duration_ms: 1 } }))
    expect(task).toMatchObject({ status: 'completed', summary: 'Found it', tokens: 2000, toolUses: 5 })
    expect(task?.endedAt).toBeDefined()
  })

  test('housekeeping tasks and messages about unknown tasks are ignored', () => {
    const k = tracker()
    expect(k.take(started({ ambient: true }))).toBeNull()
    expect(k.take(msg('task_progress', { task_id: 'a1', description: 'x', usage: { total_tokens: 1, tool_uses: 1, duration_ms: 1 } }))).toBeNull()
    expect(k.take(msg('task_notification', { task_id: 'zzz', status: 'failed', summary: '', output_file: '' }))).toBeNull()
    expect(k.all).toEqual([])
  })

  test('other messages change nothing', () => {
    expect(tracker().take({ type: 'user' } as unknown as SDKMessage)).toBeNull()
    expect(tracker().take(msg('status', {}))).toBeNull()
  })

  test('when the turn ends, what still runs is marked stopped', () => {
    const k = tracker()
    k.take(started())
    k.take(started({ task_id: 'a2' }))
    k.take(msg('task_notification', { task_id: 'a2', status: 'completed', summary: '', output_file: '' }))
    const cut = k.settle()
    expect(cut.map((x) => `${x.id}:${x.status}`)).toEqual(['a1:stopped'])
    expect(k.settle()).toEqual([])
  })
})

describe('the usage answer', () => {
  test('becomes percentage windows in a fixed order, with per-model ones and extra usage', () => {
    const report = toUsageReport({
      session: { total_cost_usd: 0, total_api_duration_ms: 0, total_duration_ms: 0, total_lines_added: 0, total_lines_removed: 0, model_usage: {} },
      subscription_type: 'max',
      rate_limits_available: true,
      behaviors: null,
      rate_limits: {
        seven_day: { utilization: 40, resets_at: '2026-12-05T00:00:00Z' },
        five_hour: { utilization: 12, resets_at: '2026-12-01T15:00:00Z' },
        seven_day_opus: null,
        model_scoped: [{ display_name: 'Fable', utilization: 3, resets_at: null }],
        extra_usage: { is_enabled: true, monthly_limit: 100, used_credits: 7, utilization: 7, currency: 'USD' },
      },
    } as never)
    expect(report.plan).toBe('max')
    expect(report.windows.map((w) => `${w.label}=${w.used}`)).toEqual(['Current session (5 hours)=12', 'Current week=40', 'Current week (Fable)=3'])
    expect(report.extra).toEqual({ used: 7, limit: 100, currency: 'USD' })
  })

  test('without plan limits there are no windows', () => {
    const report = toUsageReport({ subscription_type: null, rate_limits_available: false, rate_limits: null } as never)
    expect(report).toEqual({ plan: null, limitsAvailable: false, windows: [] })
  })

  const event = (unifiedWindows: unknown) => ({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', unifiedWindows } })
  const readAt = Date.parse('2026-12-02T15:00:00Z')
  const seen = toReading(
    event({
      seven_day: { utilization: 0.13, resetsAt: 1796353200, status: 'allowed' },
      five_hour: { utilization: 0.29, resetsAt: 1796239200, status: 'allowed' },
    }),
    readAt,
  )
  const noLimits = { subscription_type: 'pro', rate_limits_available: true, rate_limits: null } as never

  test("without limits in the answer, uses the last turn's rate limit event", () => {
    expect(toUsageReport(noLimits, seen)).toEqual({
      plan: 'pro',
      limitsAvailable: true,
      asOf: '2026-12-02T15:00:00.000Z',
      windows: [
        { label: 'Current session (5 hours)', used: 29, resetsAt: new Date(1796239200_000).toISOString() },
        { label: 'Current week', used: 13, resetsAt: new Date(1796353200_000).toISOString() },
      ],
    })
  })

  test('limits in the answer win over the event', () => {
    const report = toUsageReport(
      { subscription_type: 'pro', rate_limits_available: true, rate_limits: { five_hour: { utilization: 50, resets_at: null } } } as never,
      seen,
    )
    expect(report.windows).toEqual([{ label: 'Current session (5 hours)', used: 50, resetsAt: null }])
    expect(report.asOf).toBeUndefined()
  })

  test('only well-formed parts of an event are read', () => {
    expect(toReading({ type: 'assistant' })).toBeNull()
    expect(toReading(event(undefined))).toBeNull()
    expect(toReading(event({ five_hour: null, seven_day: { utilization: 'lots' } }))).toBeNull()
    expect(toReading(event({ five_hour: { utilization: 0.5, resetsAt: 'soon' } }))?.windows).toEqual({ five_hour: { used: 50, resetsAt: null } })
  })
})

test("the note to Claude about a handed-back report isn't a task's summary", () => {
  const tracker = new TaskTracker()
  const say = (m: object) => tracker.take({ type: 'system', task_id: 'a1', ...m } as never)
  say({ subtype: 'task_started', description: 'Count', subagent_type: 'Explore' })
  say({ subtype: 'task_progress', summary: 'Counting', usage: { total_tokens: 1, tool_uses: 1 } })
  const done = say({ subtype: 'task_notification', status: 'completed', summary: "This agent's report was delivered to you as a message from \"a1\"." })
  expect(done?.status).toBe('completed')
  expect(done?.summary).toBeUndefined()
})
