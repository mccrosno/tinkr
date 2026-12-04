// One turn with an ACP agent, reported as the same protocol events a Claude turn sends,
// so the app can draw it the same way.
//
// Not covered yet: Tinkr's tools, edit review, attachments, steering and Tinkr's own
// refusals. What an agent does without asking is up to the agent and its mode.

import type { ChatMode, PermissionDecision, SidecarEvent, TurnOutcome } from '../../../shared/protocol'
import { Connection, type Transport } from './connection'

export interface AcpTurnInput {
  turnId: string
  /** Continue this session; null starts one. */
  sessionId: string | null
  text: string
  cwd: string
  /** Given to the agent ahead of the first message of a new session. */
  instructions?: string
  model?: string
  mode?: ChatMode
}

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

export function startAcpTurn(input: AcpTurnInput, transport: Transport, emit: (e: SidecarEvent) => void) {
  const { turnId } = input
  const started = Date.now()
  let sessionId = input.sessionId
  let aborted = false
  let nextRequest = 0
  /** Updates before the prompt is sent are a loaded session's history, already on screen. */
  let live = false
  const asking = new Map<string, (decision: PermissionDecision | null) => void>()
  const tools = new Set<string>()

  function update(u: any) {
    const text = u?.content?.type === 'text' ? String(u.content.text) : ''
    if (u?.sessionUpdate === 'agent_message_chunk' && text) emit({ type: 'textDelta', turnId, text })
    else if (u?.sessionUpdate === 'agent_thought_chunk' && text) emit({ type: 'thinkingDelta', turnId, text })
    else if (u?.sessionUpdate === 'tool_call' || u?.sessionUpdate === 'tool_call_update') {
      const id = String(u.toolCallId)
      if (!tools.has(id)) {
        tools.add(id)
        emit({ type: 'toolUse', turnId, toolUseId: id, name: String(u.kind ?? 'tool'), summary: String(u.title ?? '').slice(0, 200) })
      }
      if (u.status === 'completed' || u.status === 'failed') emit({ type: 'toolResult', turnId, toolUseId: id, isError: u.status === 'failed' })
    }
  }

  /** Ask the user. Only ever "once": an agent's "always" can outlast the chat. */
  async function permission(params: any) {
    const requestId = `${turnId}-p${++nextRequest}`
    const call = params?.toolCall ?? {}
    const decision = await new Promise<PermissionDecision | null>((resolve) => {
      if (aborted) return resolve(null)
      asking.set(requestId, resolve)
      emit({ type: 'permissionRequest', turnId, requestId, toolName: String(call.kind ?? 'tool'), summary: String(call.title ?? 'Use a tool').slice(0, 200), ...(call.rawInput ? { detail: JSON.stringify(call.rawInput, null, 2).slice(0, 4000) } : {}) })
    })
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
      throw new Error(`Tinkr doesn't offer ${method}`)
    },
  })

  async function run() {
    const init = await connection.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } } })
    const where = { cwd: input.cwd, mcpServers: [] }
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
    if (model && input.model && input.model !== 'default') await connection.request('session/set_config_option', { sessionId, configId: model.id, value: input.model })
    if (aborted) return null
    const using = input.model && input.model !== 'default' ? input.model : (model?.currentValue ?? 'default')
    emit({ type: 'turnStarted', turnId, sessionId: sessionId!, model: using, mode: input.mode ?? 'default' })
    live = true
    const text = input.instructions && input.sessionId === null ? `${input.instructions}\n\n${input.text}` : input.text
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
    for (const resolve of asking.values()) resolve(null)
    asking.clear()
    emit({ type: 'turnFinished', turnId, sessionId, outcome, durationMs: Date.now() - started, message })
    connection.close()
  })()

  return {
    done,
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
