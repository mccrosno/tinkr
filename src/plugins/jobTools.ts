// `api.agent.registerJobTools`: the start / status / cancel trio every plugin that runs a
// long job for Claude ended up writing by hand (lutrosis-sim's sim_status and waitFor).
// The agent starts a job and gets an id at once, then asks for its status with
// `wait_seconds`: the call answers when the job finishes or says something new, or when
// the wait ends, so the agent never sleeps in a loop. Plain logic over `registerTool`
// (injected), so it's tested without Tinkr (test/jobTools.test.ts).

import type { ClaudeToolDefinition, ClaudeToolResult, Disposable, JobContext, JobToolsDefinition } from './api'

const NAME = /^[a-z][a-z0-9_]{0,40}$/
export const JOB_LIMITS = { concurrencyMax: 4, concurrencyDefault: 1, waitMax: 55, waitDefault: 25, keepMax: 20, keepDefault: 5, progressLines: 8, descriptionMax: 1500 } as const

type State = 'running' | 'done' | 'failed' | 'cancelled'

interface Job {
  id: string
  state: State
  startedAt: number
  endedAt: number | null
  progress: string
  /** The last few progress lines, oldest first. */
  trail: string[]
  /** Bumped by every progress line and by finishing, so a waiting status call sees a change. */
  version: number
  result: ClaudeToolResult | null
  abort: AbortController
  waiters: Set<() => void>
}

export interface JobClock {
  now(): number
  sleep(ms: number, signal: AbortSignal): Promise<void>
}

const realClock: JobClock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      const t = setTimeout(done, ms)
      function done() {
        clearTimeout(t)
        signal.removeEventListener('abort', done)
        resolve()
      }
      signal.addEventListener('abort', done, { once: true })
    }),
}

const seconds = (ms: number) => (ms / 1000).toFixed(ms < 10_000 ? 1 : 0) + ' s'

function clampInt(value: unknown, fallback: number, least: number, most: number) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(least, Math.min(most, Math.floor(value))) : fallback
}

/** Check a definition: what's wrong, or null. */
export function jobToolsProblem(def: JobToolsDefinition): string | null {
  if (!def || typeof def !== 'object') return 'registerJobTools takes a definition object'
  if (typeof def.name !== 'string' || !NAME.test(def.name)) return `name "${String(def?.name)}" should be lowercase letters, digits and "_", starting with a letter (40 at most)`
  if (typeof def.description !== 'string' || !def.description.trim()) return 'description says what the job does, for Claude'
  if (def.description.length > JOB_LIMITS.descriptionMax) return `description is longer than ${JOB_LIMITS.descriptionMax} characters`
  if (typeof def.run !== 'function') return 'run(input, job) is needed'
  for (const reserved of ['id', 'wait_seconds']) if (def.input && reserved in def.input) return `"${reserved}" is an input of the status tool: pick another name`
  return null
}

/**
 * Build the three tools. `registerTool` adds one to the plugin's tools (and is how they're
 * removed). Dispose of the result to take them away and abort what's running.
 */
export function registerJobTools(def: JobToolsDefinition, registerTool: (tool: ClaudeToolDefinition) => Disposable, clock: JobClock = realClock): Disposable {
  const bad = jobToolsProblem(def)
  if (bad) throw new Error(`api.agent.registerJobTools: ${bad}`)
  const concurrency = clampInt(def.concurrency, JOB_LIMITS.concurrencyDefault, 1, JOB_LIMITS.concurrencyMax)
  const maxWait = clampInt(def.maxWaitSeconds, JOB_LIMITS.waitDefault, 1, JOB_LIMITS.waitMax)
  const keep = clampInt(def.keepFinished, JOB_LIMITS.keepDefault, 1, JOB_LIMITS.keepMax)
  const jobs = new Map<string, Job>()
  let counter = 0
  let closed = false

  const running = () => [...jobs.values()].filter((j) => j.state === 'running')
  const latest = () => [...jobs.values()].at(-1)

  function touch(job: Job) {
    job.version++
    for (const wake of [...job.waiters]) wake()
  }

  function finish(job: Job, state: State, result: ClaudeToolResult) {
    if (job.state !== 'running') return
    job.state = state
    job.endedAt = clock.now()
    job.result = result
    touch(job)
    // Only the most recent finished jobs are kept.
    const finished = [...jobs.values()].filter((j) => j.state !== 'running')
    for (const old of finished.slice(0, Math.max(0, finished.length - keep))) jobs.delete(old.id)
  }

  function describe(job: Job, includeResult: boolean): string {
    const age = (job.endedAt ?? clock.now()) - job.startedAt
    const head = `Job ${job.id}: ${job.state} (${seconds(age)}).`
    const lines: string[] = [head]
    if (job.state === 'running') {
      lines.push(job.progress ? `Now: ${job.progress}` : 'No progress reported yet.')
      if (job.trail.length > 1) lines.push('Recently:', ...job.trail.slice(0, -1).map((t) => `  ${t}`))
      lines.push(`Ask again with ${def.name}_status and wait_seconds (up to ${maxWait}) to wait for the next change; ${def.name}_cancel stops it.`)
    } else if (includeResult && job.result) lines.push(job.result.message)
    return lines.join('\n')
  }

  const pick = (id: unknown): Job | string => {
    if (typeof id === 'string' && id) return jobs.get(id) ?? `There is no job "${id}" (finished jobs are forgotten after the ${keep} most recent). Jobs: ${[...jobs.keys()].join(', ') || 'none'}.`
    const last = latest()
    return last ?? 'No job has been started yet.'
  }

  const startTool: ClaudeToolDefinition = {
    name: `${def.name}_start`,
    description: `${def.description}\nThis starts the job and returns at once with an id. Then call ${def.name}_status with that id and wait_seconds to follow it.`,
    ...(def.input ? { input: def.input } : {}),
    maxResultChars: 2000,
    run(input, ctx) {
      if (closed) return { ok: false, message: 'The plugin was unloaded.' }
      const busy = running()
      if (busy.length >= concurrency) {
        return { ok: false, message: `${busy.length} job${busy.length === 1 ? ' is' : 's are'} already running (${busy.map((j) => j.id).join(', ')}); at most ${concurrency} at once. Use ${def.name}_status to follow ${busy.length === 1 ? 'it' : 'them'} or ${def.name}_cancel to stop ${busy.length === 1 ? 'it' : 'one'}.` }
      }
      const job: Job = { id: `j${++counter}`, state: 'running', startedAt: clock.now(), endedAt: null, progress: '', trail: [], version: 0, result: null, abort: new AbortController(), waiters: new Set() }
      jobs.set(job.id, job)
      const context: JobContext = {
        id: job.id,
        signal: job.abort.signal,
        chat: ctx.chat,
        progress(text) {
          if (job.state !== 'running') return
          const line = String(text).replace(/\s+/g, ' ').trim().slice(0, 300)
          if (!line || line === job.progress) return
          job.progress = line
          job.trail.push(line)
          if (job.trail.length > JOB_LIMITS.progressLines) job.trail.shift()
          touch(job)
        },
      }
      // The work runs on its own: the start call has already returned by the time it ends.
      Promise.resolve()
        .then(() => def.run(input, context))
        .then(
          (out) => {
            const result: ClaudeToolResult = typeof out === 'string' ? { ok: true, message: out } : out && typeof out.message === 'string' ? out : { ok: false, message: 'The job returned nothing the agent can read.' }
            if (job.abort.signal.aborted) finish(job, 'cancelled', { ok: false, message: 'Cancelled.' })
            else finish(job, result.ok ? 'done' : 'failed', result)
          },
          (e) => {
            if (job.abort.signal.aborted) finish(job, 'cancelled', { ok: false, message: 'Cancelled.' })
            else finish(job, 'failed', { ok: false, message: `Failed: ${e instanceof Error ? e.message : String(e)}` })
          },
        )
      return { ok: true, message: `Started job ${job.id}. Call ${def.name}_status with id "${job.id}" and wait_seconds (up to ${maxWait}) to follow it.` }
    },
  }

  const statusTool: ClaudeToolDefinition = {
    name: `${def.name}_status`,
    description: `Say how a ${def.name} job is going, and what it produced when it's done. With wait_seconds the call waits for the job to finish or to report something new (at most ${maxWait} s), so use that instead of asking over and over.`,
    input: {
      id: { type: 'string', description: 'The job id from the start call. Leave out for the latest job.', optional: true },
      wait_seconds: { type: 'number', description: `How long to wait for a change before answering, 0 to ${maxWait}. Default 0.`, optional: true },
    },
    readOnly: true,
    timeoutMs: (maxWait + 10) * 1000,
    ...(def.maxResultChars ? { maxResultChars: def.maxResultChars } : {}),
    async run(input, ctx) {
      const found = pick(input.id)
      if (typeof found === 'string') return { ok: false, message: found }
      const wait = clampInt(input.wait_seconds, 0, 0, maxWait)
      if (found.state === 'running' && wait > 0) {
        const seen = found.version
        const wake = new AbortController()
        const onChange = () => wake.abort()
        found.waiters.add(onChange)
        ctx.signal.addEventListener('abort', onChange, { once: true })
        try {
          if (found.version === seen) await clock.sleep(wait * 1000, wake.signal)
        } finally {
          found.waiters.delete(onChange)
          ctx.signal.removeEventListener('abort', onChange)
        }
      }
      return { ok: true, message: describe(found, true), ...(found.state !== 'running' && found.result?.attachments ? { attachments: found.result.attachments } : {}) }
    },
  }

  const cancelTool: ClaudeToolDefinition = {
    name: `${def.name}_cancel`,
    description: `Stop a running ${def.name} job.`,
    input: { id: { type: 'string', description: 'The job id. Leave out for the latest running job.', optional: true } },
    run(input) {
      const target = typeof input.id === 'string' && input.id ? jobs.get(input.id) : running().at(-1)
      if (!target) return { ok: false, message: typeof input.id === 'string' && input.id ? `There is no job "${input.id}".` : 'No job is running.' }
      if (target.state !== 'running') return { ok: true, message: `Job ${target.id} had already ${target.state === 'done' ? 'finished' : target.state}.` }
      target.abort.abort()
      finish(target, 'cancelled', { ok: false, message: 'Cancelled.' })
      return { ok: true, message: `Cancelled job ${target.id}.` }
    },
  }

  const registered = [registerTool(startTool), registerTool(statusTool), registerTool(cancelTool)]
  return {
    dispose() {
      if (closed) return
      closed = true
      for (const job of running()) {
        job.abort.abort()
        finish(job, 'cancelled', { ok: false, message: 'The plugin was unloaded.' })
      }
      for (const r of registered.reverse()) r.dispose()
    },
  }
}
