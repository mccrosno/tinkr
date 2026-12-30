// AgentProvider for Claude, backed by the Bun sidecar that Rust starts and relays.
// Rust events: "sidecar://line" (one protocol line), "sidecar://log" (stderr), "sidecar://exit" (pid).

import type { SavedTask } from '@shared/protocol'
import { host, onHostEvent } from '../host'
import { parseLine, type Attachment, type BranchKind, type ChatBranch, type ChatMode, type PluginToolCheck, type ReportAttachment, StartCheck, type ReportImage, ReportStill, type ChatSummary, type HistoryItem, type SlashCommandInfo, type UsageReport, type SidecarEvent, type SidecarRequest, type TaskCheck } from '@shared/protocol'
import type { AgentEvent, AgentId, AgentProvider, Answers, BackgroundFileAccess, BackgroundOutcome, BackgroundRun, FileRewind, McpServerInfo, PermissionDecision, RewindFilesRequest, SendOptions } from './types'

/** Answers to history requests; they are resolved by request id, not shown as events. */
type Reply = Extract<SidecarEvent, { type: 'chatList' | 'chatHistory' | 'requestDone' | 'chatBranch' | 'commandList' | 'usageReport' | 'filesRewound' | 'mcpStatusList' | 'sideAnswer' | 'backgroundResult' | 'backgroundFileResult' | 'account' | 'agents' | 'agentModels' | 'agentAccount' | 'agentUsage' | 'agentReset' | 'subagentList' | 'card' | 'sqliteResult' }>
const REPLY_TYPES = new Set(['chatList', 'chatHistory', 'requestDone', 'chatBranch', 'commandList', 'usageReport', 'filesRewound', 'mcpStatusList', 'sideAnswer', 'backgroundResult', 'backgroundFileResult', 'account', 'agents', 'agentModels', 'agentAccount', 'agentUsage', 'agentReset', 'subagentList', 'card', 'sqliteResult'])

/** Distributes a request's type over the union, so `Omit` keeps each variant's fields. */
type WithoutRequestId<T> = T extends unknown ? Omit<T, 'requestId'> : never
type HistoryRequest = WithoutRequestId<Extract<SidecarRequest, { requestId: string }>>

/** Map a sidecar protocol event to a provider-neutral event (null = nothing for the UI). */
export function toAgentEvent(e: SidecarEvent): AgentEvent | null {
  switch (e.type) {
    case 'ready':
      return { type: 'log', message: `sidecar ready (protocol ${e.protocol}, SDK ${e.sdkVersion}, needs Claude Code ≥ ${e.minCliVersion})` }
    case 'status':
      return { type: 'status', cli: e.cli, auth: e.auth, models: e.models ?? [] }
    case 'turnStarted':
      return e
    case 'textDelta':
      return { type: 'text', turnId: e.turnId, text: e.text }
    case 'turnFinished':
    case 'steered':
    case 'toolUse':
    case 'toolResult':
    case 'todos':
    case 'backgroundTasks':
    case 'replyFinished':
    case 'artifact':
    case 'task':
    case 'subagentStep':
    case 'taskMessage':
    case 'thinkingDelta':
    case 'thinkingTokens':
    case 'compacting':
    case 'compacted':
    case 'context':
    case 'mcpServers':
    case 'cardAllowed':
    case 'fileWillChange':
    case 'fileChanged':
    case 'permissionRequest':
    case 'permissionCancelled':
    case 'pluginRequest':
    case 'modeChanged':
    case 'grants':
      return e
    case 'allowedByGrant':
      return { type: 'log', message: `allowed by an earlier answer in this chat: ${e.label}` }
    case 'error':
      return { type: 'log', message: `sidecar error: ${e.message}` }
    case 'chatList':
    case 'chatHistory':
    case 'requestDone':
    case 'chatBranch':
    case 'commandList':
    case 'usageReport':
    case 'filesRewound':
    case 'mcpStatusList':
    case 'sideAnswer':
    case 'subagentList':
    case 'card':
    case 'sqliteResult':
    case 'backgroundResult':
    case 'backgroundFileResult':
    case 'account':
    case 'agents':
    case 'agentModels':
    case 'agentAccount':
    case 'agentUsage':
    case 'agentReset':
    case 'loginUrl': // handled by `signIn`
      return null // answers to requests; the provider resolves them (see `ask`)
  }
}

export class ClaudeSidecarProvider implements AgentProvider {
  readonly id = 'claude'
  readonly label = 'Claude'
  private listeners = new Set<(e: AgentEvent) => void>()
  private nextTurn = 0
  private nextRequest = 0
  /** History requests waiting for their answer, by request id. */
  private waiting = new Map<string, { resolve: (r: Reply) => void; reject: (e: Error) => void }>()
  /** Who to give a sign-in's link to, by request id. */
  private loginUrls = new Map<string, (url: string) => void>()
  /** Current sidecar pid, so exits of processes we already replaced are ignored. */
  private pid: number | null = null

  private dispatch(e: AgentEvent) {
    for (const l of this.listeners) l(e)
  }

  private async request(req: SidecarRequest) {
    await host.sidecar.send({ line: JSON.stringify(req) })
  }

  onEvent(listener: (e: AgentEvent) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async connect() {
    onHostEvent('sidecar.line', (payload) => {
      const e = parseLine<SidecarEvent>(payload)
      if (e?.type === 'loginUrl') return this.loginUrls.get(e.requestId)?.(e.url)
      if (e && REPLY_TYPES.has(e.type)) return this.settle(e as Reply)
      const mapped = e ? toAgentEvent(e) : { type: 'log' as const, message: `unreadable sidecar line: ${payload}` }
      if (mapped) this.dispatch(mapped)
    })
    onHostEvent('sidecar.log', (payload) => this.dispatch({ type: 'log', message: payload }))
    onHostEvent('sidecar.exit', (payload) => {
      if (payload !== this.pid) return
      this.pid = null
      this.failWaiting('the agent process exited')
      this.dispatch({ type: 'disconnected', reason: `the agent process (pid ${payload}) exited` })
    })
    this.pid = await host.sidecar.pid()
    if (this.pid === null) {
      this.dispatch({ type: 'disconnected', reason: 'the agent process failed to start' })
      return
    }
    this.dispatch({ type: 'connected' })
    // Rust started the sidecar before we were listening, so ask for status explicitly.
    await this.refreshStatus()
  }

  async listAgents() {
    const r = await this.ask({ type: 'listAgents' })
    return r.type === 'agents' ? r.agents : []
  }

  async listAgentModels(agent: AgentId, localServer?: string) {
    const r = await this.ask({ type: 'agentModels', agent, localServer })
    return r.type === 'agentModels' ? r.models : []
  }

  refreshStatus() {
    return this.request({ type: 'status' })
  }

  async send(sessionId: string | null, text: string, options: SendOptions = {}) {
    const turnId = `t${Date.now().toString(36)}-${this.nextTurn++}`
    // The options go by the same names as the protocol's fields.
    await this.request({ type: 'send', turnId, resumeSessionId: sessionId, text, ...options })
    return turnId
  }

  /** Send a history request and wait for the answer with the same request id. */
  private async ask(req: HistoryRequest, requestId = this.newRequestId()): Promise<Reply> {
    const answer = new Promise<Reply>((resolve, reject) => this.waiting.set(requestId, { resolve, reject }))
    try {
      await this.request({ ...req, requestId } as SidecarRequest)
    } catch (e) {
      this.waiting.delete(requestId)
      throw e
    }
    const reply = await answer
    if (reply.type === 'requestDone' && reply.error) throw new Error(reply.error)
    return reply
  }

  private newRequestId() {
    return `r${this.nextRequest++}`
  }

  runBackground(run: BackgroundRun) {
    const requestId = this.newRequestId()
    const done = this.ask({ type: 'backgroundRun', ...run }, requestId).then(
      (r): BackgroundOutcome => (r.type === 'backgroundResult' ? r.outcome : { ok: false, error: 'the agent sent no result' }),
      (e): BackgroundOutcome => ({ ok: false, error: e instanceof Error ? e.message : String(e) }),
    )
    // If this can't be sent, the run's own answer says why.
    return { done, cancel: () => void this.request({ type: 'cancelBackgroundRun', requestId }).catch(() => {}) }
  }

  async backgroundFile(access: BackgroundFileAccess) {
    const r = await this.ask({ type: 'backgroundFile', ...access })
    if (r.type !== 'backgroundFileResult') throw new Error('the agent sent no file')
    return r.content
  }

  private settle(reply: Reply) {
    const w = this.waiting.get(reply.requestId)
    this.waiting.delete(reply.requestId)
    w?.resolve(reply)
  }

  /** The sidecar is gone: nothing it was asked will be answered. */
  private failWaiting(reason: string) {
    for (const w of this.waiting.values()) w.reject(new Error(reason))
    this.waiting.clear()
  }

  async listChats(cwd?: string, allFolders = false): Promise<ChatSummary[]> {
    const r = await this.ask({ type: 'listChats', cwd, allFolders })
    return r.type === 'chatList' ? r.chats : []
  }

  async loadChat(sessionId: string, cwd?: string): Promise<{ items: HistoryItem[]; agent?: AgentId }> {
    const r = await this.ask({ type: 'loadChat', sessionId, cwd })
    return r.type === 'chatHistory' ? { items: r.items, agent: r.agent } : { items: [] }
  }

  async loadCard(sessionId: string, cardId: string): Promise<string | null> {
    const r = await this.ask({ type: 'loadCard', sessionId, cardId })
    return r.type === 'card' ? r.data : null
  }

  async querySqlite(file: string, sql: string, maxRows: number) {
    const r = await this.ask({ type: 'sqliteQuery', file, sql, maxRows })
    if (r.type !== 'sqliteResult') throw new Error("Couldn't read the database.")
    return { columns: r.columns, rows: r.rows }
  }

  async renameChat(sessionId: string, title: string, cwd?: string) {
    await this.ask({ type: 'renameChat', sessionId, title, cwd })
  }

  async deleteChat(sessionId: string, cwd?: string) {
    await this.ask({ type: 'deleteChat', sessionId, cwd })
  }

  async moveChatFolder(sessionId: string, folder: string) {
    await this.ask({ type: 'moveChatFolder', sessionId, folder })
  }

  async branchChat(sessionId: string, messageId: string, how: BranchKind, cwd?: string): Promise<ChatBranch> {
    const r = await this.ask({ type: 'branchChat', sessionId, messageId, how, cwd })
    if (r.type !== 'chatBranch') throw new Error('the agent sent no answer')
    return r.branch
  }

  async rewindFiles(request: RewindFilesRequest): Promise<FileRewind> {
    const r = await this.ask({ type: 'rewindFiles', ...request })
    if (r.type !== 'filesRewound') throw new Error('the agent sent no answer')
    return r.result
  }

  async mcpStatus(cwd?: string): Promise<McpServerInfo[]> {
    const r = await this.ask({ type: 'mcpStatus', cwd })
    if (r.type !== 'mcpStatusList') throw new Error('the agent sent no answer')
    return r.servers
  }

  async listCommands(cwd?: string): Promise<SlashCommandInfo[]> {
    const r = await this.ask({ type: 'listCommands', cwd })
    return r.type === 'commandList' ? r.commands : []
  }

  async getUsage(cwd?: string): Promise<UsageReport> {
    const r = await this.ask({ type: 'getUsage', cwd })
    if (r.type !== 'usageReport') throw new Error('the agent sent no usage report')
    return r.report
  }

  async sideQuestion(text: string, sessionId: string | null, options: { cwd?: string; model?: string } = {}) {
    const r = await this.ask({ type: 'sideQuestion', text, sessionId, ...options })
    return r.type === 'sideAnswer' ? r.text : ''
  }

  backgroundTask(turnId: string, toolUseId: string) {
    return this.request({ type: 'backgroundTask', turnId, toolUseId })
  }

  async listSubagents(sessionId: string, cwd?: string): Promise<SavedTask[]> {
    const r = await this.ask({ type: 'subagents', sessionId, cwd })
    return r.type === 'subagentList' ? r.tasks : []
  }

  messageTask(turnId: string, taskId: string, messageId: string, from: string, text: string) {
    return this.request({ type: 'messageTask', turnId, taskId, messageId, from, text })
  }

  stopTask(turnId: string, taskId: string) {
    return this.request({ type: 'stopTask', turnId, taskId })
  }

  abort(turnId: string, opts?: { keepBackground?: boolean }) {
    return this.request({ type: 'abort', turnId, ...opts })
  }

  steer(turnId: string, messageId: string, text: string, attachments?: Attachment[]) {
    return this.request({ type: 'steer', turnId, messageId, text, attachments })
  }

  unsteer(turnId: string, messageId: string) {
    return this.request({ type: 'unsteer', turnId, messageId })
  }

  setMode(turnId: string, mode: ChatMode) {
    return this.request({ type: 'setMode', turnId, mode })
  }

  respondToPermission(requestId: string, decision: PermissionDecision, answers?: Answers, note?: string) {
    return this.request({ type: 'permissionResponse', requestId, decision, answers, note })
  }

  revokeGrant(sessionId: string, grantId?: string) {
    return this.request({ type: 'revokeGrant', sessionId, grantId })
  }

  respondToPluginRequest(requestId: string, { text, isError, attachments, image, recording, stills, check, page, password, start, task }: { text: string; isError: boolean; attachments?: ReportAttachment[]; image?: ReportImage; recording?: ReportImage; stills?: ReportStill[]; check?: PluginToolCheck; page?: string; password?: boolean; start?: StartCheck; task?: TaskCheck }) {
    return this.request({ type: 'pluginResponse', requestId, text, isError, ...(attachments ? { attachments } : {}), ...(image ? { image } : {}), ...(recording ? { recording } : {}), ...(stills ? { stills } : {}), ...(check ? { check } : {}), ...(page !== undefined ? { page } : {}), ...(password ? { password } : {}), ...(start ? { start } : {}), ...(task ? { task } : {}) })
  }

  async getAgentAccount(agent: AgentId) {
    const r = await this.ask({ type: 'agentAccount', agent })
    if (r.type !== 'agentAccount') throw new Error('the agent sent no account')
    return r.account
  }

  async getAgentUsage(agent: AgentId) {
    const r = await this.ask({ type: 'agentUsage', agent })
    if (r.type !== 'agentUsage') throw new Error('the agent sent no usage')
    return r.usage
  }

  async resetAgentLimits(agent: AgentId, key: string) {
    const r = await this.ask({ type: 'agentReset', agent, key })
    if (r.type !== 'agentReset') throw new Error('the agent sent no answer')
    return r.outcome
  }

  async logOutAgent(agent: AgentId) {
    await this.ask({ type: 'agentLogout', agent })
  }

  async getAccount() {
    const r = await this.ask({ type: 'account' })
    if (r.type !== 'account') throw new Error('the agent sent no account')
    return r.details
  }

  signIn(email: string | undefined, onUrl: (url: string) => void) {
    const requestId = this.newRequestId()
    this.loginUrls.set(requestId, onUrl)
    const done = this.ask({ type: 'login', email }, requestId)
      .then(() => {})
      .finally(() => this.loginUrls.delete(requestId))
    // If these can't be sent, the sign-in's own answer says why.
    const tell = (req: SidecarRequest) => void this.request(req).catch(() => {})
    return {
      done,
      sendCode: (code: string) => tell({ type: 'loginCode', loginId: requestId, code }),
      cancel: () => tell({ type: 'cancelLogin', loginId: requestId }),
    }
  }

  async logOut() {
    await this.ask({ type: 'logout' })
  }

  async restart() {
    this.failWaiting('the agent was restarted')
    this.pid = await host.sidecar.restart()
    this.dispatch({ type: 'connected' })
    await this.refreshStatus()
  }
}
