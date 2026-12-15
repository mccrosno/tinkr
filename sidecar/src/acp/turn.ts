// One turn with an ACP agent, reported as the same protocol events a Claude turn sends,
// so the app can draw it the same way.
//
// An edit the agent asks about gets the same treatment as one of Claude's: Tinkr's refusals
// and plugin-folder warning (tools.ts), the user's earlier "for this chat" (grants.ts) and a
// baseline for review. What an agent does without asking is up to the agent and its mode.
//
// Every tool call is also noted if it reads from outside the chat's folder
// (outsideContent.ts), for what shared memory asks about.
//
// Attachments go with the message as the agent allows (promptBlocks.ts). ACP has no way to
// hand an agent a message while it is still answering, so one handed to a running turn waits
// in it and goes as the next prompt of the same session as soon as the reply ends: the chat
// shows one turn, with no gap in between, and the message can be taken back until it goes.

import { resolve } from 'node:path'
import { AGENT_LABELS, type AgentId } from '../../../shared/agents'
import type { AppChange, Artifact, Attachment, ChatMode, PermissionDecision, PluginEdit, SidecarEvent, TurnOutcome } from '../../../shared/protocol'
import { candidateFor, editedFiles, hookCandidate, offerFor, pluginGrant, type Candidate, type Grants, anywhereGrant, editsCandidate, openCodeTarget } from '../grants'
import { expandHome, decide, isInside, isOrdinaryPluginFile, readBaseline, coveredAnywhere, isSensitivePath } from '../tools'
import { acpReadsOutside, grokReadsOutside, messageReadsOutside, type OutsideFlag } from '../outsideContent'
import { Connection, type Transport } from './connection'
import { pictureArtifact } from './pictures'
import { promptBlocks, promptCapabilities, type PromptCapabilities } from './promptBlocks'
import { Subagents, type ChildChange } from './subagents'

export interface AcpTurnInput {
  turnId: string
  /** Continue this session; null starts one. */
  sessionId: string | null
  text: string
  /** Files sent with the message. */
  attachments?: Attachment[]
  cwd: string
  /** Given to the agent ahead of this message: a new session's first, or when they've changed. */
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
  /** What the user has allowed "for this chat". Without it, nothing is offered. */
  grants?: Grants
  /** Whose requests these are: each agent's are read their own way (grants.ts). */
  agent?: AgentId
  /** The chat's own folder (`cwd` is the home folder for a chat without one). */
  folder?: string | null
  pluginsDir?: string
  /** Whether the chat is in "Bypass permissions" now (the user can switch while it runs). */
  bypass?: () => boolean
  /** The chat is in Auto. */
  auto?: () => boolean
  /** The agent has an auto mode of its own that Tinkr uses for this chat. */
  nativeAuto?: boolean
  /** The names of Tinkr's tools this turn's server offers. Tinkr asks about those itself. */
  tinkrTools?: readonly string[]
  /** The chat's flag for having read outside content; marked as calls are seen. */
  outside?: OutsideFlag
}

/**
 * Grok's tools that only look, so they aren't asked about: reading files, finding which
 * tools there are, and Tinkr's own help. Anything not named here is asked about: a tool
 * Tinkr doesn't know must not pass unasked.
 */
const GROK_READ_TOOLS = new Set(['read_file', 'list_dir', 'grep', 'search_tool', 'tinkr__tinkr_help'])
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
 * are what Codex, OpenCode and Gemini reported; null = leave it alone.
 */
export function modeValue(options: ConfigOption[], mode: ChatMode): { id: string; value: string } | null {
  const option = options.find((o) => o.category === 'mode')
  if (!option) return null
  // Bypass keeps the agent in its manual mode, so it still asks and Tinkr answers: the
  // refusals and edit review stay, and switching back takes effect at once.
  const manual = ['read-only', 'build', 'default']
  const wanted = { default: manual, plan: ['plan', 'read-only'], auto: ['agent', 'auto', 'build'], bypass: manual }[mode]
  const value = wanted.find((w) => option.options?.some((o) => o.value === w))
  return value ? { id: option.id, value } : null
}

/** How long sub-agents may carry on after the agent's reply ends. */
const SUBAGENT_WAIT_MS = 10 * 60_000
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
  /** What the agent takes in a message: known once it has answered `initialize`. */
  let caps: PromptCapabilities = { image: false, embeddedContext: false }
  /** Messages handed to the turn, waiting for the reply to end. */
  const followUps: { messageId: string; text: string; attachments: Attachment[] }[] = []
  /** The turn takes no more messages: it's finishing, or was stopped. */
  let closing = false
  const asking = new Map<string, (decision: PermissionDecision | null) => void>()
  /** What each tool call said about itself, by id (a permission request may not repeat it). */
  const tools = new Map<string, any>()
  /** Grok's names for the tools of Tinkr's own server, which asks about them itself. */
  const selfAsking = new Set((input.tinkrTools ?? []).map((n) => `tinkr__${n}`))
  /** Calls let through Grok's hook, so a later permission request about one isn't a second card. */
  const hooked = new Set<string>()
  /** Edits a baseline was sent for, by tool call id. */
  const editing = new Map<string, string[]>()
  const subagents = new Subagents()
  /** Takes back a sub-agent's open permission cards when it's stopped. */
  const stopping = new Map<string, AbortController>()
  const stopperOf = (child: string) => stopping.get(child) ?? stopping.set(child, new AbortController()).get(child)!
  /** Waits, after the reply ends, for sub-agents still at work. */
  let childrenDone: (() => void) | null = null
  const idsWithin = (session: string, id: unknown) => (subagents.has(session) ? `${session}:${id}` : String(id))

  function report(change: ChildChange, child: string) {
    if (change.task) emit({ type: 'task', turnId, task: change.task })
    if (change.step) emit({ type: 'subagentStep', turnId, toolUseId: child, step: change.step })
    if (!subagents.running()) childrenDone?.()
  }

  /** A sub-agent's update: shown as its own, with its edits and reads checked like any other. */
  function childUpdate(child: string, u: any) {
    if (u?.sessionUpdate === 'tool_call' || u?.sessionUpdate === 'tool_call_update') {
      const id = `${child}:${u.toolCallId}`
      tools.set(id, { ...tools.get(id), ...u })
      if (u.status === 'completed' || u.status === 'failed') {
        note(tools.get(id))
        for (const path of editing.get(id) ?? []) emit({ type: 'fileChanged', turnId, toolUseId: id, path })
        editing.delete(id)
      }
    }
    report(subagents.take(child, u), child)
  }

  /** Would this call, as described so far, have read from outside the folder? */
  function readsOutside(call: unknown) {
    try {
      return acpReadsOutside(call, input.agent, input.folder ?? null)
    } catch {
      return true
    }
  }

  function note(call: unknown) {
    if (input.outside && !input.outside.value && readsOutside(call)) input.outside.mark()
  }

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
      if (u.status === 'completed' || u.status === 'failed') {
        // Judged once all is said about it: a call is often announced without its files.
        note(tools.get(id))
        finished(id, u.status === 'failed')
      }
    }
  }

  function finished(toolUseId: string, isError: boolean) {
    emit({ type: 'toolResult', turnId, toolUseId, isError })
    for (const path of editing.get(toolUseId) ?? []) emit({ type: 'fileChanged', turnId, toolUseId, path })
    editing.delete(toolUseId)
  }

  /** Send each file's text as it is now, before the agent is told it may change it. */
  async function baselines(toolUseId: string, files: string[]) {
    if (editing.has(toolUseId)) return // sent already, before the first check let it through
    for (const file of files) {
      const path = resolve(input.cwd, expandHome(file))
      const reviewed = (input.folder && isInside(path, input.folder)) || (input.pluginsDir && isInside(path, input.pluginsDir))
      if (!reviewed) continue
      // undefined = it can't be diffed, so it isn't reviewed
      const before = await readBaseline(path)
      if (before === undefined) continue
      editing.set(toolUseId, [...(editing.get(toolUseId) ?? []), path])
      emit({ type: 'fileWillChange', turnId, toolUseId, path, before })
    }
  }

  interface Extras {
    appChange?: AppChange
    grant?: { label: string; note: string }
    pluginEdit?: PluginEdit
    anyFolder?: boolean
  }

  /** Put a permission card up; null = no answer is coming (stopped). */
  function askUser(toolName: string, summary: string, detail: string, extras: Extras = {}, withdrawn?: AbortSignal) {
    const requestId = `${turnId}-p${++nextRequest}`
    return new Promise<PermissionDecision | null>((resolve) => {
      if (aborted || withdrawn?.aborted) return resolve(null)
      asking.set(requestId, resolve)
      emit({ type: 'permissionRequest', turnId, requestId, toolName, summary: summary.slice(0, 200), // A memory card is never cut: all of it is saved, so all of it must be seen.
      ...(detail ? { detail: toolName.startsWith('mcp__tinkr__memory_') ? detail : detail.slice(0, 20_000) } : {}), ...extras })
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
   * Whether a change to these files may be made at all, and what to warn about. The same
   * rules as for Claude's edits: Tinkr's settings and plugins' git data are never changed,
   * and a plugin's files get the warning that plugin code runs inside Tinkr.
   */
  function editPolicy(files: string[]): { refused: string } | { pluginEdit?: PluginEdit } {
    let pluginEdit: PluginEdit | undefined
    for (const file of files) {
      const policy = decide('Write', { file_path: resolve(input.cwd, expandHome(file)) }, input.folder ?? undefined, input.pluginsDir)
      if (policy.kind === 'deny') return { refused: policy.message.replaceAll('Claude', 'The agent') }
      if (policy.kind === 'ask' && 'pluginEdit' in policy) pluginEdit ??= policy.pluginEdit
    }
    return { pluginEdit }
  }

  /**
   * "For this chat" for a change inside one plugin: only for its ordinary files, and only
   * when the request is a plain edit whose every file is known.
   */
  async function pluginCandidate(files: string[] | null, pluginEdit: PluginEdit): Promise<Candidate | null> {
    const dir = input.pluginsDir
    if (!files?.length || !dir || !pluginEdit.plugin) return null
    for (const file of files) {
      const path = resolve(input.cwd, expandHome(file))
      const policy = decide('Write', { file_path: path }, input.folder ?? undefined, dir)
      if (policy.kind !== 'ask' || !('pluginEdit' in policy) || policy.pluginEdit?.plugin !== pluginEdit.plugin) return null
      if (!(await isOrdinaryPluginFile(path, dir))) return null
    }
    return pluginGrant(pluginEdit.plugin)
  }

  /**
   * One decision for a call, however the agent asked: refused by Tinkr's rules, covered by
   * an earlier "for this chat", or put to the user. `files` are the ones an edit changes.
   */
  async function decideCall(call: {
    id: string
    toolName: string
    title: string
    detail: string
    candidate: Candidate | null
    files: string[]
    /** The files, if this is a plain edit and they're all known. */
    plain: string[] | null
    withdrawn?: AbortSignal
    /** Grok's hook: in Auto, "allow" leaves the call to Grok's own reviewer. */
    hook?: boolean
  }): Promise<'allow' | 'defer' | 'deny' | null> {
    const policy = editPolicy(call.files)
    if ('refused' in policy) {
      emit({ type: 'textDelta', turnId, text: `\n\n_Tinkr refused a change. ${policy.refused}_\n\n` })
      return 'deny'
    }
    // The user's "Bypass permissions": whatever Tinkr doesn't refuse goes ahead.
    if (!aborted && input.bypass?.()) {
      await baselines(call.id, call.files)
      return 'allow'
    }
    const { pluginEdit } = policy
    const candidate = pluginEdit ? await pluginCandidate(call.plain, pluginEdit) : call.candidate
    const grants = input.grants
    if (!aborted && candidate && grants?.has(sessionId!, candidate)) {
      emit({ type: 'allowedByGrant', turnId, label: (call.title || call.toolName).slice(0, 200) })
      await baselines(call.id, call.files)
      return 'allow'
    }
    const paths = call.files.map((file) => resolve(input.cwd, expandHome(file)))
    // "Files in any folder": only for a plain change whose every file is known.
    const anywhere = !!grants && !!call.plain?.length && !pluginEdit && (await coveredAnywhere(paths, input.pluginsDir))
    if (!aborted && anywhere && grants!.has(sessionId!, anywhereGrant)) {
      emit({ type: 'allowedByGrant', turnId, label: (call.title || call.toolName).slice(0, 200) })
      await baselines(call.id, call.files)
      return 'allow'
    }
    if (!aborted && input.auto?.() && !pluginEdit) {
      // Grok has a reviewer of its own, which judges what its hook lets by.
      if (call.hook && !paths.some((path) => isSensitivePath(path, input.pluginsDir))) {
        await baselines(call.id, call.files)
        return 'defer'
      }
      // For an agent without one, Tinkr's rule: plain changes inside the chat's folder.
      if (!input.nativeAuto && call.plain?.length && editsCandidate(input.folder ?? null, paths)) {
        await baselines(call.id, call.files)
        return 'allow'
      }
    }
    const offerAnywhere = anywhere && paths.some((path) => !(input.folder && isInside(path, input.folder)))
    const offer = !candidate || !grants ? undefined : candidate.kind === 'tinkr' ? { label: 'Allow for this chat', note: 'Allow edits to this plugin for the rest of the chat' } : offerFor(candidate)
    const decision = await askUser(call.toolName, call.title || 'Use a tool', call.detail, { ...(offer ? { grant: offer } : {}), ...(pluginEdit ? { pluginEdit } : {}), ...(offerAnywhere ? { anyFolder: true } : {}) }, call.withdrawn)
    if (decision === null || aborted) return null
    if (decision === 'deny') return 'deny'
    if (decision === 'allowForChat' && candidate && grants) grants.add(sessionId!, candidate)
    if (decision === 'allowAnyFolder' && offerAnywhere) grants!.add(sessionId!, anywhereGrant)
    await baselines(call.id, call.files)
    return 'allow'
  }

  /**
   * Grok's hook before a tool runs. The answer must be exactly "continue" or "deny":
   * Grok treats an error, and any other answer, as permission to go on.
   */
  async function grokHook(params: any) {
    const name = String(params?.toolName ?? 'tool')
    try {
      if (grokReadsOutside(name, params?.toolInput, input.folder ?? null, params?.cwd)) input.outside?.mark()
    } catch {
      input.outside?.mark()
    }
    if (selfAsking.has(name)) {
      // Tinkr's server asks about it, so a permission request of Grok's own mustn't too.
      if (params?.toolUseId) hooked.add(String(params.toolUseId))
      return { decision: 'continue' }
    }
    if (GROK_READ_TOOLS.has(name)) return { decision: 'continue' }
    const refused = { decision: 'deny', reason: 'The user did not allow this.' }
    let timer: ReturnType<typeof setTimeout> | undefined
    const tooLate = new AbortController()
    timer = setTimeout(() => tooLate.abort(), HOOK_DENY_AFTER_MS)
    try {
      const toolInput = params?.toolInput
      const file = (name === 'write' || name === 'search_replace') && typeof toolInput?.file_path === 'string' ? toolInput.file_path : null
      const id = String(params?.toolUseId ?? '')
      const decision = await decideCall({
        id,
        toolName: name,
        title: String(toolInput?.command ?? toolInput?.file_path ?? name),
        detail: shown({ rawInput: toolInput }),
        candidate: input.grants ? hookCandidate(name, toolInput, { cwd: params?.cwd, folder: input.folder ?? null, truncated: params?.toolInputTruncated }) : null,
        files: file ? [file] : [],
        plain: file && !params?.toolInputTruncated ? [file] : null,
        withdrawn: tooLate.signal,
        hook: true,
      })
      // Left to Grok's reviewer: if it asks anyway, that is a card, so the call isn't marked.
      if (decision === 'defer') return { decision: 'continue' }
      if (decision !== 'allow') return refused
      if (id) hooked.add(id)
      return { decision: 'continue' }
    } catch {
      return refused // an error would let it run
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * An ACP permission request. The agent is only ever told "once": its own "always" can
   * outlast the chat, and couldn't be taken back here.
   */
  async function permission(params: any) {
    const asked = params?.toolCall ?? {}
    const child = subagents.has(params?.sessionId) ? String(params.sessionId) : null
    const id = idsWithin(String(params?.sessionId), asked.toolCallId)
    const call = { ...tools.get(id), ...asked }
    note(call)
    const options: any[] = params?.options ?? []
    const answer = (kind: 'allow_once' | 'reject_once') => {
      const option = options.find((o) => o.kind === kind)
      // Without a one-off option there is nothing safe to pick.
      return option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : { outcome: { outcome: 'cancelled' } }
    }
    if (aborted) return { outcome: { outcome: 'cancelled' } }
    // Codex asks before using a tool of any server. For Tinkr's own that would be a second
    // question: Tinkr's server makes its own check before anything runs.
    const own = params?._meta?.is_mcp_tool_approval === true && call.rawInput?.server === 'tinkr' && !!input.tinkrTools?.includes(call.rawInput?.tool)
    // Grok may ask about a call its hook already put to the user.
    if (own || hooked.has(id)) return answer('allow_once')
    const changes = call.kind === 'edit' || call.kind === 'delete' || call.kind === 'move'
    const files: string[] = changes ? (call.locations ?? []).map((l: any) => String(l?.path ?? '')).filter(Boolean) : []
    // A move's destination may only be in its diff.
    for (const c of call.content ?? []) if (c?.type === 'diff' && c.path && !files.includes(c.path)) files.push(String(c.path))
    const decision = await decideCall({
      id,
      toolName: String(call.kind ?? 'tool'),
      title: child ? `${subagents.title(child)} (sub-agent): ${call.title ?? call.kind ?? 'tool'}` : String(call.title ?? ''),
      withdrawn: child ? stopperOf(child).signal : undefined,
      detail: shown(call),
      candidate: input.grants && input.agent ? candidateFor(input.agent, asked, call, options, input.folder ?? null) : null,
      files,
      plain: call.kind === 'edit' ? (editedFiles(asked, call) ?? (input.agent === 'opencode' ? openCodeTarget(asked) : null)) : null,
    })
    if (decision === null || aborted) return { outcome: { outcome: 'cancelled' } }
    return answer(decision === 'deny' ? 'reject_once' : 'allow_once')
  }

  const connection = new Connection(transport, {
    notification: (method, params) => {
      if (!live || method !== 'session/update') return
      const from = String(params?.sessionId)
      // A sub-agent is announced in the session that started it: ours, or another sub-agent's.
      if (params.update?.sessionUpdate === 'subagent_update') {
        if (from === sessionId || subagents.has(from)) report(subagents.announce(params.update, from), String(params.update.sessionId))
      } else if (from === sessionId) update(params.update)
      else if (subagents.has(from)) childUpdate(from, params.update)
    },
    request: async (method, params) => {
      if (method === 'session/request_permission') return permission(params)
      // Extension methods carry a leading underscore on the wire.
      if (input.grokHooks && (method === '_x.ai/hooks/run' || method === 'x.ai/hooks/run')) return grokHook(params)
      throw new Error(`Tinkr doesn't offer ${method}`)
    },
  })

  /** The session's mode options, once there is a session. */
  let modeOptions: ConfigOption[] | null = null

  /**
   * Put the agent in the mode the chat is in now. Only an agent with an auto mode of its
   * own leaves manual: otherwise Auto, like Bypass, is Tinkr answering its requests.
   */
  async function applyMode() {
    if (!modeOptions) return
    const auto = !!input.auto?.() && !!input.nativeAuto
    // A Grok session takes its permission mode from the user's settings, Claude Code's
    // `defaultMode` included, so it's always said. Only this message was found to work.
    if (input.grokHooks) connection.notify('_x.ai/yolo_mode_changed', { sessionId, yolo_mode: false, auto_mode: auto })
    const mode = modeValue(modeOptions, auto ? 'auto' : (input.mode ?? 'default'))
    if (mode) await connection.request('session/set_config_option', { sessionId, configId: mode.id, value: mode.value })
  }

  async function run() {
    const init = await connection.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, subagents: {} } })
    caps = promptCapabilities(init)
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
    modeOptions = options
    await applyMode()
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
    emit({ type: 'turnStarted', turnId, sessionId: sessionId!, model: using, mode: input.bypass?.() ? 'bypass' : input.auto?.() ? 'auto' : (input.mode ?? 'default') })
    live = true
    const text = promptText(input.text, input.commands ?? [], input.instructions, input.prompts)
    if (text.startsWith('/') && (input.commands ?? []).includes(text.slice(1).split(/ |$/)[0]!)) command = text.split(' ')[0]
    const prompt = async (message: string, files: readonly Attachment[]) => {
      const { blocks, notes } = promptBlocks(message, files, caps, AGENT_LABELS[input.agent as Exclude<AgentId, 'claude'>] ?? 'The agent')
      for (const note of notes) emit({ type: 'error', message: note })
      return connection.request('session/prompt', { sessionId, prompt: blocks })
    }
    let result = await prompt(text, input.attachments ?? [])
    // Messages handed over meanwhile go next, one prompt each, in the same turn.
    while (!aborted && result?.stopReason !== 'refusal' && result?.stopReason !== 'cancelled') {
      const next = followUps.shift()
      if (!next) break
      emit({ type: 'steered', turnId, messageId: next.messageId, state: 'taken' })
      result = await prompt(promptText(next.text, [], undefined, {}), next.attachments)
    }
    // No await since the check above: nothing can be handed over between it and this.
    closing = true
    // The reply ending doesn't mean its sub-agents have: closing now would cut them off.
    if (!aborted && subagents.running()) {
      let timer: ReturnType<typeof setTimeout> | undefined
      await new Promise<void>((resolve) => {
        childrenDone = resolve
        timer = setTimeout(resolve, SUBAGENT_WAIT_MS)
      })
      clearTimeout(timer)
      childrenDone = null
    }
    return result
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
    closing = true
    // Whatever never went: the app sends it as a message of its own.
    for (const m of followUps.splice(0)) emit({ type: 'steered', turnId, messageId: m.messageId, state: 'returned' })
    for (const call of tools.values()) note(call) // those it never reported the end of
    // Some commands answer with nothing at all, which looks like a failure.
    if (command && !said && outcome === 'success') emit({ type: 'textDelta', turnId, text: `The agent accepted ${command} and replied with nothing.` })
    for (const resolve of asking.values()) resolve(null)
    asking.clear()
    for (const task of subagents.settle()) emit({ type: 'task', turnId, task })
    emit({ type: 'turnFinished', turnId, sessionId, outcome, durationMs: Date.now() - started, message })
    connection.close()
  })()

  return {
    done,
    /** Has the chat read outside content, counting calls still running? */
    outsideNow: () => input.outside?.value === true || [...tools.values()].some(readsOutside),
    /** A question of Tinkr's own in this turn (a browser tool); null = no answer is coming. */
    ask: (card: { toolName: string; summary: string; detail: string; appChange: AppChange }, withdrawn: AbortSignal) =>
      // Tinkr remembers "for this chat" for these itself, so it's offered for any agent.
      askUser(card.toolName, card.summary, card.detail, { appChange: { ...card.appChange, kept: true } }, withdrawn),
    /** A picture a plugin's tool hands the agent, which it may send back in the result. */
    sending(data: string) {
      pictures.add(data)
    },
    /** A card for the chat. */
    show(artifact: Artifact) {
      // The agent may send the same picture back in the tool's result (a browser
      // screenshot does): remember it, so it isn't shown a second time.
      if (artifact.kind === 'image') pictures.add(artifact.data)
      emit({ type: 'artifact', turnId, artifact })
    },
    /** Hand the turn another message; false if it takes no more (the app then sends it on its own). */
    steer(messageId: string, text: string, attachments: Attachment[] = []) {
      if (closing || aborted) return false
      if (messageReadsOutside(text, attachments.length, input.folder)) input.outside?.mark()
      followUps.push({ messageId, text, attachments })
      return true
    },
    /** Take a handed-over message back, if it hasn't gone yet. */
    unsteer(messageId: string) {
      const at = followUps.findIndex((m) => m.messageId === messageId)
      if (at < 0) return false
      followUps.splice(at, 1)
      emit({ type: 'steered', turnId, messageId, state: 'withdrawn' })
      return true
    },
    /** The chat's mode changed while the turn runs. */
    modeChanged() {
      if (live) void applyMode().catch((e) => emit({ type: 'error', message: `couldn't change the agent's mode: ${e instanceof Error ? e.message : String(e)}` }))
    },
    /** Stop one sub-agent, if the agent offers that. */
    stopTask(child: string) {
      if (!subagents.canCancel(child)) return
      connection.notify('session/cancel', { sessionId: child })
      stopperOf(child).abort()
    },
    respond(requestId: string, decision: PermissionDecision) {
      asking.get(requestId)?.(decision)
      asking.delete(requestId)
    },
    abort() {
      aborted = true
      childrenDone?.()
      for (const resolve of asking.values()) resolve(null)
      asking.clear()
      if (live) connection.notify('session/cancel', { sessionId })
      const timer = setTimeout(() => connection.close(), live ? CANCEL_GRACE_MS : 0)
      void done.finally(() => clearTimeout(timer))
    },
  }
}
