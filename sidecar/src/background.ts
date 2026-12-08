// Background runs for plugins: a short Claude session apart from every chat, and the two
// file operations a plugin gets for what its task declares (see shared/background.ts).
//
// The session is sealed off from the user's setup: no settings files (so no allow rules,
// hooks, CLAUDE.md or MCP servers of theirs apply), nothing saved to the history, only
// the read-only tools the task declared, and every one of those calls is checked against
// the task's `reads`. It can't write: it answers with data in the shape asked for.

import { lstat, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { query, type HookCallback, type Options } from '@anthropic-ai/claude-agent-sdk'
import { BACKGROUND_TOOLS, DATA_FOLDER, MAX_BACKGROUND_FILE, PLUGIN_ROOT, matchesPattern } from '../../shared/background'
import type { BackgroundFileRequest, BackgroundRunRequest, BackgroundOutcome, StepUpdate } from '../../shared/protocol'
import { resultOf } from './savedTasks'
import { STEP_LIMITS, stepInput } from './steps'
import { describeTool } from './tools'
import { baseOptions } from './agent'

/** The tool the SDK has Claude answer with when a JSON shape is asked for. */
const ANSWER_TOOL = 'StructuredOutput'

const MAX_TURNS = 30
const RUN_TIMEOUT_MS = 5 * 60_000

/** The plugin's folder. The name must be one folder directly inside the plugins folder. */
export function pluginFolder(pluginsDir: string, plugin: string) {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(plugin) || /[. ]$/.test(plugin)) throw new Error(`"${plugin}" isn't a plugin folder's name`)
  return join(resolve(pluginsDir), plugin)
}

/**
 * Refuse a path that goes through a link below the plugin's folder: a link could lead
 * anywhere on the machine. (The plugin folder itself may be a link, as a developer's
 * checkout often is.) Parts that don't exist yet are fine.
 */
async function refuseLinks(folder: string, parts: string[]) {
  let path = folder
  for (const part of parts) {
    path = join(path, part)
    let info
    try {
      info = await lstat(path)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
      throw e
    }
    if (info.isSymbolicLink()) throw new Error(`${parts.join('/')} goes through a link, which isn't allowed`)
  }
}

/** `readFile` (resolves to null if there's no such file) and `writeFile` (when `content` is given). */
export async function backgroundFile(request: Omit<BackgroundFileRequest, 'type' | 'requestId'>): Promise<string | null> {
  const { pluginsDir, plugin, path, patterns, content } = request
  const writing = content !== undefined
  if (!matchesPattern(path, patterns)) throw new Error(`the task doesn't declare ${writing ? 'writing' : 'reading'} ${path}`)
  if (writing && !path.startsWith(DATA_FOLDER)) throw new Error(`only files under ${DATA_FOLDER} can be written`)
  const folder = pluginFolder(pluginsDir, plugin)
  // Never creates a plugin folder: the plugin has to exist.
  if (!(await stat(folder)).isDirectory()) throw new Error(`there's no plugin "${plugin}"`)
  await refuseLinks(folder, path.split('/'))
  const file = join(folder, ...path.split('/'))
  if (writing) {
    if (content.length > MAX_BACKGROUND_FILE) throw new Error('the file is too big')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, content, 'utf8')
    return null
  }
  try {
    if ((await stat(file)).size > MAX_BACKGROUND_FILE) throw new Error('the file is too big')
    return await readFile(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

/** Why a tool call in a background run is refused, or null if it may run. */
export async function refusal(toolName: string, input: unknown, folder: string, tools: readonly string[], reads: readonly string[]): Promise<string | null> {
  if (toolName === ANSWER_TOOL) return null
  const allowed = (BACKGROUND_TOOLS as readonly string[]).includes(toolName) && tools.includes(toolName)
  if (!allowed) return `This background task can't use ${toolName}.`
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const target = toolName === 'Read' ? i.file_path : (i.path ?? folder)
  if (typeof target !== 'string' || !target) return 'No path was given.'
  const path = resolve(folder, target)
  const rel = relative(folder, path)
  if (rel.startsWith('..') || isAbsolute(rel)) return `Only files in ${folder} can be read.`
  const parts = rel ? rel.split(sep) : []
  try {
    await refuseLinks(folder, parts)
  } catch {
    return `${target} goes through a link, or can't be checked.`
  }
  if (toolName === 'Read') return matchesPattern(parts.join('/'), reads) ? null : `This task doesn't declare reading ${target}.`
  // Searching can show any file under the folder, so it takes a task that may read them all.
  if (!reads.includes(`${PLUGIN_ROOT}**`)) return `This task can't search: it doesn't declare reading the whole folder.`
  // A file pattern of its own mustn't lead out of the folder.
  for (const pattern of toolName === 'Glob' ? [i.pattern] : [i.glob]) {
    if (typeof pattern === 'string' && (isAbsolute(pattern) || /(^|[\\/{,])\.\.([\\/},]|$)/.test(pattern))) return 'File patterns must stay inside the folder.'
  }
  return null
}

/** The SDK options for one run. (Public for tests.) */
export function backgroundOptions(cliPath: string, request: Omit<BackgroundRunRequest, 'type' | 'requestId'>, abortController: AbortController): Options {
  const folder = pluginFolder(request.pluginsDir, request.plugin)
  const tools = request.tools.filter((t) => (BACKGROUND_TOOLS as readonly string[]).includes(t))
  // Every call goes through this, including ones Claude Code would allow without asking.
  const gate: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {}
    const why = await refusal(input.tool_name, input.tool_input, folder, tools, request.reads)
    return {
      hookSpecificOutput: why
        ? { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why }
        : { hookEventName: 'PreToolUse', permissionDecision: 'allow' },
    }
  }
  return {
    ...baseOptions(cliPath, folder),
    tools,
    settingSources: [],
    strictMcpConfig: true,
    persistSession: false,
    maxTurns: MAX_TURNS,
    abortController,
    // Anything the hook didn't decide is refused: there's nobody to ask.
    canUseTool: async () => ({ behavior: 'deny', message: "This background task can't do that." }),
    hooks: { PreToolUse: [{ hooks: [gate] }] },
    outputFormat: { type: 'json_schema', schema: request.schema },
    ...(request.model && request.model !== 'default' ? { model: request.model } : {}),
  }
}

/** Run one session to its answer. Never rejects: what went wrong is part of the outcome. */
export async function runBackground(cliPath: string, request: Omit<BackgroundRunRequest, 'type' | 'requestId'>, abort: AbortController): Promise<BackgroundOutcome> {
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    abort.abort()
  }, RUN_TIMEOUT_MS)
  const stopped = (): BackgroundOutcome =>
    timedOut ? { ok: false, error: 'the run took longer than 5 minutes' } : { ok: false, cancelled: true }
  try {
    if (abort.signal.aborted) return stopped()
    const steps = new Map<string, StepUpdate>()
    for await (const m of query({ prompt: request.prompt, options: backgroundOptions(cliPath, request, abort) })) {
      if (m.type === 'assistant') {
        m.message.content.forEach((b, i) => {
          if (b.type === 'tool_use' && b.name !== ANSWER_TOOL) {
            steps.set(b.id, { id: b.id, kind: 'tool', name: b.name, summary: describeTool(b.name, b.input as Record<string, unknown>, request.pluginsDir), input: stepInput(b.input), status: 'done' })
          } else if (b.type === 'text' && b.text.trim()) steps.set(`${m.uuid}-${i}`, { id: `${m.uuid}-${i}`, kind: 'text', summary: b.text.slice(0, STEP_LIMITS.text) })
        })
      } else if (m.type === 'user' && Array.isArray(m.message.content)) {
        for (const b of m.message.content) {
          const step = b.type === 'tool_result' ? steps.get(b.tool_use_id) : undefined
          if (step && b.type === 'tool_result') Object.assign(step, { output: resultOf(b.content), status: b.is_error ? 'error' : 'done' })
        }
      }
      if (m.type !== 'result') continue
      const done = { costUsd: m.total_cost_usd, steps: [...steps.values()].slice(-100) }
      if (m.subtype !== 'success') {
        return { ok: false, error: m.errors.join('\n') || m.subtype, badAnswer: m.subtype === 'error_max_structured_output_retries' || m.subtype === 'error_max_turns', ...done }
      }
      if (m.is_error) return { ok: false, error: m.result || 'the run failed', ...done }
      if (m.structured_output === undefined) return { ok: false, error: "Claude didn't answer in the shape asked for", badAnswer: true, ...done }
      return { ok: true, result: m.structured_output, ...done }
    }
    return abort.signal.aborted ? stopped() : { ok: false, error: 'the agent stopped without a result' }
  } catch (e) {
    return abort.signal.aborted ? stopped() : { ok: false, error: e instanceof Error ? e.message : String(e) }
  } finally {
    clearTimeout(timer)
  }
}
