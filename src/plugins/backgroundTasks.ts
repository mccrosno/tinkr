// Plugins' background tasks, app side: what plugin.json may declare, what the user is
// asked, and the runs themselves. The sidecar does the work (a sealed-off Claude session,
// and the file reads and writes); see sidecar/src/background.ts.
//
// A task runs only if the user allowed that declaration. Changing what it reads, writes,
// may use or which model it picks asks again.

import { prefs } from '../app/preferences'
import { reactive } from 'vue'
import type { BackgroundFileAccess, BackgroundOutcome, BackgroundRun } from '../agent/types'
import type { StepUpdate } from '@shared/protocol'
import { usePlugins } from '../stores/plugins'
import { useSettings } from '../stores/settings'
import { parentOf } from '../workspace/fs'
import { BACKGROUND_TOOLS, DATA_FOLDER, MAX_BACKGROUND_FILE, PLUGIN_ROOT, isSafeRelativePath, matchesPattern } from '@shared/background'
import type { BackgroundApi, BackgroundJob, BackgroundTaskStatus, PluginManifest } from './api'

export const BACKGROUND_LIMITS = {
  tasks: 5,
  prompt: 20_000,
  schema: 20_000,
  /** Runs of one plugin waiting for the one before. */
  queued: 10,
  /** Runs one plugin may start until Tinkr is restarted, against a loop spending the plan. */
  runs: 40,
}

export interface TaskDeclaration {
  id: string
  title: string
  description: string
  reads: string[]
  writes: string[]
  tools: string[]
  model?: string
}

/** The app's way to the sidecar. */
export interface BackgroundBackend {
  run(run: BackgroundRun): { done: Promise<BackgroundOutcome>; cancel(): void }
  file(access: BackgroundFileAccess): Promise<string | null>
}

let backend: BackgroundBackend | null = null
export const setBackgroundBackend = (next: BackgroundBackend | null) => {
  backend = next
}

const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

function patterns(value: unknown, what: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > 10) throw new Error(`"${what}" should be a list of at most 10 patterns`)
  return value.map((p) => {
    if (typeof p !== 'string' || !p.startsWith(PLUGIN_ROOT) || !isSafeRelativePath(p.slice(PLUGIN_ROOT.length))) {
      throw new Error(`"${what}": ${JSON.stringify(p)} should start with "${PLUGIN_ROOT}" and stay inside that folder`)
    }
    return p
  })
}

function declaration(raw: unknown): TaskDeclaration {
  const t = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const id = typeof t.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(t.id) ? t.id : null
  if (!id) throw new Error('each task needs an "id" of letters, digits, "-" or "_"')
  const reads = patterns(t.reads, 'reads')
  const writes = patterns(t.writes, 'writes')
  const outside = writes.find((p) => !p.startsWith(PLUGIN_ROOT + DATA_FOLDER))
  if (outside) throw new Error(`"writes": ${outside} should be under "${PLUGIN_ROOT}${DATA_FOLDER}"`)
  const tools = t.tools === undefined ? [] : t.tools
  if (!Array.isArray(tools) || !tools.every((x) => (BACKGROUND_TOOLS as readonly unknown[]).includes(x))) {
    throw new Error(`"tools" can only list ${BACKGROUND_TOOLS.join(', ')}`)
  }
  if (tools.some((x) => x !== 'Read') && !reads.includes(`${PLUGIN_ROOT}**`)) throw new Error(`Glob and Grep need "${PLUGIN_ROOT}**" in "reads"`)
  const model = t.model === undefined ? undefined : text(t.model, 80)
  if (model === null) throw new Error('"model" should be a model\'s name, such as "sonnet"')
  return {
    id,
    title: text(t.title, 100) ?? id,
    description: text(t.description, 600) ?? '',
    reads,
    writes,
    tools: [...new Set(tools as string[])],
    ...(model ? { model } : {}),
  }
}

/** The tasks plugin.json declares (it's written by hand: bad ones are reported and left out). */
export function declaredTasks(manifest: PluginManifest): { tasks: TaskDeclaration[]; problems: string[] } {
  const raw: unknown = manifest.backgroundTasks
  const tasks: TaskDeclaration[] = []
  const problems: string[] = []
  if (raw === undefined) return { tasks, problems }
  if (!Array.isArray(raw)) return { tasks, problems: ['"backgroundTasks" should be a list'] }
  for (const [i, item] of raw.slice(0, BACKGROUND_LIMITS.tasks).entries()) {
    try {
      const task = declaration(item)
      if (tasks.some((t) => t.id === task.id)) throw new Error(`"${task.id}" is listed twice`)
      tasks.push(task)
    } catch (e) {
      problems.push(`background task ${i + 1}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  if (raw.length > BACKGROUND_LIMITS.tasks) problems.push(`only the first ${BACKGROUND_LIMITS.tasks} background tasks count`)
  return { tasks, problems }
}

/** What the user agreed to: everything but the wording. */
export const taskFingerprint = ({ reads, writes, tools, model }: TaskDeclaration) => JSON.stringify([reads, writes, tools, model ?? null])

export function taskStatus(plugin: string, task: TaskDeclaration): 'allowed' | 'refused' | 'ask' {
  const answer = useSettings().backgroundAnswer(plugin, task.id)
  if (!answer || answer.as !== taskFingerprint(task)) return 'ask'
  return answer.allowed ? 'allowed' : 'refused'
}

export function answerTask(plugin: string, task: TaskDeclaration, allowed: boolean) {
  useSettings().setBackgroundAnswer(plugin, task.id, { allowed, as: taskFingerprint(task) })
  if (!allowed) cancelRuns(plugin, task.id)
}

export function taskPrompt(manifest: PluginManifest, task: TaskDeclaration) {
  const name = manifest.displayName ?? manifest.name
  const list = (items: string[]) => (items.length ? items.map((p) => p.replace(PLUGIN_ROOT, '')).join(', ') : 'nothing')
  return {
    title: 'Background task',
    message:
      `The plugin "${name}" wants to run Claude in the background:\n\n` +
      `${task.title}\n${task.description}\n\n` +
      `It can do this on its own, without asking each time, and it uses your Claude plan's limits.\n\n` +
      `In another plugin's folder, Claude may read: ${list(task.reads)}\n` +
      `The plugin may save files there: ${list(task.writes)}\n` +
      `Claude's tools: ${task.tools.join(', ') || 'none'}; model: ${task.model ? `${task.model}, or a stronger one if its answer is no good` : 'the cheapest that manages it (up to Opus)'}\n\n` +
      `What Claude answers goes to "${name}". You can change this in the Plugins panel.`,
    okLabel: 'Allow',
  }
}

// --- Runs ---

export interface RunningTask {
  key: number
  plugin: string
  task: string
  title: string
  /** The plugin the run is about. */
  about: string
  queued: boolean
  stop(): void
}

/** Runs waiting or going, for the Plugins panel. */
export const backgroundRuns = reactive<RunningTask[]>([])

let nextKey = 0
const started = new Map<string, number>()
/** The end of each plugin's queue. */
const queues = new Map<string, Promise<unknown>>()

/** The models tried in turn for a task, cheapest first. */
export const MODEL_LADDER = ['haiku', 'sonnet', 'opus']
const KEY_CHOSEN = 'plugins.backgroundModels'
const KEY_WORKED = 'plugins.backgroundWorked'
const saved = (key: string) => useSettings().appValue<Record<string, string>>(key, {}) ?? {}
function save(key: string, id: string, value: string) {
  const { [id]: _old, ...rest } = saved(key)
  useSettings().setAppValue(key, value ? { ...rest, [id]: value } : rest)
}

/** The model the user fixed for a task; "" = Tinkr picks. */
export const chosenModel = (plugin: string, task: string) => saved(KEY_CHOSEN)[`${plugin}/${task}`] ?? ''
export const chooseModel = (plugin: string, task: string, model: string) => save(KEY_CHOSEN, `${plugin}/${task}`, model)

/**
 * The models to try for a run, in order. The user's choice is the only one. Otherwise it
 * starts at the one that last worked, or the one plugin.json names, or the cheapest.
 */
export function modelsToTry(chosen: string, worked: string | undefined, declared: string | undefined): string[] {
  if (chosen) return [chosen]
  if (declared && !MODEL_LADDER.includes(declared)) return [declared]
  const from = Math.max(0, MODEL_LADDER.indexOf(declared ?? ''), MODEL_LADDER.indexOf(worked ?? ''))
  return MODEL_LADDER.slice(from)
}

export interface FinishedRun {
  key: number
  plugin: string
  task: string
  title: string
  about: string
  prompt: string
  model: string
  status: 'running' | 'completed' | 'failed' | 'stopped'
  startedAt: number
  endedAt?: number
  steps: StepUpdate[]
  /** The answer, as text. */
  answer?: string
  error?: string
}

/** The latest runs, for the Tasks panel. Kept until Tinkr closes. */
export const runHistory = reactive<FinishedRun[]>([])

export function cancelRuns(plugin: string, task?: string) {
  for (const run of [...backgroundRuns]) if (run.plugin === plugin && (task === undefined || run.task === task)) run.stop()
}

/** `api.agent.background` for one plugin. `gone` says it has been unloaded. */
export function backgroundApi(plugin: string, manifest: PluginManifest, gone: () => boolean): BackgroundApi {
  const tasks = declaredTasks(manifest).tasks

  /** The task, allowed, or an error that says why not. */
  function allowed(id: string) {
    if (gone()) throw new Error('the plugin has been unloaded')
    const task = tasks.find((t) => t.id === id)
    if (!task) throw new Error(`plugin.json declares no background task "${id}"`)
    if (taskStatus(plugin, task) !== 'allowed') throw new Error(`the background task "${id}" isn't allowed (Plugins panel)`)
    return task
  }

  /** The plugins folder, for a run or a file about the plugin `name`. */
  function folderOf(name: unknown) {
    const registry = usePlugins()
    const record = typeof name === 'string' ? registry.record(name) : undefined
    if (!record || record.builtIn || !registry.dir) throw new Error(`there's no plugin "${String(name)}" in the plugins folder`)
    if (!backend) throw new Error("the agent isn't ready yet")
    // The folder holding this plugin's folder: plugins, or themes.
    return { pluginsDir: record.dir ? parentOf(record.dir) : registry.dir, plugin: record.name, backend }
  }

  async function file(id: string, target: { plugin: string; path: string }, content?: string) {
    const task = allowed(id)
    const writing = content !== undefined
    // A task may read back what it writes.
    const list = writing ? task.writes : [...task.reads, ...task.writes]
    const path = target?.path
    if (typeof path !== 'string' || !matchesPattern(path, list)) throw new Error(`the task "${id}" doesn't declare ${writing ? 'writing' : 'reading'} ${String(path)}`)
    const { pluginsDir, plugin: about, backend } = folderOf(target.plugin)
    return backend.file({ pluginsDir, plugin: about, path, patterns: list, ...(writing ? { content } : {}) })
  }

  return {
    status(id) {
      const task = tasks.find((t) => t.id === id)
      return (task ? taskStatus(plugin, task) : 'undeclared') satisfies BackgroundTaskStatus
    },

    async run(id, request) {
      const task = allowed(id)
      const { prompt, schema, check } = request ?? {}
      if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > BACKGROUND_LIMITS.prompt) {
        throw new Error(`"prompt" should be text of at most ${BACKGROUND_LIMITS.prompt} characters`)
      }
      if (!schema || typeof schema !== 'object' || Array.isArray(schema) || schema.type !== 'object' || JSON.stringify(schema).length > BACKGROUND_LIMITS.schema) {
        throw new Error('"schema" should be a JSON schema with "type": "object"')
      }
      const { pluginsDir, plugin: about, backend } = folderOf(request.plugin)
      if (backgroundRuns.filter((r) => r.plugin === plugin && r.queued).length >= BACKGROUND_LIMITS.queued) throw new Error('too many background runs are waiting')
      const count = started.get(plugin) ?? 0
      if (count >= BACKGROUND_LIMITS.runs) throw new Error(`this plugin has started ${count} background runs; restart Tinkr for more`)
      started.set(plugin, count + 1)

      let cancel = () => {}
      let stopped = false
      let settle: (outcome: BackgroundOutcome) => void = () => {}
      const done = new Promise<BackgroundOutcome>((resolve) => (settle = resolve))
      const key = ++nextKey
      const finish = (outcome: BackgroundOutcome) => {
        const at = backgroundRuns.findIndex((r) => r.key === key)
        if (at >= 0) backgroundRuns.splice(at, 1)
        settle(outcome)
      }
      const stop = () => {
        if (stopped) return
        stopped = true
        cancel()
        // Answered at once: a queued run has nothing to wait for, and the sidecar drops the rest.
        finish({ ok: false, cancelled: true })
      }
      backgroundRuns.push({ key, plugin, task: id, title: task.title, about, queued: true, stop })
      const log = (level: 'info' | 'warn', message: string) => usePlugins().addLog(plugin, level, message)
      // One run per plugin at a time.
      const turn = (queues.get(plugin) ?? Promise.resolve()).then(async () => {
        if (stopped) return
        const entry = backgroundRuns.find((r) => r.key === key)
        if (entry) entry.queued = false
        log('info', `background task "${task.title}" started (about ${about})`)
        const record = reactive<FinishedRun>({ key, plugin, task: id, title: task.title, about, prompt, model: '', status: 'running', startedAt: Date.now(), steps: [] })
        runHistory.unshift(record)
        const most = prefs.tasksHistory.get()
        if (runHistory.length > most) runHistory.length = most
        const end = (status: FinishedRun['status']) => Object.assign(record, { status, endedAt: Date.now() })
        try {
          const chosen = chosenModel(plugin, id)
          const models = modelsToTry(chosen, saved(KEY_WORKED)[`${plugin}/${id}`], task.model)
          // A copy of the schema: the plugin's own object may be live or hold what can't be sent.
          const shape = JSON.parse(JSON.stringify(schema))
          let cost: number | undefined
          for (const [i, model] of models.entries()) {
            record.model = model
            const running = backend.run({ pluginsDir, plugin: about, prompt, schema: shape, tools: task.tools, reads: task.reads, model })
            cancel = running.cancel
            const { steps = [], badAnswer, ...outcome } = await running.done
            record.steps = steps
            if (outcome.costUsd !== undefined) cost = (cost ?? 0) + outcome.costUsd
            const price = cost === undefined ? '' : `, about $${cost.toFixed(3)}`
            if (stopped) {
              end('stopped')
              return log('info', `background task "${task.title}" stopped${price}`)
            }
            let refused = false
            try {
              refused = outcome.ok && check?.(outcome.result) === false
            } catch (e) {
              log('warn', `background task "${task.title}": its check threw: ${e instanceof Error ? e.message : String(e)}`)
              refused = true
            }
            if ((badAnswer || refused) && i < models.length - 1) {
              log('info', `background task "${task.title}": ${model}'s answer wasn't usable, trying ${models[i + 1]}`)
              continue
            }
            record.answer = outcome.ok ? JSON.stringify(outcome.result, null, 2) : undefined
            record.error = outcome.error ?? (refused ? "the plugin didn't accept the answer" : undefined)
            end(outcome.ok && !refused ? 'completed' : 'failed')
            if (outcome.ok && !refused && !chosen) save(KEY_WORKED, `${plugin}/${id}`, model)
            log(outcome.ok ? 'info' : 'warn', `background task "${task.title}" ${outcome.ok ? 'finished' : `failed: ${outcome.error ?? 'stopped'}`} on ${model}${price}`)
            // The plugin judged the last answer itself, so it still gets it.
            return finish({ ...outcome, ...(cost === undefined ? {} : { costUsd: cost }) })
          }
        } catch (e) {
          record.error = e instanceof Error ? e.message : String(e)
          end('failed')
          finish({ ok: false, error: record.error })
        }
      })
      queues.set(plugin, turn)
      return { done, cancel: stop } satisfies BackgroundJob
    },

    readFile: (id, target) => file(id, target),

    async writeFile(id, target, content) {
      if (typeof content !== 'string' || content.length > MAX_BACKGROUND_FILE) throw new Error('writeFile takes text of at most 1 MB')
      await file(id, target, content)
    },
  }
}
