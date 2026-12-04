// One turn with an ACP agent, reported as the same protocol events a Claude turn sends,
// so the app can draw it the same way.
//
// Not covered yet: edit review, attachments, steering and Tinkr's own
// refusals. What an agent does without asking is up to the agent and its mode.

import type { AppChange, Artifact, ChatMode, PermissionDecision, SidecarEvent, TurnOutcome } from '../../../shared/protocol'
import { BROWSER_TOOL_NAMES } from '../browserTools'
import { Connection, type Transport } from './connection'
import { pictureArtifact } from './pictures'

export interface AcpTurnInput {
  turnId: string
  /** Continue this session; null starts one. */
  sessionId: string | null
  text: string
  cwd: string
  /** Given to the agent ahead of the first message of a new session. */
  instructions?: string
  model?: string
  /** A thinking level, used if the session offers it for its model. */
  effort?: string
  mode?: ChatMode
  /** Tool servers for the session (tinkrServer.ts). */
  mcpServers?: object[]
  /** The agent's own slash commands that may reach it as commands. */
  commands?: readonly string[]
  /** Listed commands that are sent as an ordinary request instead, by name. */
  prompts?: Readonly<Record<string, string>>
  /** Hold each tool call with Grok's app-registered hooks, since it sends no permission request. */
  grokHooks?: boolean
}

/**
 * Grok's tools that only look, so they aren't asked about: reading files, finding which
 * tools there are, and Tinkr's own help. Anything not named here is asked about: a tool
 * Tinkr doesn't know must not pass unasked.
 */
const GROK_READ_TOOLS = new Set(['read_file', 'list_dir', 'grep', 'search_tool', 'tinkr__tinkr_help'])
/** Tinkr's own tools that ask the user from Tinkr's server (browserTools.ts), so Grok's hook doesn't ask too. */
const GROK_SELF_ASKING = new Set(BROWSER_TOOL_NAMES.map((n) => `tinkr__${n}`))
/**
 * Grok goes ahead when a hook isn't answered in time (it "fails open"), so it is given
 * the longest wait it allows and Tinkr says no well before that.
 */
const HOOK_TIMEOUT_S = 600
const HOOK_DENY_AFTER_MS = (HOOK_TIMEOUT_S - 30) * 1000

export interface ConfigOption {
  id: string
  category?: string
  currentValue?: string
  options?: { value: string; name?: string }[]
}

/**
 * The agent's own mode closest to what the user picked, never a looser one. The names
 * are what Codex, OpenCode and Gemini reported (SPEC.md "ACP probe"); null = leave it alone.
 */
export function modeValue(options: ConfigOption[], mode: ChatMode): { id: string; value: string } | null {
  const option = options.find((o) => o.category === 'mode')
  if (!option) return null
  const wanted = { default: ['read-only', 'build', 'default'], plan: ['plan', 'read-only'], auto: ['agent', 'auto', 'build'] }[mode]
  const value = wanted.find((w) => option.options?.some((o) => o.value === w))
  return value ? { id: option.id, value } : null
}

/** How long an agent gets to wind up after a cancel before it's stopped. */
const CANCEL_GRACE_MS = 5_000

/**
 * A message as it's sent. A listed command goes as typed; any other text starting with
 * "/" gets a line ahead of it, so the agent can't take it for one of its commands.
 */
export function promptText(typed: string, commands: readonly string[], instructions?: string, prompts: Readonly<Record<string, string>> = {}): string {
  // A command that stands for a request becomes that request, with anything typed after it.
  const asked = /^\s*\/([\w-]+)(?=\s|$)([^]*)$/.exec(typed)
  const standIn = asked && Object.hasOwn(prompts, asked[1]!) ? prompts[asked[1]!] : undefined
  const text = standIn ? `${standIn} ${asked![2]!.trim()}`.trim() : typed
  const command = /^\s*\/([A-Za-z][\w.:$-]*)(?=\s|$)/.exec(text)?.[1]
  if (command && commands.includes(command)) return text.trimStart()
  if (instructions) return `${instructions}\n\n${text}`
  return command ? `(A message, not a command.)\n${text}` : text
}

export function startAcpTurn(input: AcpTurnInput, transport: Transport, emit: (e: SidecarEvent) => void) {
  const { turnId } = input
  const started = Date.now()
  let sessionId = input.sessionId
  let aborted = false
  let nextRequest = 0
  let said = false
  /** Set when the message sent is one of the agent's commands. */
  let command: string | undefined
  /** Updates before the prompt is sent are a loaded session's history, already on screen. */
  let live = false
  const asking = new Map<string, (decision: PermissionDecision | null) => void>()
  /** What each tool call said about itself, by id (a permission request may not repeat it). */
  const tools = new Map<string, any>()

  /** Pictures already shown: a later update about the same call can send one again. */
  const pictures = new Set<string>()
  function picture(content: unknown) {
    const card = pictureArtifact(`${turnId}-i${pictures.size + 1}`, content)
    if (card?.kind !== 'image' || pictures.has(card.data)) return
    pictures.add(card.data)
    emit({ type: 'artifact', turnId, artifact: card })
  }

  function update(u: any) {
    if (u?.sessionUpdate === 'agent_message_chunk') picture(u.content)
    const text = u?.content?.type === 'text' ? String(u.content.text) : ''
    if (u?.sessionUpdate === 'agent_message_chunk' && text) said = true
    if (u?.sessionUpdate === 'agent_message_chunk' && text) emit({ type: 'textDelta', turnId, text })
    else if (u?.sessionUpdate === 'agent_thought_chunk' && text) emit({ type: 'thinkingDelta', turnId, text })
    else if (u?.sessionUpdate === 'tool_call' || u?.sessionUpdate === 'tool_call_update') {
      const id = String(u.toolCallId)
      const first = !tools.has(id)
      tools.set(id, { ...tools.get(id), ...u })
      if (first) {
        emit({ type: 'toolUse', turnId, toolUseId: id, name: String(u.kind ?? 'tool'), summary: String(u.title ?? '').slice(0, 200) })
      }
      // A picture the agent only looked at isn't something it made.
      if (tools.get(id).kind !== 'read' && Array.isArray(u.content)) for (const c of u.content) if (c?.type === 'content') picture(c.content)
      if (u.status === 'completed' || u.status === 'failed') emit({ type: 'toolResult', turnId, toolUseId: id, isError: u.status === 'failed' })
    }
  }

  /** Put a permission card up; null = no answer is coming (stopped). */
  function askUser(toolName: string, summary: string, detail: string, appChange?: AppChange, withdrawn?: AbortSignal) {
    const requestId = `${turnId}-p${++nextRequest}`
    return new Promise<PermissionDecision | null>((resolve) => {
      if (aborted || withdrawn?.aborted) return resolve(null)
      asking.set(requestId, resolve)
      emit({ type: 'permissionRequest', turnId, requestId, toolName, summary: summary.slice(0, 200), ...(detail ? { detail: detail.slice(0, 20_000) } : {}), ...(appChange ? { appChange } : {}) })
      withdrawn?.addEventListener('abort', () => {
        if (!asking.delete(requestId)) return // already answered
        emit({ type: 'permissionCancelled', requestId })
        resolve(null)
      }, { once: true })
    })
  }

  /**
   * What to show of a call being asked about, so it isn't approved unseen: its input, else
   * the change it would make, else at least the files it names.
   */
  function shown(call: any): string {
    if (call.rawInput) return JSON.stringify(call.rawInput, null, 2)
    const changes = (call.content ?? [])
      .filter((c: any) => c?.type === 'diff')
      .map((c: any) => [c.path, '--- before', c.oldText ?? '', '+++ after', c.newText ?? ''].join('\n'))
    if (changes.length) return changes.join('\n\n')
    return (call.locations ?? []).map((l: any) => String(l?.path ?? '')).join('\n')
  }

  /**
   * Grok's hook before a tool runs. The answer must be exactly "continue" or "deny":
   * Grok treats an error, and any other answer, as permission to go on.
   */
  async function grokHook(params: any) {
    const name = String(params?.toolName ?? 'tool')
    if (GROK_READ_TOOLS.has(name) || GROK_SELF_ASKING.has(name)) return { decision: 'continue' }
    const input = params?.toolInput
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), HOOK_DENY_AFTER_MS)))
    const decision = await Promise.race([askUser(name, String(input?.command ?? input?.file_path ?? name), shown({ rawInput: input })), late])
    clearTimeout(timer)
    return decision === 'allow' || decision === 'allowForChat' ? { decision: 'continue' } : { decision: 'deny', reason: 'The user did not allow this.' }
  }

  /** Ask the user. Only ever "once": an agent's "always" can outlast the chat. */
  async function permission(params: any) {
    const asked = params?.toolCall ?? {}
    const call = { ...tools.get(String(asked.toolCallId)), ...asked }
    const decision = await askUser(String(call.kind ?? 'tool'), String(call.title || 'Use a tool'), shown(call))
    if (decision === null) return { outcome: { outcome: 'cancelled' } }
    const kind = decision === 'deny' ? 'reject_once' : 'allow_once'
    const option = (params?.options ?? []).find((o: any) => o.kind === kind)
    // Without a one-off option there is nothing safe to pick.
    return option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : { outcome: { outcome: 'cancelled' } }
  }

  const connection = new Connection(transport, {
    notification: (method, params) => {
      if (live && method === 'session/update' && params?.sessionId === sessionId) update(params.update)
    },
    request: async (method, params) => {
      if (method === 'session/request_permission') return permission(params)
      // Extension methods carry a leading underscore on the wire.
      if (input.grokHooks && (method === '_x.ai/hooks/run' || method === 'x.ai/hooks/run')) return grokHook(params)
      throw new Error(`Tinkr doesn't offer ${method}`)
    },
  })

  async function run() {
    const init = await connection.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } } })
    const hooks = { 'x.ai/hooks': { PreToolUse: [{ hookCallbackIds: ['tinkr'], timeout: HOOK_TIMEOUT_S }] } }
    const where = { cwd: input.cwd, mcpServers: input.mcpServers ?? [], ...(input.grokHooks ? { _meta: hooks } : {}) }
    let session: any
    if (sessionId === null) {
      session = await connection.request('session/new', where)
      sessionId = String(session.sessionId)
    } else {
      const method = init?.agentCapabilities?.sessionCapabilities?.resume ? 'session/resume' : 'session/load'
      session = await connection.request(method, { ...where, sessionId })
    }
    const options: ConfigOption[] = session?.configOptions ?? []
    const mode = modeValue(options, input.mode ?? 'default')
    if (mode) await connection.request('session/set_config_option', { sessionId, configId: mode.id, value: mode.value })
    const model = options.find((o) => o.category === 'model')
    // Picking a model can change what else is offered, so the answer is read.
    let after = options
    if (input.model && input.model !== 'default') {
      // Better to fail than to use another model than the one picked.
      if (!model) throw new Error("This agent didn't offer a choice of model.")
      const answer = await connection.request('session/set_config_option', { sessionId, configId: model.id, value: input.model })
      after = answer?.configOptions ?? options
    }
    const thought = after.find((o) => o.category === 'thought_level')
    if (thought && input.effort && thought.options?.some((o) => o.value === input.effort))
      await connection.request('session/set_config_option', { sessionId, configId: thought.id, value: input.effort })
    if (aborted) return null
    const using = input.model && input.model !== 'default' ? input.model : (model?.currentValue ?? 'default')
    emit({ type: 'turnStarted', turnId, sessionId: sessionId!, model: using, mode: input.mode ?? 'default' })
    live = true
    const text = promptText(input.text, input.commands ?? [], input.sessionId === null ? input.instructions : undefined, input.prompts)
    if (text.startsWith('/') && (input.commands ?? []).includes(text.slice(1).split(/ |$/)[0]!)) command = text.split(' ')[0]
    return connection.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] })
  }

  const done = (async () => {
    let outcome: TurnOutcome = 'success'
    let message: string | undefined
    try {
      const result = await run()
      if (result?.stopReason === 'refusal') [outcome, message] = ['error', 'The agent declined to continue.']
    } catch (e) {
      ;[outcome, message] = ['error', e instanceof Error ? e.message : String(e)]
    }
    if (aborted) [outcome, message] = ['aborted', undefined]
    // Some commands answer with nothing at all, which looks like a failure.
    if (command && !said && outcome === 'success') emit({ type: 'textDelta', turnId, text: `The agent accepted ${command} and replied with nothing.` })
    for (const resolve of asking.values()) resolve(null)
    asking.clear()
    emit({ type: 'turnFinished', turnId, sessionId, outcome, durationMs: Date.now() - started, message })
    connection.close()
  })()

  return {
    done,
    /** A question of Tinkr's own in this turn (a browser tool); null = no answer is coming. */
    ask: (card: { toolName: string; summary: string; detail: string; appChange: AppChange }, withdrawn: AbortSignal) =>
      askUser(card.toolName, card.summary, card.detail, card.appChange, withdrawn),
    /** A card for the chat. */
    show(artifact: Artifact) {
      // The agent may send the same picture back in the tool's result (a browser
      // screenshot does): remember it, so it isn't shown a second time.
      if (artifact.kind === 'image') pictures.add(artifact.data)
      emit({ type: 'artifact', turnId, artifact })
    },
    respond(requestId: string, decision: PermissionDecision) {
      asking.get(requestId)?.(decision)
      asking.delete(requestId)
    },
    abort() {
      aborted = true
      for (const resolve of asking.values()) resolve(null)
      asking.clear()
      if (live) connection.notify('session/cancel', { sessionId })
      const timer = setTimeout(() => connection.close(), live ? CANCEL_GRACE_MS : 0)
      void done.finally(() => clearTimeout(timer))
    },
  }
}
