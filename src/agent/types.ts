// The AgentProvider interface. UI code talks to agents only
// through this; Claude (via the sidecar) is the only implementation in v1.

import type { ChatProjectContext, ChatProjectEntry } from '@shared/chatProject'
import type { ContextBreakdown, ContextFigures, SavedTask } from '../../shared/protocol'
import type { SubagentModel } from '../../shared/subagentModel'
import type {
  SharedAccess, ChatGrant, AccountDetails, BlockNote, AgentAccount, AgentUsage, ResetOutcome, Answers, AppChange, Attachment, AttachmentPreview, AuthStatus, ChatMode, ChatSummary, CliStatus, EffortLevel, HistoryItem,
  ModelOption, PermissionDecision, PluginAsk, PluginEdit, PluginToolCheck, Question, SlashCommandInfo, StartCheck, StepUpdate, TaskInfo, TurnOutcome, UsageReport, Artifact, ReportAttachment, ReportImage, ReportStill,
  OutsideEdit, ReplyStyle, SteerState, BranchKind, ChatBranch, BackgroundFileRequest, BackgroundOutcome, BackgroundRunRequest, TodoItem, TaskCheck, TokenCount,
} from '@shared/protocol'
import type { AgentId, AgentInfo } from '@shared/agents'
import type { FileRewind, McpServerInfo, RewindFile } from '@shared/protocol'

export type { FileRewind, McpServerInfo, RewindFile }

/** A file rewind to ask the agent for (see `AgentProvider.rewindFiles`). */
export interface RewindFilesRequest {
  sessionId: string
  messageId: string
  cwd?: string
  pluginsDir?: string
  dryRun: boolean
  /** For a real one: the files and states the user was shown. */
  expect?: RewindFile[]
}

export type { AgentId, AgentInfo }

export type BackgroundRun = Omit<BackgroundRunRequest, 'type' | 'requestId'>
export type BackgroundFileAccess = Omit<BackgroundFileRequest, 'type' | 'requestId'>

export type { ChatGrant, BackgroundOutcome, AccountDetails, AgentAccount, AgentUsage, ResetOutcome,
  Answers, AppChange, Attachment, AttachmentPreview, AuthStatus, ChatMode, ChatSummary, CliStatus, EffortLevel, HistoryItem,
  ModelOption, PermissionDecision, PluginAsk, PluginEdit, PluginToolCheck, Question, SlashCommandInfo, StartCheck, StepUpdate, TaskInfo, TurnOutcome, UsageReport, Artifact, ReportAttachment, ReportImage, ReportStill,
  OutsideEdit, SteerState, BranchKind, ChatBranch, TodoItem, TaskCheck, TokenCount, ContextBreakdown, ContextFigures,
}

/** What a message is sent with, besides its text. `cwd` omitted = a chat without a folder. */
export interface SendOptions {
  /** Omitted = Claude. Others take only `cwd`, `model`, `effort` and `localServer`. */
  agent?: AgentId
  localServer?: string
  cwd?: string
  /** A `ModelOption.value`; omitted = Claude Code's default. */
  model?: string
  effort?: EffortLevel
  attachments?: Attachment[]
  /** Tinkr's plugins folder, so the agent can write plugins. */
  pluginsDir?: string
  /** Reply blocks plugins added, for Claude's instructions. */
  blocks?: BlockNote[]
  /** How the user likes replies laid out; omitted = balanced. */
  replyStyle?: ReplyStyle
  /** How much the agent may do without asking; omitted = manual. */
  mode?: ChatMode
  /** In auto mode, change plugin files without asking (the user's setting). */
  autoPluginEdits?: boolean
  /** Tokens at which Claude compacts the chat by itself; omitted = Claude Code's own size. */
  autoCompactWindow?: number
  /** Which model Claude's sub-agents run on; omitted = picked by what is at stake. */
  subagentModel?: SubagentModel
  /** Shared memory and past-chat search, as the user's switches allow this agent. */
  shared?: SharedAccess
  /** The chat project the chat is in (shared/chatProject.ts). */
  chatProject?: ChatProjectContext
  /** Every chat project's name and chats, for chats_search (shared/chatProject.ts). */
  chatProjects?: ChatProjectEntry[]
  /** A UUID for the message, to fork or rewind at it later. */
  messageId?: string
  /** Continue the chat from here (a `ChatBranch.resumeAt`). */
  resumeAt?: string
}

/** Provider-neutral events the UI consumes. */
export type AgentEvent =
  | { type: 'connected' }
  | { type: 'disconnected'; reason: string }
  | { type: 'status'; cli: CliStatus; auth: AuthStatus; models: ModelOption[] }
  | { type: 'turnStarted'; turnId: string; sessionId: string; model: string; mode?: ChatMode }
  /** A running turn's mode changed (or, with `error`, couldn't be changed). */
  | { type: 'modeChanged'; turnId: string; mode: ChatMode; error?: string }
  | { type: 'text'; turnId: string; text: string }
  /** What became of a message given to a running turn (see `AgentProvider.steer`). */
  | { type: 'steered'; turnId: string; messageId: string; state: SteerState }
  | { type: 'toolUse'; turnId: string; toolUseId: string; name: string; summary: string }
  | { type: 'toolResult'; turnId: string; toolUseId: string; isError: boolean }
  /** Claude's to-do list, whole, each time it changes. */
  | { type: 'todos'; turnId: string; items: TodoItem[] }
  /** Claude has `count` background tasks running (0 = none); the turn stays open until they're done. */
  | { type: 'backgroundTasks'; turnId: string; count: number }
  /** The chat's context changed: live figures, and `/context`'s breakdown when a reply ends. */
  | { type: 'context'; turnId: string; figures: ContextFigures | null; breakdown?: ContextBreakdown | null }
  /** Claude finished answering but background tasks keep the turn open (no `turnFinished` yet). */
  | { type: 'replyFinished'; turnId: string; contextTokens?: number }
  /** Claude shows the user a picture or a small page. */
  | { type: 'artifact'; turnId: string; artifact: Artifact }
  /** A task or sub-agent changed: its whole state. */
  | { type: 'task'; turnId: string; task: TaskInfo }
  /** A step of a sub-agent's work, keyed by the tool call that started it. */
  | { type: 'subagentStep'; turnId: string; toolUseId: string; step: StepUpdate }
  // What became of a `messageTask`: the sub-agent read it, or ended without.
  | { type: 'taskMessage'; turnId: string; messageId: string; delivered: boolean }
  /** Claude's thinking as it streams, and a token estimate of it. */
  | { type: 'thinkingDelta'; turnId: string; text: string }
  | { type: 'thinkingTokens'; turnId: string; tokens: number }
  /** The chat is being compacted (`active`), or that ended. */
  | { type: 'compacting'; turnId: string; active: boolean }
  /** The chat was compacted: tokens before and after. */
  | { type: 'compacted'; turnId: string; trigger: 'manual' | 'auto'; preTokens: number; postTokens?: number; durationMs?: number }
  /** How a Claude turn's MCP servers are doing, for its folder (null = none). */
  | { type: 'mcpServers'; turnId: string; cwd: string | null; servers: McpServerInfo[] }
  /** An edit is about to change `path`; `before` is its text (null = new file). For review baselines. */
  | { type: 'fileWillChange'; turnId: string; toolUseId: string; path: string; before: string | null }
  /** A chat allowed to change card templates wrote one: that content may run. */
  | { type: 'cardAllowed'; turnId: string; name: string; fingerprint: string }
  /** That edit finished; the file on disk may have changed. */
  | { type: 'fileChanged'; turnId: string; toolUseId: string; path: string }
  | { type: 'permissionRequest'; turnId: string; requestId: string; toolName: string; summary: string; detail?: string; pluginEdit?: PluginEdit; appChange?: AppChange; outsideEdit?: OutsideEdit; plan?: string; questions?: Question[]; grant?: { label: string; note: string }; anyFolder?: boolean; agentId?: string }
  /** What is allowed for a chat now (see `revokeGrant`). */
  | { type: 'grants'; sessionId: string; grants: ChatGrant[] }
  | { type: 'permissionCancelled'; requestId: string }
  /** The agent used one of Tinkr's tools (plugins or settings); answer with `respondToPluginRequest`. */
  | ({ type: 'pluginRequest'; turnId: string; requestId: string } & PluginAsk)
  | { type: 'turnFinished'; turnId: string; sessionId: string | null; outcome: TurnOutcome; durationMs: number; costUsd?: number; message?: string; signInNeeded?: boolean; contextPercent?: number | null
      contextTokens?: number; turnCostUsd?: number; tokens?: TokenCount }
  | { type: 'log'; message: string }

/** A sign-in in progress. `done` rejects if it fails or is cancelled. */
export interface SignIn {
  done: Promise<void>
  /** Hand over the code the browser showed. */
  sendCode(code: string): void
  cancel(): void
}

export interface AgentProvider {
  readonly id: string
  readonly label: string
  /** Start listening for events. Resolves once the provider can take requests. */
  connect(): Promise<void>
  onEvent(listener: (event: AgentEvent) => void): () => void
  /** The agents other than Claude, and whether each is installed. */
  listAgents(): Promise<AgentInfo[]>
  /** The models one of them offers; `localServer` is for OpenCode. */
  listAgentModels(agent: AgentId, localServer?: string): Promise<ModelOption[]>
  /** Re-check installation and login; answered with a `status` event. */
  refreshStatus(): Promise<void>
  /** Send a message. `sessionId` continues a conversation; null starts a new one. Returns the turn id. */
  send(sessionId: string | null, text: string, options?: SendOptions): Promise<string>
  abort(turnId: string, opts?: { keepBackground?: boolean }): Promise<void>
  /** Give a running turn another message; `messageId` is a UUID. Answered with `steered`. */
  steer(turnId: string, messageId: string, text: string, attachments?: Attachment[]): Promise<void>
  /** Take back a steered message Claude hasn't read yet. */
  unsteer(turnId: string, messageId: string): Promise<void>
  /** Change a running turn's mode; answered with a `modeChanged` event. */
  setMode(turnId: string, mode: ChatMode): Promise<void>
  /** Answer a `permissionRequest` event; `answers` are for one that asked questions, `note` for a plan sent back. */
  respondToPermission(requestId: string, decision: PermissionDecision, answers?: Answers, note?: string): Promise<void>
  /** Take back what was allowed for a chat: one grant, or all of them. */
  revokeGrant(sessionId: string, grantId?: string): Promise<void>
  /** Answer a `pluginRequest` event with the report the agent reads. */
  respondToPluginRequest(requestId: string, report: { text: string; isError: boolean; attachments?: ReportAttachment[]; image?: ReportImage; recording?: ReportImage; stills?: ReportStill[]; check?: PluginToolCheck; page?: string; password?: boolean; start?: StartCheck; task?: TaskCheck }): Promise<void>
  // Conversation history, per folder (`cwd` omitted = chats without a folder).
  /** Past chats, newest first: in one folder, or with `allFolders` every chat Claude Code has stored. */
  listChats(cwd?: string, allFolders?: boolean): Promise<ChatSummary[]>
  /** A past chat's messages, to show it again before continuing it. */
  /** `agent` omitted = Claude. */
  loadChat(sessionId: string, cwd?: string): Promise<{ items: HistoryItem[]; agent?: AgentId }>
  /** The data of a card `loadChat` left for later (`later` on it); null if it's gone. */
  loadCard(sessionId: string, cardId: string): Promise<string | null>
  /** One read-only query on a SQLite file (a database connection of the user's). */
  querySqlite(file: string, sql: string, maxRows: number): Promise<{ columns: string[]; rows: (string | number | null)[][] }>
  renameChat(sessionId: string, title: string, cwd?: string): Promise<void>
  deleteChat(sessionId: string, cwd?: string): Promise<void>
  /** A saved Claude chat goes on in `folder` from its next message. */
  moveChatFolder?(sessionId: string, folder: string): Promise<void>
  /** Fork or rewind a chat to just before one of the user's messages. */
  branchChat(sessionId: string, messageId: string, how: BranchKind, cwd?: string): Promise<ChatBranch>
  /**
   * Claude only: put back (or with `dryRun`, list) the files Claude's edit tools changed
   * since a user message. A real one replaces the user's files: only on their say-so.
   */
  rewindFiles?(request: RewindFilesRequest): Promise<FileRewind>
  /** Claude only: how the MCP servers a chat in `cwd` would use are doing (`/mcp`). */
  mcpStatus?(cwd?: string): Promise<McpServerInfo[]>
  /** A plugin's message to a running sub-agent; a `taskMessage` event says whether it was read. */
  messageTask(turnId: string, taskId: string, messageId: string, from: string, text: string): Promise<void>
  /** Stop one background task or sub-agent of a running turn. */
  stopTask(turnId: string, taskId: string): Promise<void>
  /** Let a running command or sub-agent carry on while the turn goes on. */
  backgroundTask(turnId: string, toolUseId: string): Promise<void>
  /** The sub-agents of a saved chat. */
  listSubagents(sessionId: string, cwd?: string): Promise<SavedTask[]>
  /** The slash commands Claude Code offers for a folder (skills and commands of its own). */
  listCommands(cwd?: string): Promise<SlashCommandInfo[]>
  /** What `/usage` shows: the account's plan limits. */
  getUsage(cwd?: string): Promise<UsageReport>
  /** A quick question about a chat, answered without adding to it (`/btw`). */
  sideQuestion(text: string, sessionId: string | null, options?: { cwd?: string; model?: string }): Promise<string>
  /** Run a plugin's background session. `done` never rejects; `cancel` stops it. */
  runBackground(run: BackgroundRun): { done: Promise<BackgroundOutcome>; cancel(): void }
  /** Read (null = no such file) or, with `content`, write a file for a background task. */
  backgroundFile(access: BackgroundFileAccess): Promise<string | null>
  /** Who is signed in. */
  /** The same for another agent: who is signed in, its usage, and signing it out. */
  getAgentAccount(agent: AgentId): Promise<AgentAccount>
  getAgentUsage(agent: AgentId): Promise<AgentUsage>
  /** Use a free limit reset. Only for a click the user confirmed. */
  resetAgentLimits(agent: AgentId, key: string): Promise<ResetOutcome>
  logOutAgent(agent: AgentId): Promise<void>
  getAccount(): Promise<AccountDetails>
  /** The agent's own browser sign-in. `onUrl` gets the link in case no browser opened. */
  signIn(email: string | undefined, onUrl: (url: string) => void): SignIn
  logOut(): Promise<void>
  /** Restart the agent process (e.g. after installing or signing in to the CLI). */
  restart(): Promise<void>
}
