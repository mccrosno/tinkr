// Runs Claude Agent SDK turns and reports them as protocol events.

import { randomUUID, type UUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { query, type AccountInfo, type CanUseTool, type HookCallback, type ModelInfo, type Options, type PermissionMode, type PermissionResult, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { BlockNote, Answers, Artifact, Attachment, AuthStatus, ChatMode, EffortLevel, ModelOption, PermissionDecision, PluginAsk, PluginToolCheck, SidecarEvent, TurnOutcome } from '../../shared/protocol'
import { messageContent, type ContentBlock } from './attachments'
import { InputStream } from './inputStream'
import { Steering } from './steering'
import { withPinnedModels } from './pinnedModels'
import { noteRateLimits } from './rateLimits'
import { TaskTracker } from './tasks'
import { TurnEnd } from './turnEnd'
import { ContextUsage } from './contextUsage'
import { carryArtifacts, saveArtifact } from './artifactStore'
import { CLAUDE_BLOCKS_PROMPT, pluginBlocksPrompt } from './replyBlocks'
import { dropRewoundCards } from './history'
import { CALL_PLUGIN_TOOL, CHANGE_TOOLS, LAYOUT_TOOL, POINTER_TOOL, PLUGIN_TOOLS, RECORD_TOOL, SCREENSHOT_TOOL, SHOW_TOOL, pluginPrompt, pluginToolServer, type PluginReport } from './pluginTools'
import { EDIT_TOOLS, PLAN_TOOL, QUESTION_TOOL, decide, describeChange, describePluginCall, describeTool, editTarget, forThisChat, isInside, isOrdinaryPluginFile, isSensitivePath, outsideEdit, permissionDetail, readBaseline, toQuestions } from './tools'
import { BROWSER_TOOLS, browserToolName, gateBrowser, type BrowserAsk, type BrowserToolName } from './browserTools'

export type Emit = (event: SidecarEvent) => void

type PermissionRequest = Extract<SidecarEvent, { type: 'permissionRequest' }>

/**
 * The folder a chat runs in: its project, or the home folder for a chat without one.
 * Claude Code files sessions by working folder, so using the home folder (as the CLI
 * does when started there) means these chats and the CLI's/Desktop's home-folder
 * sessions see each other: `claude --resume` from home lists Tinkr's chats, and
 * Tinkr's list shows theirs.
 */
export const chatFolder = (project: string | undefined) => project ?? homedir()

/** Options shared by every SDK call (the login check uses only these). */
export function baseOptions(cliPath: string, cwd: string = homedir()): Options {
  return {
    pathToClaudeCodeExecutable: cliPath,
    // Claude Code stores sessions per working directory, so resume needs the same cwd:
    // the open project folder, or the home folder when none is open.
    cwd,
    tools: [],
    settingSources: [],
    // Recommended when passing our own CLI path (see SDK docs for this option).
    mcpServersDelivery: 'initialize',
  }
}

/** How long the app has to check a plugin tool call before it's given up. */
const CHECK_TIMEOUT_MS = 30_000

/** Added to Claude Code's own system prompt, so Claude knows where it's running. */
export const TINKR_PROMPT = `You are running inside Tinkr, a desktop app where the chat is the main window and an editor sits beside it.
- Your file edits are shown to the user as diffs, which they accept or reject piece by piece. Make focused edits rather than rewriting whole files.
- You may edit files outside the project when the task needs it. The user is asked first (for each file, or once per folder), and those edits aren't shown as diffs, so say what you changed there.
- The user's message may contain <selection file="..." lines="..." purpose="..."> blocks: code they selected in Tinkr's editor (paths relative to the project, 1-based line numbers). purpose="change" means edit that code in the file as they ask. purpose="question" means answer about it; only edit if they ask you to.`

/** Claude Code's permission mode as one of Tinkr's; null for the ones Tinkr doesn't offer. */
export function toChatMode(mode: PermissionMode | undefined): ChatMode | null {
  return mode === 'default' || mode === 'plan' || mode === 'auto' ? mode : null
}

/** Turn the SDK's account info into Tinkr's auth status. */
export function toAuthStatus(info: AccountInfo): AuthStatus {
  if (info.apiProvider && info.apiProvider !== 'firstParty') return { state: 'apiKey', source: info.apiProvider }
  if (info.subscriptionType) return { state: 'subscription', plan: info.subscriptionType }
  if (info.apiKeySource && info.apiKeySource !== 'none') return { state: 'apiKey', source: info.apiKeySource }
  if (info.tokenSource === 'none' || (!info.tokenSource && !info.email)) return { state: 'signedOut' }
  return { state: 'unknown', detail: JSON.stringify({ tokenSource: info.tokenSource, apiProvider: info.apiProvider }) }
}

/** Claude Code's model list, in the protocol's shape. */
export function toModelOption(m: ModelInfo): ModelOption {
  return {
    value: m.value,
    resolvedModel: m.resolvedModel,
    displayName: m.displayName,
    description: m.description,
    efforts: m.supportsEffort ? (m.supportedEffortLevels ?? []) : [],
    supportsAutoMode: m.supportsAutoMode === true,
  }
}

/**
 * Ask the CLI which credential it would use, and which models that account can pick,
 * without sending a prompt.
 */
export async function readAccount(cliPath: string): Promise<{ auth: AuthStatus; models: ModelOption[] }> {
  const abortController = new AbortController()
  // Streaming-input mode with a prompt stream that never yields: the CLI starts and
  // initializes (which is when account info is known) but no message is sent.
  const neverYields = (async function* () {
    await new Promise<never>(() => {})
  })()
  const q = query({ prompt: neverYields, options: { ...baseOptions(cliPath), abortController } })
  try {
    const auth = toAuthStatus(await q.accountInfo())
    if (auth.state === 'signedOut') return { auth, models: [] }
    // A failed model list shouldn't hide the login status: the picker just stays empty.
    const models = await q.supportedModels().then((list) => withPinnedModels(list.map(toModelOption)), () => [])
    return { auth, models }
  } catch (e) {
    return { auth: { state: 'unknown', detail: e instanceof Error ? e.message : String(e) }, models: [] }
  } finally {
    abortController.abort() // stop the CLI process
  }
}

interface RunningTurn {
  abort: () => void
  setMode: (mode: ChatMode) => Promise<void>
  stopTask: (taskId: string) => Promise<void>
  steering: Steering
}

/** What a turn is sent with, besides its text. */
export interface TurnInput {
  /** The project folder; undefined = a chat without a folder. */
  cwd?: string
  model?: string
  effort?: EffortLevel
  attachments?: Attachment[]
  /** Tinkr's plugins folder; with it, Claude can write plugins. */
  pluginsDir?: string
  /** Claude Code's permission mode; omitted = manual. */
  mode?: ChatMode
  /** The user lets auto mode change plugin files without asking. */
  autoPluginEdits?: boolean
  /** Reply blocks plugins added. */
  blocks?: BlockNote[]
  /** The app's UUID for the message, stored with it in the transcript. */
  messageId?: string
  /** Resume the chat from this entry, dropping what came after (a rewind). */
  resumeAt?: string
}

/** The user's reply to a permission request. 'cancelled' = there won't be one. */
interface Reply {
  decision: PermissionDecision | 'cancelled'
  /** Their answers, if Claude asked questions. */
  answers?: Answers
}

/** A permission request waiting for the user's reply. */
interface PendingPermission {
  turnId: string
  resolve: (reply: Reply) => void
}

/** A plugin tool call waiting for the app's report. */
interface PendingPluginRequest {
  turnId: string
  resolve: (report: PluginReport) => void
}

/** Runs turns; each one is a single `query()` call that resumes the conversation. */
export class Agent {
  private running = new Map<string, RunningTurn>()
  private permissions = new Map<string, PendingPermission>()
  private nextPermission = 0
  /** Edit tool calls we sent a baseline for: tool use id -> absolute path. */
  private editsInFlight = new Map<string, string>()
  private pluginRequests = new Map<string, PendingPluginRequest>()
  private nextPluginRequest = 0
  /**
   * Edits the user allowed "for this chat": "<session id>/<plugin>" for one plugin,
   * "<session id>:project" for the project's files.
   */
  private editGrants = new Set<string>()
  /** Browser calls the permission check has let through, each usable once. */
  private approvedPages = new Map<string, { turnId: string; tool: BrowserToolName; ask: BrowserAsk }>()
  /** Calls to plugin tools that were allowed and haven't run yet, by their one-time approval. */
  private approvedCalls = new Map<string, { turnId: string; check: PluginToolCheck }>()
  /** Calls to plugin tools running now, to cancel when their turn is stopped. */
  private runningCalls = new Map<string, string>()
  /** Folders outside the project the user allowed edits in "for this chat", by session id. */
  private outsideGrants = new Map<string, Set<string>>()
  /** The permission mode each turn is in now. */
  private modes = new Map<string, ChatMode>()

  /** The tool calls that show something and haven't shown it yet, per turn, oldest first: a card belongs to the first. */
  private pendingShows = new Map<string, string[]>()

  constructor(
    private cliPath: () => string | null,
    private emit: Emit,
    /** Where cards Claude showed are kept so a reopened chat has them; undefined = not kept (tests). */
    private artifactsDir?: string,
  ) {}

  async send(turnId: string, resumeSessionId: string | null, text: string, input: TurnInput = {}) {
    const { cwd, model, effort, attachments = [], pluginsDir, mode = 'default', autoPluginEdits = false, messageId, resumeAt, blocks } = input
    const started = Date.now()
    const tasks = new TaskTracker()
    const end = new TurnEnd()
    const context = new ContextUsage()
    const messages = new InputStream<SDKUserMessage>()
    let anyText = false
    const steering = new Steering(messages, end, (messageId, state) => {
      // What Claude writes after reading it starts a paragraph of its own.
      if (state === 'taken') anyText = false
      this.emit({ type: 'steered', turnId, messageId, state })
    })
    /** The API refused the login: the app offers to sign in again. */
    let signInNeeded = false
    const finish = (outcome: TurnOutcome, extra: { sessionId?: string | null; costUsd?: number; message?: string } = {}) => {
      this.pendingShows.delete(turnId)
      steering.close() // before `turnFinished`: events after it are dropped
      // Anything still running when the turn ends was cut off: say so before the end, so the
      // Tasks panel doesn't keep it "running" (events after `turnFinished` are dropped).
      for (const task of tasks.settle()) this.emit({ type: 'task', turnId, task })
      this.emit({
        type: 'turnFinished',
        turnId,
        sessionId: extra.sessionId ?? sessionId,
        outcome,
        durationMs: Date.now() - started,
        costUsd: extra.costUsd,
        message: extra.message,
        ...(signInNeeded && outcome === 'error' ? { signInNeeded } : {}),
        contextPercent: context.percent,
      })
    }

    let sessionId: string | null = resumeSessionId
    const cliPath = this.cliPath()
    if (!cliPath) return finish('error', { message: 'Claude Code CLI is not available. Check the agent status dot.' })
    if (this.running.has(turnId)) return finish('error', { message: `turn ${turnId} is already running` })

    let content: ContentBlock[]
    try {
      content = messageContent(text, attachments)
    } catch (e) {
      return finish('error', { message: e instanceof Error ? e.message : String(e) })
    }

    // The message goes in as a stream (that's how the SDK takes content blocks such as
    // images, and how more messages can follow while the turn runs). The stream stays open
    // until the turn ends: the CLI reads permission answers over the same connection, so
    // closing it early could cut them off.
    messages.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, ...(messageId ? { uuid: messageId as UUID } : {}) })
    if (resumeSessionId && resumeAt && this.artifactsDir) await dropRewoundCards(resumeSessionId, resumeAt, this.artifactsDir).catch(() => {})

    const abortController = new AbortController()
    let aborted = false
    const q = query({
      prompt: messages.read(),
      options: {
        ...this.turnOptions(turnId, cliPath, cwd, pluginsDir, () => sessionId, mode, autoPluginEdits, blocks),
        includePartialMessages: true,
        // Sub-agents report a one-line summary of what they're doing (shown in the Tasks panel).
        agentProgressSummaries: true,
        abortController,
        // Makes the CLI report when it is idle, which is how a turn with background work is
        // told from a finished one (see `TurnEnd`).
        env: { ...process.env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' },
        // "default" is Claude Code's own default; leaving the option out means the same.
        ...(model && model !== 'default' ? { model } : {}),
        ...(effort ? { effort } : {}),
        ...(resumeSessionId ? { resume: resumeSessionId, ...(resumeAt ? { resumeSessionAt: resumeAt } : {}) } : {}),
      },
    })
    steering.attach(q)
    this.running.set(turnId, {
      steering,
      abort: () => {
        aborted = true
        // Take back messages Claude hasn't read, or the CLI would carry on with them.
        // Then ask it to stop politely; kill it if it hasn't within 3 s.
        void steering.withdrawAll().finally(() => q.interrupt().catch(() => {}))
        setTimeout(() => abortController.abort(), 3000).unref?.()
      },
      setMode: (next) => q.setPermissionMode(next),
      stopTask: (taskId) => q.stopTask(taskId),
    })

    // One turn can be several rounds in the CLI: after Claude answers, background work it
    // started (an agent, a long command) can finish, and the CLI then wakes up and answers
    // again. `TurnEnd` says when nothing more is coming; until then the stream stays open.
    let announced = false
    let roundEnded = false
    let reportedTasks = 0
    try {
      for await (const m of q as AsyncIterable<SDKMessage>) {
        steering.take(m)
        noteRateLimits(m) // for `/usage`; ignores everything but rate limit events
        context.take(m)
        if (m.type === 'assistant' && m.error === 'authentication_failed') signInNeeded = true
        if (m.type === 'system' && m.subtype === 'init') {
          // A resumed chat can come back under a new id: its cards move with it.
          if (this.artifactsDir && resumeSessionId && m.session_id !== resumeSessionId) void carryArtifacts(this.artifactsDir, resumeSessionId, m.session_id).catch(() => {})
          sessionId = m.session_id
          // Every round starts with an init message; only the first one starts the turn.
          if (!announced) {
            announced = true
            // Claude Code can start in another mode than asked for (no auto mode for this model).
            const started = toChatMode(m.permissionMode) ?? mode
            this.modes.set(turnId, started)
            this.emit({ type: 'turnStarted', turnId, sessionId, model: m.model, mode: started })
          }
        } else if (m.type === 'system' && m.subtype === 'status') {
          // Claude Code reports mode changes it makes itself (e.g. Claude entering plan mode).
          const next = toChatMode(m.permissionMode)
          if (next) this.noteMode(turnId, next)
        } else if (m.type === 'system' && m.subtype === 'thinking_tokens') {
          this.emit({ type: 'thinkingTokens', turnId, tokens: m.estimated_tokens })
        } else if (m.type === 'system' && (m.subtype === 'task_started' || m.subtype === 'task_progress' || m.subtype === 'task_updated' || m.subtype === 'task_notification')) {
          const task = tasks.take(m)
          if (task) this.emit({ type: 'task', turnId, task })
        } else if (m.type === 'stream_event') {
          // Skip text from sub-agents (the Task tool): only Claude's own reply goes in the chat.
          const ev = m.event
          if (m.parent_tool_use_id === null && ev.type === 'content_block_delta' && ev.delta.type === 'thinking_delta') {
            if (ev.delta.thinking) this.emit({ type: 'thinkingDelta', turnId, text: ev.delta.thinking })
          } else if (m.parent_tool_use_id === null && ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
            // A later round's text is a new paragraph, not a continuation of the last word.
            const text = roundEnded && anyText ? `

${ev.delta.text}` : ev.delta.text
            roundEnded = false
            anyText = true
            this.emit({ type: 'textDelta', turnId, text })
          }
        } else if (m.type === 'assistant' && m.parent_tool_use_id === null) {
          for (const block of m.message.content) {
            if (block.type !== 'tool_use') continue
            if (block.name === SCREENSHOT_TOOL || block.name === RECORD_TOOL || block.name === SHOW_TOOL) this.pendingShows.set(turnId, [...(this.pendingShows.get(turnId) ?? []), block.id])
            this.emit({ type: 'toolUse', turnId, toolUseId: block.id, name: block.name, summary: describeTool(block.name, block.input, cwd) })
          }
        } else if (m.type === 'assistant' && m.parent_tool_use_id !== null) {
          // A sub-agent's work: kept as steps of its task, so the Tasks panel can show it.
          const parent = m.parent_tool_use_id
          m.message.content.forEach((block, i) => {
            if (block.type === 'tool_use') {
              this.emit({ type: 'subagentStep', turnId, toolUseId: parent, step: { id: block.id, kind: 'tool', name: block.name, summary: describeTool(block.name, block.input, cwd), status: 'running' } })
            } else if (block.type === 'text' && block.text.trim()) {
              this.emit({ type: 'subagentStep', turnId, toolUseId: parent, step: { id: `${m.uuid}-${i}`, kind: 'text', summary: block.text.slice(0, 4000) } })
            }
          })
        } else if (m.type === 'user' && Array.isArray(m.message.content)) {
          // Tool results come back as a "user" message. A result for an edit we took a
          // baseline for means the edit is done (or failed): tell the UI to look at the file.
          for (const block of m.message.content) {
            if (block.type !== 'tool_result') continue
            // The call is over: if it showed nothing (it failed), a later card isn't its.
            const waiting = this.pendingShows.get(turnId)
            if (waiting?.includes(block.tool_use_id)) this.pendingShows.set(turnId, waiting.filter((id) => id !== block.tool_use_id))
            const edited = this.editsInFlight.get(block.tool_use_id)
            if (edited) {
              this.editsInFlight.delete(block.tool_use_id)
              this.emit({ type: 'fileChanged', turnId, toolUseId: block.tool_use_id, path: edited })
            }
            if (m.parent_tool_use_id === null) {
              this.emit({ type: 'toolResult', turnId, toolUseId: block.tool_use_id, isError: block.is_error === true })
            } else {
              this.emit({ type: 'subagentStep', turnId, toolUseId: m.parent_tool_use_id, step: { id: block.tool_use_id, status: block.is_error === true ? 'error' : 'done' } })
            }
          }
        } else if (m.type === 'result') {
          sessionId = m.session_id
          roundEnded = true
          if (aborted) return finish('aborted', { costUsd: m.total_cost_usd })
        }

        const over = end.take(m)
        // Tell the app while Claude is only waiting on background work, so the chat says so.
        if (end.background !== reportedTasks) {
          reportedTasks = end.background
          this.emit({ type: 'backgroundTasks', turnId, count: reportedTasks })
        }
        if (over) {
          const result = end.outcome
          if (!result || result.success) return finish('success', { costUsd: result?.costUsd })
          return finish('error', { costUsd: result.costUsd, message: result.error })
        }
      }
      // The stream ended before the turn was over (e.g. killed after an abort).
      const result = end.outcome
      if (!aborted && result) {
        return result.success ? finish('success', { costUsd: result.costUsd }) : finish('error', { costUsd: result.costUsd, message: result.error })
      }
      finish(aborted ? 'aborted' : 'error', { message: aborted ? undefined : 'the agent stopped without a result' })
    } catch (e) {
      finish(aborted ? 'aborted' : 'error', { message: aborted ? undefined : e instanceof Error ? e.message : String(e) })
    } finally {
      messages.end()
      this.running.delete(turnId)
      this.modes.delete(turnId)
      this.cancelWaiting(turnId)
    }
  }

  /** Give a running turn another message (see `Steering`). */
  steer(turnId: string, messageId: string, text: string, attachments: Attachment[] = []) {
    const returned = () => this.emit({ type: 'steered', turnId, messageId, state: 'returned' })
    const turn = this.running.get(turnId)
    if (!turn) return returned()
    try {
      turn.steering.send(messageId, messageContent(text, attachments))
    } catch (e) {
      this.emit({ type: 'error', message: `couldn't send the message: ${e instanceof Error ? e.message : String(e)}` })
      returned()
    }
  }

  async unsteer(turnId: string, messageId: string) {
    await this.running.get(turnId)?.steering.withdraw(messageId)
  }

  /** Stop one background task or sub-agent of a running turn. */
  async stopTask(turnId: string, taskId: string) {
    try {
      await this.running.get(turnId)?.stopTask(taskId)
    } catch (e) {
      this.emit({ type: 'error', message: `couldn't stop task ${taskId}: ${e instanceof Error ? e.message : String(e)}` })
    }
  }

  abort(turnId: string) {
    this.running.get(turnId)?.abort()
    this.cancelWaiting(turnId)
  }

  /** The user switched modes while a turn was running. */
  async setMode(turnId: string, mode: ChatMode) {
    const turn = this.running.get(turnId)
    if (!turn) return // it finished meanwhile; the next message is sent with the new mode
    try {
      await turn.setMode(mode)
      this.noteMode(turnId, mode)
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      this.emit({ type: 'modeChanged', turnId, mode: this.modes.get(turnId) ?? 'default', error })
    }
  }

  /** Record a turn's mode, and tell the app if it changed. */
  private noteMode(turnId: string, mode: ChatMode) {
    if (this.modes.get(turnId) === mode) return
    this.modes.set(turnId, mode)
    this.emit({ type: 'modeChanged', turnId, mode })
  }

  /** The user answered a permission request. */
  respond(requestId: string, decision: PermissionDecision, answers?: Answers) {
    this.permissions.get(requestId)?.resolve({ decision, answers })
  }

  /** The app's report for a call to one of Tinkr's tools. */
  answerPluginRequest(requestId: string, report: PluginReport) {
    this.pluginRequests.get(requestId)?.resolve(report)
  }

  /** The turn is over or being stopped: nothing it's waiting for matters any more. */
  private cancelWaiting(turnId: string) {
    for (const p of this.permissions.values()) if (p.turnId === turnId) p.resolve({ decision: 'cancelled' })
    for (const p of this.pluginRequests.values()) if (p.turnId === turnId) p.resolve({ text: 'The user stopped this turn.', isError: true })
    // Tell the app to give up on plugin tools this turn is running. Nothing waits for it.
    for (const [callId, turn] of this.runningCalls) {
      if (turn !== turnId) continue
      this.runningCalls.delete(callId)
      this.emit({ type: 'pluginRequest', turnId, requestId: `${turnId}-g${++this.nextPluginRequest}`, action: 'cancelPluginTool', callId })
    }
    for (const [approval, call] of this.approvedCalls) if (call.turnId === turnId) this.approvedCalls.delete(approval)
    for (const [approval, page] of this.approvedPages) if (page.turnId === turnId) this.approvedPages.delete(approval)
  }

  /** Pass a call to one of Tinkr's tools to the app and wait for its report. */
  async askApp(turnId: string, ask: PluginAsk, timeoutMs?: number): Promise<PluginReport> {
    const requestId = `${turnId}-g${++this.nextPluginRequest}`
    // No time limit unless one is given: loading a new plugin waits for the user to
    // answer a dialog. Plugin tools get one, so a stuck window can't stall the chat.
    let timer: ReturnType<typeof setTimeout> | undefined
    const report = await new Promise<PluginReport>((resolveReport) => {
      this.pluginRequests.set(requestId, { turnId, resolve: resolveReport })
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => resolveReport({ text: "Tinkr didn't answer in time. A plugin may have frozen the window.", isError: true }), timeoutMs)
      }
      this.emit({ type: 'pluginRequest', turnId, requestId, ...ask })
    })
    clearTimeout(timer)
    this.pluginRequests.delete(requestId)
    return report
  }

  /**
   * Ask the user in the chat and wait for the reply. 'cancelled' = the turn was stopped
   * (or Claude Code withdrew the request).
   */
  private async askUser(
    turnId: string,
    signal: AbortSignal,
    request: Pick<PermissionRequest, 'toolName' | 'summary' | 'detail' | 'pluginEdit' | 'appChange' | 'outsideEdit' | 'plan' | 'questions'>,
  ) {
    const requestId = `${turnId}-p${++this.nextPermission}`
    const reply = await new Promise<Reply>((resolveReply) => {
      this.permissions.set(requestId, { turnId, resolve: resolveReply })
      signal.addEventListener('abort', () => resolveReply({ decision: 'cancelled' }), { once: true })
      this.emit({ type: 'permissionRequest', turnId, requestId, ...request })
    })
    this.permissions.delete(requestId)
    if (reply.decision === 'cancelled') this.emit({ type: 'permissionCancelled', requestId })
    return reply
  }

  /** Use up the approval of a browser call, for the tool it was given for. (Public for tests.) */
  takePage(turnId: string, approval: string, tool: BrowserToolName) {
    const page = this.approvedPages.get(approval)
    if (!page || page.turnId !== turnId || page.tool !== tool) return undefined
    this.approvedPages.delete(approval)
    return page.ask
  }

  /** Use up an approval from the permission check. (Public for tests.) */
  takeApproval(turnId: string, approval: string) {
    const call = this.approvedCalls.get(approval)
    if (!call || call.turnId !== turnId) return undefined
    this.approvedCalls.delete(approval)
    this.runningCalls.set(approval, turnId)
    return { check: call.check, callId: approval, done: () => void this.runningCalls.delete(approval) }
  }

  /** A card for the chat, kept for when the chat is opened again. */
  private showArtifact(turnId: string, sessionId: string | null, artifact: Artifact) {
    this.emit({ type: 'artifact', turnId, artifact })
    const after = this.pendingShows.get(turnId)?.shift() ?? null
    if (!this.artifactsDir || !sessionId) return
    // Never a problem for the turn: the card is on screen either way.
    void saveArtifact(this.artifactsDir, sessionId, { after, artifact }).catch(() => {})
  }

  /**
   * Options for a chat turn: Claude Code's full toolset, the user's Claude Code
   * settings and CLAUDE.md files, the chat's permission mode, and Tinkr's rules (see
   * `decide`). `project` is undefined when no folder is open; then Claude can only edit
   * files in the plugins folder (if there is one). `sessionId` is read when a request
   * comes in, since a new chat gets its id after the turn starts. (Public for tests.)
   */
  turnOptions(
    turnId: string,
    cliPath: string,
    project: string | undefined,
    pluginsDir?: string,
    sessionId: () => string | null = () => null,
    mode: ChatMode = 'default',
    autoPluginEdits = false,
    blocks?: BlockNote[],
  ): Options {
    const cwd = chatFolder(project)
    this.modes.set(turnId, mode)
    const planning = () => this.modes.get(turnId) === 'plan'
    const stopped = { behavior: 'deny', message: 'The user stopped this turn.', interrupt: true } as const

    // Claude presents its plan. Approving it also picks the mode to carry it out in.
    const reviewPlan = async (input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionResult> => {
      const plan = typeof input.plan === 'string' ? input.plan : ''
      const { decision: answer } = await this.askUser(turnId, signal, { toolName: PLAN_TOOL, summary: '', plan })
      if (answer === 'cancelled') return stopped
      if (answer === 'deny') {
        return { behavior: 'deny', message: "The user wants to keep planning. Don't make changes; wait for them to say what to change in the plan." }
      }
      const next: ChatMode = answer === 'allowAuto' ? 'auto' : 'default'
      if (answer === 'allowForChat') this.editGrants.add(`${sessionId()}:project`)
      this.noteMode(turnId, next)
      return { behavior: 'allow', updatedInput: input, updatedPermissions: [{ type: 'setMode', mode: next, destination: 'session' }] }
    }

    // Claude asks the user something. Their answers go back as part of the tool's input.
    const askQuestions = async (input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionResult> => {
      const questions = toQuestions(input)
      if (!questions.length) return { behavior: 'deny', message: "Tinkr couldn't show those questions. Ask them in your reply instead." }
      const { decision, answers } = await this.askUser(turnId, signal, { toolName: QUESTION_TOOL, summary: '', questions })
      if (decision === 'cancelled') return stopped
      if (decision === 'deny' || !answers) {
        return {
          behavior: 'deny',
          message: "The user skipped your questions. Don't assume answers: do only what doesn't depend on them, then ask in your reply and wait.",
        }
      }
      return { behavior: 'allow', updatedInput: { ...input, answers } }
    }

    // A change to a setting or to whether a plugin is on. "For this chat" covers the
    // ordinary ones; a guarded one is asked about every time.
    const askChange = async (toolName: string, input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionResult> => {
      const { appChange, line } = await describeChange(toolName, input, pluginsDir)
      // Pictures, recordings, layout changes, pointer moves and setting changes are each allowed "for this chat" on their own.
      const kind = toolName === SCREENSHOT_TOOL ? 'screenshot' : toolName === RECORD_TOOL ? 'recording' : toolName === LAYOUT_TOOL ? 'layout' : toolName === POINTER_TOOL ? 'pointer' : 'settings'
      const grant = `${sessionId()}:${kind}`
      if (!appChange.once && this.editGrants.has(grant)) return { behavior: 'allow', updatedInput: input }
      const { decision: answer } = await this.askUser(turnId, signal, { toolName, summary: line, detail: line, appChange })
      if (answer === 'cancelled') return stopped
      if (answer === 'deny') return { behavior: 'deny', message: 'The user declined this in Tinkr.' }
      if (!appChange.once && answer === 'allowForChat') this.editGrants.add(grant)
      return { behavior: 'allow', updatedInput: input }
    }

    // A call to a plugin's tool. The app checks it first, so the user is never asked
    // about one that can't run, and is shown exactly what will.
    const askPluginCall = async (input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionResult> => {
      const report = await this.askApp(
        turnId,
        {
          action: 'checkPluginTool',
          plugin: String(input.plugin ?? ''),
          tool: String(input.tool ?? ''),
          input: input.input as Record<string, unknown> | undefined,
        },
        CHECK_TIMEOUT_MS,
      )
      const check = report.check
      if (report.isError || !check) return { behavior: 'deny', message: report.text }
      // "For this chat" covers one tool as registered now: a reloaded plugin is asked about again.
      const grant = `${sessionId()}:tool:${check.plugin}/${check.tool}:${check.revision}`
      if (!this.editGrants.has(grant)) {
        const { appChange, line, detail } = describePluginCall(check)
        const { decision: answer } = await this.askUser(turnId, signal, { toolName: CALL_PLUGIN_TOOL, summary: line, detail, appChange })
        if (answer === 'cancelled') return stopped
        if (answer === 'deny') return { behavior: 'deny', message: 'The user declined this in Tinkr.' }
        if (answer === 'allowForChat') this.editGrants.add(grant)
      }
      const approval = randomUUID()
      this.approvedCalls.set(approval, { turnId, check })
      return { behavior: 'allow', updatedInput: { plugin: check.plugin, tool: check.tool, input: check.input, approval } }
    }

    // One of the browser tools: the same question every agent gets (browserTools.ts),
    // and a one-time approval so the tool can't run without it.
    const askBrowser = async (toolName: string, input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionResult> => {
      const name = browserToolName(toolName)
      if (!name) return { behavior: 'deny', message: 'Unknown browser tool.' }
      const gated = await gateBrowser(name, input, {
        askApp: (ask, timeoutMs) => this.askApp(turnId, ask, timeoutMs),
        askUser: async (card) => (await this.askUser(turnId, signal, card)).decision,
        grants: this.editGrants,
        session: sessionId,
      })
      if ('stopped' in gated) return stopped
      if ('refused' in gated) return { behavior: 'deny', message: gated.refused }
      const approval = randomUUID()
      this.approvedPages.set(approval, { turnId, tool: name, ask: gated.ask })
      return { behavior: 'allow', updatedInput: { ...(gated.ask.action === 'browserOpen' ? { url: gated.ask.url } : {}), approval } }
    }

    // An edit outside the project and plugins folders. "For this chat" covers one folder,
    // and never the places `isSensitivePath` names.
    const askOutside = async (toolName: string, input: Record<string, unknown>, signal: AbortSignal): Promise<PermissionResult> => {
      const edit = await outsideEdit(resolve(cwd, editTarget(toolName, input) ?? ''), pluginsDir)
      if (!edit) return { behavior: 'deny', message: "Tinkr couldn't tell where that path leads, so it can't ask about it." }
      const granted = [...(this.outsideGrants.get(sessionId() ?? '') ?? [])]
      if (!isSensitivePath(edit.path, pluginsDir) && granted.some((folder) => isInside(edit.path, folder))) {
        return { behavior: 'allow', updatedInput: input }
      }
      const { decision: answer } = await this.askUser(turnId, signal, {
        toolName,
        summary: edit.path,
        detail: permissionDetail(toolName, input),
        outsideEdit: edit,
      })
      if (answer === 'cancelled') return stopped
      if (answer === 'deny') return { behavior: 'deny', message: 'The user declined this in Tinkr.' }
      const id = sessionId()
      if (answer === 'allowForChat' && edit.folder && id) {
        this.outsideGrants.set(id, (this.outsideGrants.get(id) ?? new Set<string>()).add(edit.folder))
      }
      return { behavior: 'allow', updatedInput: input }
    }

    // Claude Code asks for permission: allow or deny by Tinkr's rules, or ask the user.
    const canUseTool: CanUseTool = async (toolName, input, { signal, suggestions }) => {
      if (toolName === PLAN_TOOL) return reviewPlan(input, signal)
      if (toolName === QUESTION_TOOL) return askQuestions(input, signal)
      const policy = decide(toolName, input, project, pluginsDir, planning())
      if (policy.kind === 'allow') return { behavior: 'allow', updatedInput: input }
      if (policy.kind === 'deny') return { behavior: 'deny', message: policy.message }
      if ('browser' in policy) return askBrowser(toolName, input, signal)
      if ('pluginCall' in policy) return askPluginCall(input, signal)
      if (policy.appChange) return askChange(toolName, input, signal)
      if (policy.outside) return askOutside(toolName, input, signal)
      const { pluginEdit, projectEdit } = policy
      // What "for this chat" covers for an edit: one plugin, or the project's files.
      // Tinkr remembers it itself: Claude Code's own suggestion would change the mode.
      const grant = pluginEdit ? `${sessionId()}/${pluginEdit.plugin ?? ''}` : projectEdit ? `${sessionId()}:project` : null
      if (grant && this.editGrants.has(grant)) return { behavior: 'allow', updatedInput: input }

      const { decision: answer } = await this.askUser(turnId, signal, {
        toolName,
        // A plugin file is named from the plugins folder: "notes/index.js".
        summary: describeTool(toolName, input, pluginEdit ? pluginsDir : project),
        detail: permissionDetail(toolName, input),
        ...(pluginEdit ? { pluginEdit } : {}),
      })
      if (answer === 'cancelled') return stopped
      if (answer === 'deny') return { behavior: 'deny', message: 'The user declined this in Tinkr.' }
      if (grant) {
        if (answer === 'allowForChat') this.editGrants.add(grant)
        return { behavior: 'allow', updatedInput: input }
      }
      return {
        behavior: 'allow',
        updatedInput: input,
        ...(answer === 'allowForChat' ? { updatedPermissions: forThisChat(suggestions) } : {}),
      }
    }

    // Runs before every edit tool, in every mode, ahead of the permission check.
    const beforeEdit: HookCallback = async (input) => {
      if (input.hook_event_name !== 'PreToolUse') return {}
      // Tinkr's refusals are made here: auto mode and allow rules approve edits without
      // asking `canUseTool`.
      const policy = decide(input.tool_name, input.tool_input, project, pluginsDir, planning() || input.permission_mode === 'plan')
      if (policy.kind === 'deny') {
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: policy.message } }
      }
      const target = editTarget(input.tool_name, input.tool_input)
      if (!target) return {}
      const path = resolve(cwd, target)
      // Send the file's current text as the review baseline. (If the edit is then
      // denied, the file ends up unchanged and the UI has nothing to review.)
      if ((project && isInside(path, project)) || (pluginsDir && isInside(path, pluginsDir))) {
        const before = await readBaseline(path)
        // undefined = it can't be diffed, so it isn't reviewed
        if (before !== undefined) {
          this.editsInFlight.set(input.tool_use_id, path)
          this.emit({ type: 'fileWillChange', turnId, toolUseId: input.tool_use_id, path, before })
        }
      }
      // Outside the project and plugins folders, insist on the permission check in every
      // mode: neither auto mode nor allow rules cover it.
      if (policy.kind === 'ask' && policy.outside) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask' } }
      // In Tinkr's own folder (plugins), insist on the permission check, so the user is
      // asked even in auto mode or with an allow rule in their Claude Code settings.
      if (!pluginsDir || !isInside(path, dirname(pluginsDir))) return {}
      // Unless they turned that off for auto mode (Settings). Tinkr and Claude Code
      // must both say the turn is in auto mode right now.
      const unasked =
        autoPluginEdits &&
        this.modes.get(turnId) === 'auto' &&
        input.permission_mode === 'auto' &&
        (await isOrdinaryPluginFile(path, pluginsDir))
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: unasked ? 'allow' : 'ask' } }
    }

    // Runs before a tool that changes a setting or turns a plugin on or off. Ordinary
    // changes go through in auto mode. The rest go to the permission check, whatever
    // allow rules the user's Claude Code settings have.
    const beforeChange: HookCallback = async (input) => {
      if (input.hook_event_name !== 'PreToolUse') return {}
      const policy = decide(input.tool_name, input.tool_input, project, pluginsDir, planning() || input.permission_mode === 'plan')
      if (policy.kind === 'deny') {
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: policy.message } }
      }
      const { appChange } = await describeChange(input.tool_name, input.tool_input, pluginsDir)
      // As for plugin edits: Tinkr and Claude Code must both say it's auto mode now.
      const unasked = !appChange.once && !appChange.askInAuto && this.modes.get(turnId) === 'auto' && input.permission_mode === 'auto'
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: unasked ? 'allow' : 'ask' } }
    }

    // Every call to a plugin's tool goes to the permission check, in every mode and
    // whatever allow rules the user's Claude Code settings have.
    const beforePluginCall: HookCallback = async (input) => {
      if (input.hook_event_name !== 'PreToolUse') return {}
      const policy = decide(input.tool_name, input.tool_input, project, pluginsDir, planning() || input.permission_mode === 'plan')
      return policy.kind === 'deny'
        ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: policy.message } }
        : { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask' } }
    }

    // Every browser tool goes to the permission check, in every mode and whatever allow
    // rules the user's Claude Code settings have.
    const beforeBrowser: HookCallback = async (input) =>
      input.hook_event_name === 'PreToolUse' && BROWSER_TOOLS.has(input.tool_name)
        ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask' } }
        : {}

    // Tinkr's tools that only look never need an answer, whatever the mode (auto mode
    // would otherwise have its classifier judge them).
    const allowPluginTool: HookCallback = async (input) =>
      input.hook_event_name === 'PreToolUse' && PLUGIN_TOOLS.has(input.tool_name)
        ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } }
        : {}

    return {
      ...baseOptions(cliPath, cwd),
      tools: { type: 'preset', preset: 'claude_code' },
      // Load the user's Claude Code settings and CLAUDE.md files, as the CLI would.
      settingSources: ['user', 'project', 'local'],
      systemPrompt: {
        type: 'preset',
        preset: 'claude_code',
        append: [TINKR_PROMPT, CLAUDE_BLOCKS_PROMPT, pluginBlocksPrompt(blocks), pluginsDir ? pluginPrompt(pluginsDir) : ''].filter(Boolean).join('\n'),
      },
      ...(pluginsDir
        ? {
            // Claude can read the plugins folder without asking, and the skill in its
            // .claude/skills folder is offered in every chat.
            additionalDirectories: [pluginsDir],
            mcpServers: {
              tinkr: pluginToolServer(
                (ask, timeoutMs) => this.askApp(turnId, ask, timeoutMs),
                { roots: { project, pluginsDir }, show: (artifact) => this.showArtifact(turnId, sessionId(), artifact) },
                { take: (approval) => this.takeApproval(turnId, approval) },
                { take: (approval, tool) => this.takePage(turnId, approval, tool) },
              ),
            },
          }
        : {}),
      permissionMode: mode,
      canUseTool,
      hooks: {
        PreToolUse: [
          { matcher: [...EDIT_TOOLS].join('|'), hooks: [beforeEdit] },
          ...(pluginsDir
            ? [
                { matcher: [...PLUGIN_TOOLS].join('|'), hooks: [allowPluginTool] },
                { matcher: [...CHANGE_TOOLS].join('|'), hooks: [beforeChange] },
                { matcher: CALL_PLUGIN_TOOL, hooks: [beforePluginCall] },
                { matcher: [...BROWSER_TOOLS].join('|'), hooks: [beforeBrowser] },
              ]
            : []),
        ],
      },
    }
  }
}
