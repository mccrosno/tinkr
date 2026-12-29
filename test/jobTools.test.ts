import { beforeEach, describe, expect, test } from 'bun:test'
import type { ClaudeToolDefinition, ClaudeToolResult } from '../src/plugins/api'
import { JOB_LIMITS, jobToolsProblem, registerJobTools, type JobClock } from '../src/plugins/jobTools'

/** A clock where sleeping waits for the test to move time. */
function fakeClock() {
  let t = 0
  const sleepers: { at: number; resolve: () => void }[] = []
  const clock: JobClock = {
    now: () => t,
    sleep: (ms, signal) =>
      new Promise<void>((resolve) => {
        const s = { at: t + ms, resolve }
        sleepers.push(s)
        signal.addEventListener('abort', () => resolve(), { once: true })
      }),
  }
  return {
    clock,
    advance(ms: number) {
      t += ms
      for (const s of sleepers.filter((x) => x.at <= t)) s.resolve()
    },
  }
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0))

describe('registerJobTools', () => {
  let tools: Map<string, ClaudeToolDefinition>
  let removed: string[]
  const reg = (tool: ClaudeToolDefinition) => {
    tools.set(tool.name, tool)
    return { dispose: () => void (removed.push(tool.name), tools.delete(tool.name)) }
  }
  const ctx = () => ({ signal: new AbortController().signal, chat: null })
  const call = (name: string, input: Record<string, unknown> = {}, signal?: AbortSignal) => Promise.resolve(tools.get(name)!.run(input, { signal: signal ?? new AbortController().signal, chat: null, taskId: null })) as Promise<ClaudeToolResult>
  beforeEach(() => {
    tools = new Map()
    removed = []
  })

  test('registers start, status and cancel; status is read only', () => {
    registerJobTools({ name: 'sim', description: 'Runs it', run: async () => 'ok' }, reg)
    expect([...tools.keys()]).toEqual(['sim_start', 'sim_status', 'sim_cancel'])
    expect(tools.get('sim_status')!.readOnly).toBe(true)
    expect(tools.get('sim_start')!.readOnly).toBeUndefined()
  })
  test('definition problems are reported', () => {
    expect(jobToolsProblem({ name: 'Bad', description: 'x', run: async () => '' })).toMatch(/lowercase/)
    expect(jobToolsProblem({ name: 'a', description: '', run: async () => '' })).toMatch(/description/)
    expect(jobToolsProblem({ name: 'a', description: 'x', input: { id: { type: 'string', description: 'x' } }, run: async () => '' })).toMatch(/status tool/)
    expect(() => registerJobTools({ name: 'x', description: 'd' } as never, reg)).toThrow(/run/)
  })
  test('start returns at once; status without waiting reports progress; finishing gives the result', async () => {
    let finishJob!: (s: string) => void
    let report!: (s: string) => void
    registerJobTools({ name: 'sim', description: 'd', run: (_i, job) => new Promise<string>((r) => { finishJob = r; report = job.progress }) }, reg)
    const started = await call('sim_start')
    expect(started.ok).toBe(true)
    expect(started.message).toContain('j1')
    await tick()
    report('run 3 of 10')
    const mid = await call('sim_status', { id: 'j1' })
    expect(mid.message).toContain('running')
    expect(mid.message).toContain('run 3 of 10')
    finishJob('Win rate 40%')
    await tick()
    const end = await call('sim_status')
    expect(end.message).toContain('done')
    expect(end.message).toContain('Win rate 40%')
  })
  test('wait_seconds returns as soon as the job says something new', async () => {
    const t = fakeClock()
    let report!: (s: string) => void
    registerJobTools({ name: 'sim', description: 'd', run: (_i, job) => new Promise<string>(() => (report = job.progress)) }, reg, t.clock)
    await call('sim_start')
    await tick()
    const waiting = call('sim_status', { wait_seconds: 20 })
    await tick()
    report('halfway')
    const answer = await waiting
    expect(answer.message).toContain('halfway')
  })
  test('wait_seconds ends at its limit, and is capped by maxWaitSeconds', async () => {
    const t = fakeClock()
    registerJobTools({ name: 'sim', description: 'd', maxWaitSeconds: 10, run: () => new Promise<string>(() => {}) }, reg, t.clock)
    await call('sim_start')
    await tick()
    const waiting = call('sim_status', { wait_seconds: 500 })
    await tick()
    t.advance(9_000)
    await tick()
    let done = false
    void waiting.then(() => (done = true))
    await tick()
    expect(done).toBe(false)
    t.advance(1_500)
    expect((await waiting).message).toContain('running')
  })
  test('a failing job is reported as failed; an {ok:false} result too', async () => {
    registerJobTools({ name: 'a', description: 'd', run: async () => { throw new Error('godot missing') } }, reg)
    await call('a_start')
    await tick()
    expect((await call('a_status')).message).toMatch(/failed[\s\S]*godot missing/)
    registerJobTools({ name: 'b', description: 'd', run: async () => ({ ok: false, message: 'nope' }) }, reg)
    await call('b_start')
    await tick()
    expect((await call('b_status')).message).toMatch(/failed[\s\S]*nope/)
  })
  test('only `concurrency` jobs run at once; the refusal names the running one', async () => {
    registerJobTools({ name: 'sim', description: 'd', run: () => new Promise<string>(() => {}) }, reg)
    await call('sim_start')
    const second = await call('sim_start')
    expect(second.ok).toBe(false)
    expect(second.message).toContain('j1')
  })
  test('cancel aborts the signal, marks the job and a second cancel is harmless', async () => {
    let aborted = false
    registerJobTools({ name: 'sim', description: 'd', run: (_i, job) => new Promise<string>((_r, rej) => job.signal.addEventListener('abort', () => { aborted = true; rej(new Error('stopped')) })) }, reg)
    await call('sim_start')
    await tick()
    expect((await call('sim_cancel')).ok).toBe(true)
    await tick()
    expect(aborted).toBe(true)
    expect((await call('sim_status')).message).toContain('cancelled')
    expect((await call('sim_cancel', { id: 'j1' })).message).toContain('already')
    expect((await call('sim_cancel')).ok).toBe(false)
  })
  test('dispose aborts running jobs and removes the tools', async () => {
    let aborted = false
    const d = registerJobTools({ name: 'sim', description: 'd', run: (_i, job) => new Promise<string>(() => job.signal.addEventListener('abort', () => (aborted = true))) }, reg)
    await call('sim_start')
    await tick()
    d.dispose()
    d.dispose()
    expect(aborted).toBe(true)
    expect(tools.size).toBe(0)
  })
  test('only the most recent finished jobs are remembered; unknown ids say so', async () => {
    registerJobTools({ name: 'sim', description: 'd', keepFinished: 2, run: async () => 'ok' }, reg)
    for (let i = 0; i < 4; i++) {
      await call('sim_start')
      await tick()
    }
    expect((await call('sim_status', { id: 'j1' })).ok).toBe(false)
    expect((await call('sim_status', { id: 'j4' })).ok).toBe(true)
    expect(JOB_LIMITS.keepMax).toBeGreaterThanOrEqual(2)
    void ctx
  })
})
