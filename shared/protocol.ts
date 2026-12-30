// The sidecar protocol: the only definition of the messages exchanged between the
// webview and the agent sidecar. Both sides import this file.
//
// Transport: one JSON object per line over the sidecar's stdio. Rust relays lines
// without parsing them (see src-tauri/src/sidecar.rs).

import type { AgentId, AgentInfo } from './agents'
import type { SubagentModel } from './subagentModel'
import type { ChatToStart } from './startChat'
import type { ChatProjectContext, ChatProjectEntry, ProjectChange } from './chatProject'
import type { ExportChange } from './exportTool'
import type { ChatChange, ScheduleChange } from './scheduleTool'

/** Bump when a message changes shape in a way the other side must know about. */
export const PROTOCOL_VERSION = 38

/** How many plugin blocks are described in an agent's instructions; `card_help` lists them all. */
export const MAX_BLOCK_NOTES = 40
export const MAX_BLOCK_NOTE_CHARS = 600

/** Tinkr's own data that every agent can be given: shared memory, and past chats to search. */
export interface SharedAccess {
  memory: boolean
  chatSearch: boolean
  /** Agents save memories on their own. Off: only when asked, and every new one is put to the user. */
  autoSave: boolean
}

/** A reply block a plugin added: its fence name and what the plugin says it's for. */
export interface BlockNote {
  name: string
  plugin: string
  use: string
  /** A card template: only its name goes in the instructions. */
  template?: boolean
  /** An inline mark, written `name` + a value in a code span, not a fenced block. */
  inline?: boolean
  /** A layout, written `:::name` … `:::` around text and cards. */
  layout?: boolean
}

// ---------------------------------------------------------------------------
// Webview -> sidecar
// ---------------------------------------------------------------------------

export type SidecarRequest =
  /** Re-check the CLI and the login, then reply with a `status` event. */
  | { type: 'status' }
  /** Which of the other agents are installed. Answered with `agents`. */
  | { type: 'listAgents'; requestId: string }
  /** The models an agent other than Claude offers. Answered with `agentModels`. */
  | { type: 'agentModels'; requestId: string; agent: AgentId; localServer?: string }
  /**
   * Run one agent turn. `resumeSessionId` continues an earlier conversation
   * (Claude Code stores sessions itself, per working directory); null starts a new one.
   * `cwd` is the open project folder. Omitted means a chat without a folder: it runs in
   * the home folder (like the CLI started there). Edits there, like any edit outside the
   * project and plugins folders, are asked about (see `OutsideEdit`) and aren't reviewed
   * afterwards. `model` and `effort` omitted = Claude Code's defaults.
   * `pluginsDir` is Tinkr's plugins folder. With it, Claude can write plugins: it may
   * read the folder, edit it (after asking the user), and use Tinkr's own tools, for
   * plugins and settings (see `pluginRequest`). `mode` omitted = manual ("default").
   * `autoPluginEdits` is the user's setting that lets auto mode change plugin files
   * without asking; omitted = every plugin edit is asked about.
   * `agent` omitted = Claude. Any other agent (shared/agents.ts) takes only the text,
   * `cwd`, `resumeSessionId`, `model`, `effort` and `localServer`, and always runs in
   * manual mode. `localServer` is a model server OpenCode may offer as "local".
   */
  | {
      type: 'send'
      turnId: string
      agent?: AgentId
      localServer?: string
      resumeSessionId: string | null
      text: string
      cwd?: string
      model?: string
      effort?: EffortLevel
      attachments?: Attachment[]
      pluginsDir?: string
      /** Reply blocks plugins added, for Claude's instructions. */
      blocks?: BlockNote[]
      /** How the user likes replies laid out (Settings > Chat); omitted = balanced. */
      replyStyle?: ReplyStyle
      mode?: ChatMode
      autoPluginEdits?: boolean
      /** Tokens at which Claude Code compacts the chat by itself (at least 100000); omitted = its own size. Claude only. */
      autoCompactWindow?: number
      /** Which model Claude's sub-agents run on; omitted = Claude picks by what is at stake. Claude only. */
      subagentModel?: SubagentModel
      /** Which of Tinkr's shared data this agent may use, from the user's switches. Omitted = neither. */
      shared?: SharedAccess
      /**
       * The chat project the chat is in (shared/chatProject.ts); omitted = none. Every agent is
       * told its name, About text and added files; with the switches on, it also gets the
       * project's memories and may read its chats in any folder. The sidecar checks it and
       * drops what isn't valid.
       */
      chatProject?: ChatProjectContext
      /**
       * Every chat project's id, name and chat ids (since 3.2.0; omitted = none to tell of).
       * Only for chats_search: filtering by project and naming each result's. It gives no
       * access: another project's chats are still asked about. The sidecar checks it.
       */
      chatProjects?: ChatProjectEntry[]
      /** A UUID the app picks for this message, so the chat can later be forked or rewound at it. */
      messageId?: string
      /** With `resumeSessionId`: continue from this entry (see `chatBranch`), dropping what came after. */
      resumeAt?: string
    }
  /**
   * Give a running turn another message. Claude reads it at its next step (after the tool
   * call it's on, or after the reply it's writing). `messageId` is a UUID the app picks.
   * Answered with a `steered` event, at the latest just before the turn ends.
   */
  | { type: 'steer'; turnId: string; messageId: string; text: string; attachments?: Attachment[] }
  /** Take back a `steer` Claude hasn't read yet. If it already has, its "taken" stands. */
  | { type: 'unsteer'; turnId: string; messageId: string }
  /** Stop one background task or sub-agent of a running turn. Its `task` event follows. */
  | { type: 'stopTask'; turnId: string; taskId: string }
  // A plugin's message to a running sub-agent (`api.tasks.send`). `from` is the plugin's
  // name. Answered by `taskMessage`.
  | { type: 'messageTask'; turnId: string; taskId: string; messageId: string; from: string; text: string }
  /** Let a running command or sub-agent carry on by itself, so the turn goes on without waiting for it. */
  | { type: 'backgroundTask'; turnId: string; toolUseId: string }
  /** The sub-agents of a saved chat. Answered with `subagentList`. */
  | { type: 'subagents'; requestId: string; sessionId: string; cwd?: string }
  /** Change a running turn's permission mode. Answered with `modeChanged`. */
  | { type: 'setMode'; turnId: string; mode: ChatMode }
  /** Stop a running turn. The turn still ends with `turnFinished` (outcome "aborted"). With
   *  `keepBackground`, only Claude's answer stops while background tasks are running, and the
   *  turn goes on until they are done. */
  | { type: 'abort'; turnId: string; keepBackground?: boolean }
  /**
   * The user's answer to a `permissionRequest`. For one with `questions`: "allow" with
   * `answers` answers them, and "deny" skips them. For a plan: "deny" with a `note` asks
   * for it to be revised as the note says (Claude only), and without one rejects it.
   */
  | { type: 'permissionResponse'; requestId: string; decision: PermissionDecision; answers?: Answers; note?: string }
  /**
   * The app's answer to a `pluginRequest`: `text` is the report Claude reads, and
   * `isError` says the plugin isn't working. `image` is a picture Claude is to see too
   * (the `screenshot` tool). For `record`, `recording` is the file and `stills` are
   * frames of it for Claude to see. `attachments` are what a plugin's tool returned
   * for the agent besides its text.
   */
  | { type: 'pluginResponse'; requestId: string; text: string; isError: boolean; attachments?: ReportAttachment[]; image?: ReportImage; recording?: ReportImage; stills?: ReportStill[]; check?: PluginToolCheck; page?: string; password?: boolean; start?: StartCheck; task?: TaskCheck }
  // Conversation history. Each of these is answered by an event with the same
  // `requestId`: `chatList`, `chatHistory`, or `requestDone` (also used for failures).
  // `cwd` means the same as in `send` (omitted = chats without a folder).
  /**
   * The chats in a folder, newest first, or with `allFolders` every chat Claude Code has
   * stored (from the CLI, Desktop's Code tab and Tinkr alike). Answered with `chatList`.
   */
  | { type: 'listChats'; requestId: string; cwd?: string; allFolders?: boolean }
  /** One chat's messages, to show it again. Answered with `chatHistory`. */
  | { type: 'loadChat'; requestId: string; sessionId: string; cwd?: string }
  /** One read-only query on a SQLite file the user made a connection to. Answered with `sqliteResult`. */
  | { type: 'sqliteQuery'; requestId: string; file: string; sql: string; maxRows: number }
  /** The data of a card `chatHistory` left for later. Answered with `card`. */
  | { type: 'loadCard'; requestId: string; sessionId: string; cardId: string }
  | { type: 'renameChat'; requestId: string; sessionId: string; title: string; cwd?: string }
  | { type: 'deleteChat'; requestId: string; sessionId: string; cwd?: string }
  /** A Claude chat goes on in another folder (since 2.6.0). Not while it is running. */
  | { type: 'moveChatFolder'; requestId: string; sessionId: string; folder: string }
  /**
   * Go back to just before the user message `messageId`. "fork" copies the chat up to there
   * into a new one; "rewind" says where the next `send` is to resume this one. Answered
   * with `chatBranch`.
   */
  | { type: 'branchChat'; requestId: string; sessionId: string; messageId: string; how: BranchKind; cwd?: string }
  /**
   * The slash commands Claude Code offers in a folder: its skills, and its own commands that
   * work outside a terminal. Answered with `commandList`.
   */
  | { type: 'listCommands'; requestId: string; cwd?: string }
  /** What `/usage` shows: this account's plan limits. Answered with `usageReport`. */
  | { type: 'getUsage'; requestId: string; cwd?: string }
  /**
   * Put the files Claude's edit tools changed back as they were just before the user message
   * `messageId` (Claude Code's file checkpointing). `dryRun` only says what would change.
   * A real one is refused unless the files and their states are still `expect` (what the
   * user was shown). Answered with `filesRewound`.
   */
  | { type: 'rewindFiles'; requestId: string; sessionId: string; messageId: string; cwd?: string; pluginsDir?: string; dryRun: boolean; expect?: RewindFile[] }
  /** How Claude Code's MCP servers for a folder are doing (`/mcp`). Answered with `mcpStatusList`. */
  | { type: 'mcpStatus'; requestId: string; cwd?: string }
  /**
   * A quick question about a chat (`/btw`): answered from a copy of it, so it isn't added
   * to the chat and doesn't wait for a running turn. Answered with `sideAnswer`.
   */
  | { type: 'sideQuestion'; requestId: string; text: string; sessionId: string | null; cwd?: string; model?: string }
  // The Account page, all done with Claude Code's own `claude auth` commands.
  /** Who is signed in. Answered with `account`. */
  | { type: 'account'; requestId: string }
  /**
   * Run `claude auth login`, which opens the browser. A `loginUrl` event gives the link
   * meanwhile; `requestDone` follows once signed in (or with `error`).
   */
  | { type: 'login'; requestId: string; email?: string }
  /** The code the browser showed, for the sign-in `loginId` (a `login`'s requestId). */
  | { type: 'loginCode'; loginId: string; code: string }
  | { type: 'cancelLogin'; loginId: string }
  /** Run `claude auth logout`. Answered with `requestDone`. */
  | { type: 'logout'; requestId: string }
  // The same for the other agents, asked of each one's own program.
  /** Who is signed in to it. Answered with `agentAccount`. */
  | { type: 'agentAccount'; requestId: string; agent: AgentId }
  /** Its plan limits or recorded usage. Answered with `agentUsage`. */
  | { type: 'agentUsage'; requestId: string; agent: AgentId }
  /**
   * Use one of the account's free limit resets, which can't be undone: only ever sent for a
   * click the user confirmed. `key` names this attempt, so asking again with it can't use a
   * second one. Answered with `agentReset`.
   */
  | { type: 'agentReset'; requestId: string; agent: AgentId; key: string }
  /** Take back what was allowed for a chat: one grant, or all of them without `grantId`. */
  | { type: 'revokeGrant'; sessionId: string; grantId?: string }
  /** Sign it out. Answered with `requestDone`. */
  | { type: 'agentLogout'; requestId: string; agent: AgentId }
  | BackgroundRunRequest
  | BackgroundFileRequest
  /** Stop a background run. It still answers, with `cancelled`. */
  | { type: 'cancelBackgroundRun'; requestId: string }

/**
 * Run one background session for a plugin: apart from every chat, not saved, with only
 * the read-only `tools`, limited to `reads` inside the plugin folder `plugin`. It answers
 * with data matching `schema`. Answered with `backgroundResult`.
 */
export interface BackgroundRunRequest {
  type: 'backgroundRun'
  requestId: string
  pluginsDir: string
  /** The folder the run is about: its working folder. */
  plugin: string
  prompt: string
  schema: Record<string, unknown>
  tools: string[]
  /** Patterns such as "<plugin>/**" (see shared/background.ts). */
  reads: string[]
  model?: string
}

/** Read a file for a background task, or with `content` write it. Answered with `backgroundFileResult`. */
export interface BackgroundFileRequest {
  type: 'backgroundFile'
  requestId: string
  pluginsDir: string
  plugin: string
  /** Relative to the plugin's folder, with forward slashes. */
  path: string
  /** The task's `reads` or `writes`: `path` must match one. */
  patterns: string[]
  content?: string
}

/** How a background run ended. */
export interface BackgroundOutcome {
  ok: boolean
  /** The data Claude answered with, when `ok`. */
  result?: unknown
  error?: string
  /** It was stopped, by the user or because the plugin was unloaded. */
  cancelled?: boolean
  costUsd?: number
  /** It ran but gave no usable answer, so a stronger model may do better. */
  badAnswer?: boolean
  /** What it did, for the Tasks panel. Not passed to the plugin. */
  steps?: StepUpdate[]
}

/** One of Claude Code's slash commands (a skill, or a command of its own that works here). */
export interface SlashCommandInfo {
  /** Without the leading slash. */
  name: string
  description: string
  /** What follows the name, e.g. "<file>"; empty if it takes nothing. */
  argumentHint: string
  aliases: string[]
}

/** One line of Claude's own to-do list (its TodoWrite tool). `doing` is the form shown while it's in progress. */
export interface TokenCount {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/**
 * What is in a chat's context window, from the usage Claude's latest message reported.
 * Sub-agents have windows of their own and are left out.
 */
export interface ContextFigures {
  /** Tokens in the context: everything Claude read for its latest message, plus what it wrote. */
  tokens: number
  /** The parts of `tokens`. All null right after a compaction, which only reports the total. */
  input: number | null
  cacheRead: number | null
  cacheWrite: number | null
  output: number | null
  model: string | null
  /** The model's context window; null until Claude Code has said. */
  window: number | null
}

/** One row of what Claude Code's `/context` counts. */
export interface ContextItem {
  name: string
  tokens: number
}

/** What Claude Code's `/context` shows, taken when a reply ends. */
export interface ContextBreakdown {
  /** Tokens in the context. */
  total: number
  /** The room there is: the model's window, or the Autocompact size when that is smaller. */
  max: number
  /** The model's whole window. */
  window: number
  /** Where Claude compacts by itself; null if it doesn't. */
  autoCompactAt: number | null
  model: string
  /** "used" rows add up to `total`. "deferred" rows are tool definitions not loaded, so not in it. */
  categories: (ContextItem & { id: string | null; kind: 'used' | 'free' | 'buffer' | 'deferred' })[]
  memoryFiles: { path: string; type: string; tokens: number }[]
  mcpTools: (ContextItem & { server: string; loaded: boolean })[]
  skills: (ContextItem & { source: string })[]
  agents: (ContextItem & { source: string })[]
  /** The conversation itself by what it is made of; null when Claude Code doesn't say. */
  messages: {
    toolCalls: number
    toolResults: number
    attachments: number
    assistant: number
    user: number
    tools: { name: string; callTokens: number; resultTokens: number }[]
  } | null
}

export interface TodoItem {
  text: string
  doing: string
  status: 'pending' | 'in_progress' | 'completed'
}

/** A background task or sub-agent of a turn. */
export interface TaskInfo {
  id: string
  /** The `toolUse` that started it; the key of its `subagentStep`s. */
  toolUseId?: string
  /** "local_agent" (a sub-agent), "local_bash" (a background command), or something else Claude Code adds. */
  kind: string
  /** For a sub-agent: its type, e.g. "Explore". */
  agentType?: string
  description: string
  /** A sub-agent's current step in words, e.g. "Reading README.md". */
  activity?: string
  /** What it was asked to do (a sub-agent's prompt). */
  prompt?: string
  status: 'running' | 'paused' | 'completed' | 'failed' | 'stopped'
  /** False while Claude is waiting for it; true once it runs on its own. */
  background: boolean
  /** The model it runs on, once it has answered. */
  model?: string
  /** It can't be stopped by itself (another agent's sub-agent that doesn't offer it). */
  noStop?: boolean
  /** The sub-agent that started it, if any. */
  parentTaskId?: string
  /** Milliseconds since the epoch. */
  startedAt: number
  endedAt?: number
  tokens?: number
  toolUses?: number
  /** The latest tool it used. */
  lastTool?: string
  /** A one-line status, or how it ended. */
  summary?: string
  error?: string
}

/** A change to one step of a sub-agent's work: sent when it starts and again when it ends. */
export interface StepUpdate {
  id: string
  kind?: 'tool' | 'text'
  /** The tool's name. */
  name?: string
  /** A tool's target, or the text a sub-agent wrote. */
  summary?: string
  /** What the agent said a tool call is for (a command's `description`). */
  about?: string
  status?: 'running' | 'done' | 'error'
  /** A tool call's input and what came back, to read (cut off when very long). */
  input?: string
  output?: string
  /** Pictures the call came back with (a screenshot, an image file it read), as data: URLs. */
  pictures?: string[]
}

/** A sub-agent of a saved chat (see `subagents`). */
export interface SavedTask {
  task: TaskInfo
  steps: StepUpdate[]
}

/** The plan limits `/usage` shows. A window's `used` is a percentage, 0 to 100. */
export interface UsageReport {
  /** "pro", "max", ...; null when signed in with an API key. */
  plan: string | null
  /** False for an API key or a cloud provider: there are no plan limits to show. */
  limitsAvailable: boolean
  windows: { label: string; used: number | null; resetsAt: string | null }[]
  /**
   * Set when the windows come from a chat turn's rate limit event instead of a fresh
   * answer: the ISO time of that reading.
   */
  asOf?: string
  /** Extra usage (credits), when the plan has it on. */
  extra?: { used: number | null; limit: number | null; currency?: string }
}

/** One thing a plugin's tool sends the agent besides text, already checked by the app. */
export type ReportAttachment = { type: 'image' } & ReportImage

/** A picture in an answer to a tool call. */
export interface ReportImage {
  /** "image/png". */
  mediaType: string
  /** The bytes, base64-encoded. */
  data: string
}

/**
 * Something Claude shows the user in the chat, outside its text: a picture (a screenshot, or
 * an image file in the project), a sound file played in place, or a small web page, drawn in
 * a sandbox with no access to Tinkr.
 */
/**
 * A card from a saved chat whose `data` was left out so the chat can be shown at once
 * (`data` is ''); `loadCard` fetches it. The size, for pictures, holds its place meanwhile.
 */
export interface CardLater {
  width?: number
  height?: number
  /** It was asked for and couldn't be read. */
  failed?: true
}

export type Artifact = {
  /** Cards given the same name share one gallery (src/chat/gallery.ts). */
  group?: string
} & (
  | { id: string; kind: 'image'; title: string; mediaType: string; data: string; later?: CardLater; /** Where the picture was saved: relative to the project, or the whole path for one an agent generated. */ savedTo?: string; /** An agent sent it; a reply can place it in a `media` block. */ generated?: true }
  | { id: string; kind: 'audio'; title: string; mediaType: string; data: string; later?: CardLater; /** The file's path, relative to the project. */ savedTo?: string }
  | { id: string; kind: 'video'; title: string; mediaType: string; data: string; later?: CardLater; savedTo?: string }
  | { id: string; kind: 'html'; title: string; html: string }
  /** A line saying an agent changed shared memory (`title` is the memory's). */
  | { id: string; kind: 'memory'; title: string; action: 'saved' | 'updated' | 'deleted'; memoryId: string; scope: 'global' | 'project' | 'chat-project' }
)

export type BranchKind = 'fork' | 'rewind'

/**
 * Where a chat goes on from. For "fork", `sessionId` is the new chat; for "rewind" it's the
 * same chat and `resumeAt` is for the next `send`. A null `sessionId` means the message was
 * the chat's first: there is nothing before it, so a new chat starts.
 */
export interface ChatBranch {
  sessionId: string | null
  resumeAt?: string
}

/**
 * A file a file rewind would put back. "claude": it is as Claude's last edit in this chat
 * left it. "changed": it has changed since (the user, a command, another chat or program).
 * "unknown": Tinkr has no record of Claude's edit, so it can't tell.
 */
export interface RewindFile {
  path: string
  state: 'claude' | 'changed' | 'unknown'
}

/** What a file rewind would do (a dry run), or did. */
export interface FileRewind {
  /** False: files can't be put back for that message; `error` says why. */
  canRewind: boolean
  error?: string
  files: RewindFile[]
  insertions?: number
  deletions?: number
  /** After a real rewind: copies of the files as they were just before it. */
  backupDir?: string
  /** After a real rewind: tracked files left alone because of a link at their path. */
  skippedLinks?: number
}

/** How Claude Code is getting on with an MCP server. No configuration and no secrets. */
export type McpState = 'connected' | 'needs-auth' | 'failed' | 'pending' | 'disabled'

export interface McpServerInfo {
  name: string
  status: McpState
  /** Where it is configured: user, project, local, claudeai, plugin... */
  scope?: string
  /** Why it failed, with anything that looks like a secret taken out. */
  error?: string
  /** How many tools it offers, once connected. */
  tools?: number
}

/** How much thinking Claude does (the API's effort levels). */
export type EffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/**
 * Claude Code's permission mode for a chat. "default" is the one Claude Code calls
 * Manual: it asks before edits, commands and network access. "plan": Claude looks and
 * proposes, and changes nothing until the user approves its plan. "auto": Claude Code's
 * classifier approves or blocks actions itself, asking only when it can't decide.
 */
export type ChatMode = 'default' | 'plan' | 'auto' | 'bypass'

/** A file sent with a message. Images and PDFs go to Claude as-is; text files as text documents; any other file is saved by the sidecar and Claude is told its path. */
/** How the user likes replies laid out: told to every agent in its instructions (`sidecar/src/replyBlocks.ts`). */
export const REPLY_STYLES = ['compact', 'balanced', 'visual'] as const
export type ReplyStyle = (typeof REPLY_STYLES)[number]

export interface Attachment {
  name: string
  /** image/png, image/jpeg, image/gif, image/webp, application/pdf, text/plain, or application/octet-stream for any other file. */
  mediaType: string
  /** The file's bytes, base64-encoded. */
  data: string
}

// ---------------------------------------------------------------------------
// Sidecar -> webview
// ---------------------------------------------------------------------------

/** Whether a usable Claude Code CLI was found. */
export type CliStatus =
  | { state: 'ok'; path: string; version: string }
  | { state: 'missing'; searched: string[] }
  | { state: 'outdated'; path: string; version: string; minVersion: string }
  | { state: 'error'; path: string; message: string }

/** Which credential the CLI will use. Tinkr never logs in itself. */
export type AuthStatus =
  | { state: 'subscription'; plan: string }
  | { state: 'apiKey'; source: string }
  | { state: 'signedOut' }
  | { state: 'unknown'; detail: string }

/** What `claude auth status` says. */
export interface AgentAccount {
  /** Null = the agent has no way to say. */
  loggedIn: boolean | null
  email?: string
  plan?: string
  /** For an agent with several providers (OpenCode), the ones connected. */
  providers?: string[]
  /** Why it couldn't be told. */
  note?: string
}

export interface AgentUsage {
  plan?: string
  /** `used` is a percentage; `resetsAt` an ISO time. */
  limits: { label: string; used: number | null; resetsAt: string | null; windowMinutes?: number }[]
  notes: string[]
  /** Bought usage credits, if the agent says (Codex). `balance` is its own text. */
  credits?: { unlimited: boolean; balance: string | null }
  /**
   * Free limit resets waiting to be used (Codex). `items` may list fewer than `available`;
   * `expiresAt` is an ISO time, null for one that doesn't expire.
   */
  resets?: { available: number; items: { title?: string; expiresAt: string | null }[] }
}

/** How using a free limit reset went, in the agent's own terms. */
export const RESET_OUTCOMES = ['reset', 'nothingToReset', 'noCredit', 'alreadyRedeemed'] as const
export type ResetOutcome = (typeof RESET_OUTCOMES)[number]

/** Something the user allowed for the rest of a chat, as listed for revoking. */
export interface ChatGrant {
  id: string
  label: string
}

export interface AccountDetails {
  loggedIn: boolean
  email?: string
  organization?: string
  plan?: string
  /** ISO time the stored login stops working. */
  expiresAt?: string
  /** ANTHROPIC_API_KEY is set, which Claude Code uses instead of the stored login. */
  apiKeyInEnv: boolean
}

export type TurnOutcome = 'success' | 'aborted' | 'error'

export type SteerState = 'taken' | 'withdrawn' | 'returned'

/** Set on a permission request to edit a file outside the project and plugins folders. */
export interface OutsideEdit {
  /** The file, absolute, with links followed: what would really be written. */
  path: string
  /** What "allowForChat" would cover, with everything below it; null if only this one edit can be allowed. */
  folder: string | null
}

/**
 * "allowForChat" also allows similar requests for the rest of this conversation.
 *
 * For a plan (a request with `plan` set): "allow" approves it and goes on in manual
 * mode, "allowForChat" does the same but lets edits through without asking, "allowAuto"
 * approves it and switches to auto mode. Only those three approve one: "deny" rejects it, or
 * asks for changes (see `permissionResponse`), and plan mode goes on either way.
 */
/** "doHere" (only on a card to start a chat): don't, and do the work in this chat instead. */
export type PermissionDecision = 'allow' | 'allowForChat' | 'allowPlugin' | 'allowAlways' | 'allowAuto' | 'allowAnyFolder' | 'doHere' | 'deny'

/** Set on a permission request to edit Tinkr's plugins folder. `plugin` is null for a file outside any plugin. */
export interface PluginEdit {
  plugin: string | null
}

/** One of Claude's multiple-choice questions (its AskUserQuestion tool). */
export interface Question {
  question: string
  /** A very short label, e.g. "Library". */
  header: string
  /** The user can type their own answer instead. */
  options: QuestionOption[]
  /** More than one option can be picked. */
  multiSelect: boolean
}

export interface QuestionOption {
  label: string
  description: string
  /** Something to compare the options by, such as a code snippet. */
  preview?: string
}

/** The user's answers, by question text. Several picks are joined with ", ". */
export type Answers = Record<string, string>

/**
 * One of Claude's browser tools, as the user approved it. `origin` is the site they were
 * shown: the app refuses if the page is on another by the time it runs.
 */
export type BrowserAsk =
  | { action: 'browserOpen'; url: string }
  | { action: 'browserRead'; origin: string }
  | { action: 'browserConsole'; origin: string }
  | { action: 'browserScreenshot'; origin: string }
  /** `ref` is an element's number from `browserRead`. */
  /** `who` is the agent's name, written beside its cursor. */
  | { action: 'browserClick'; origin: string; ref: number; who: string }
  | { action: 'browserType'; origin: string; ref: number; text: string; submit: boolean; who: string; allowPassword: boolean }
  | { action: 'browserScroll'; origin: string; direction: 'up' | 'down'; ref: number | null; who: string }
  | { action: 'browserJs'; origin: string; code: string }

/**
 * What Tinkr's own tools ask the app to do. "reload": load a plugin afresh and
 * report. "status": just report. "inspect": describe what's on screen, without any of
 * its text: inside one `part` (narrowed to a `panel`), and/or what the plugin `name`
 * has put in the window. With none of the three, an overview of the named parts.
 * "listPlugins": every plugin and its state. "listSettings": Tinkr's settings, or with
 * `name` that plugin's. "changeSetting": set one (`value` left out or null = back to the
 * default). "setPluginEnabled": turn a plugin on or off. "listPanels": every panel and
 * where it is. "changeLayout": open, close, resize or move panels (see `LayoutChange`).
 * "listComponents": the shared component library that plugins draw with (read only).
 * "listTasks", "checkTask", "readTask": look at the Tasks panel's tasks (read only).
 * "movePointer": put the mouse pointer on a panel, or on a spot in the window.
 * "startChat": spin off another chat that runs on its own. "renameChat": give a chat a new title.
 * "checkCommand": may this slash command be run for the agent, before the user is asked.
 * "runCommand": run it once the reply has ended, as approved.
 * "listPluginTools": the tools plugins offer Claude. "checkPluginTool": is there such a
 * tool and are the inputs right (answered with a `check`), before the user is asked.
 * "callPluginTool": run it, as approved. "cancelPluginTool": the turn was stopped.
 * "browserPage": where the Browser panel is (answered with `page`, "" = nowhere), before
 * the user is asked about one of the browser tools; the rest are those tools (`BrowserAsk`).
 * The sidecar has asked the user, where needed, before a change is sent.
 */
export type PluginAsk =
  | { action: 'reload'; name: string }
  /** Load a card template and report what's wrong with it (`reload_card`). */
  | { action: 'reloadCard'; name: string }
  | { action: 'status'; name: string }
  | { action: 'inspect'; name?: string; part?: string; panel?: string }
  | { action: 'listPlugins' }
  /**
   * Run a data card's lines for the agent (`query_data`): a file in the chat's folder, typed
   * rows, or a database or plugin source. The last two run only with `approved`, which the
   * sidecar sets after the user said yes to this call.
   */
  | { action: 'queryData'; query: string; approved?: boolean }
  /** How to write a card (`card_help`): one card's format, or without a name the list. */
  | { action: 'cardHelp'; name?: string }
  /** How to use Tinkr: one help topic, or without one the list of them. */
  | { action: 'help'; topic?: string }
  /**
   * Take a picture of Tinkr's window, or with `panel` just that panel. With `region`, just that
   * rectangle (CSS pixels from the window's top-left corner, or the panel's when `panel` is given).
   * The user has said yes already.
   */
  | { action: 'screenshot'; panel?: string; region?: { x: number; y: number; width: number; height: number } }
  /**
   * Record the window, or one panel, for `seconds` after waiting `delay` seconds, aiming
   * for `fps` frames a second, and hand back `stills` of the frames. The user has said yes already.
   */
  | { action: 'record'; panel?: string; seconds: number; delay: number; format: RecordFormat; fps: number; stills: number; audio?: boolean; click?: { x: number; y: number }; activate?: boolean; region?: { x: number; y: number; width: number; height: number } }
  | { action: 'listSettings'; name?: string }
  | { action: 'changeSetting'; key: string; value?: SettingValue; name?: string }
  | { action: 'setPluginEnabled'; name: string; enabled: boolean }
  /** Without `chatId`, as the asking chat sees them; with it, as that other chat does (a session id, or a chat id from `startChat`). */
  | { action: 'listPanels'; chatId?: string }
  /** Before the user is asked about changing another chat's panels: which chat it is, or why it can't be. */
  | ({ action: 'checkLayoutChat'; chatId: string } & Partial<Omit<LayoutChange, 'chatId'>>)
  /** `list_components`: one component in full (`id`), or a list narrowed by `provider` and `query` words. */
  | { action: 'listComponents'; id?: string; provider?: string; query?: string }
  /** The tasks of every open chat and plugins' runs, without their content. */
  | { action: 'listTasks' }
  /** Before read_task: which task, and whose (answered with `task`). */
  | { action: 'checkTask'; id: string }
  /** What a task was asked and did. The user has said yes where one was needed. */
  | { action: 'readTask'; id: string }
  | ({ action: 'changeLayout' } & LayoutChange)
  | { action: 'movePointer'; panel?: string; x?: number; y?: number }
  /** Start another chat with `prompt` as its first message, running beside this one. The app answers with the new chat's id. */
  | { action: 'startChat'; chats: ChatToStart[]; agent?: AgentId; nest?: boolean; report?: boolean; then?: string[] }
  /** Before the user is asked about starting a chat: was it already approved, or asked after a helper's reply? */
  | { action: 'checkStartChat'; titles: string[] }
  /** Before `hand_off`: have the chat's sub-agents ended, and did the user ask for it (`start: 'planned'`)? */
  | { action: 'checkHandOff' }
  /** Carry this chat's work on in a new one that starts from `brief`. */
  | { action: 'handOff'; brief: string; carryOn?: boolean }
  /** Before the user is asked about sending a message to a chat this one started: does it exist, may it be sent? `text` names it, and says if it is running. */
  | { action: 'checkMessageChat'; chatId: string }
  /** Send `message` to a chat this one started (or that is nested under it), now or into its running turn. The user has said yes. `report`: its reply comes back here. */
  | { action: 'messageChat'; chatId: string; message: string; report?: boolean }
  /** Rename a chat: `chatId` is a session id or a chat id from `startChat`; left out, the chat asking. */
  | { action: 'renameChat'; title: string; chatId?: string }
  /** Nest a chat under another ("" = top level), or reorder it before a neighbour. */
  | { action: 'moveChat'; chatId?: string; under?: string; before?: string }
  /** Before the user is asked about deleting a chat: does it exist, may it go? Answered with its title in `text`. */
  | { action: 'checkDeleteChat'; chatId: string; nested?: boolean }
  /** Delete a chat for good, stopping it first if it is running. `nested`: the chats inside go too, else they move up. The user has said yes. */
  | { action: 'deleteChat'; chatId: string; nested?: boolean }
  /** The user's chat projects (the asking chat's own with its About). */
  | { action: 'listProjects' }
  /** Before the user is asked about a project change: does it make sense? Answered with what the question says in `text`. */
  | ({ action: 'checkProject' } & ProjectChange)
  /** Change a chat project. The user has said yes. */
  | ({ action: 'changeProject' } & ProjectChange)
  /** Show a file of the open folder in the editor. */
  | { action: 'openFile'; path: string; line?: number }
  /** The scheduled chats. */
  | { action: 'listSchedules' }
  /** Before the user is asked about a schedule change: does it make sense? Answered with what the question says in `text`. */
  | ({ action: 'checkSchedule' } & ScheduleChange)
  | ({ action: 'changeSchedule' } & ScheduleChange)
  /** Before and after the user is asked about a change to one chat (pin, unpin). */
  | ({ action: 'checkChatChange' } & ChatChange)
  | ({ action: 'changeChat' } & ChatChange)
  /** Before and after the user is asked about saving a chat or project as a zip. */
  | ({ action: 'checkExport' } & ExportChange)
  | ({ action: 'exportZip' } & ExportChange)
  | { action: 'checkCommand'; command: string }
  | { action: 'runCommand'; command: string }
  | { action: 'listPluginTools'; plugin?: string }
  | { action: 'checkPluginTool'; plugin: string; tool: string; input?: Record<string, unknown> }
  | { action: 'callPluginTool'; plugin: string; tool: string; input: Record<string, unknown>; revision: string; callId: string; agentId?: string }
  | { action: 'cancelPluginTool'; callId: string }
  /** With `ref`, `text` answers with what that element is, for the question asked. */
  | { action: 'browserPage'; ref?: number }
  | BrowserAsk

/**
 * One change to the dock. "show": open a panel or bring it to the front. "hide": hide
 * its card, keeping its place. "close": take the panel out of the layout. "resize": set
 * `width` and/or `height` in pixels. "move": put it on a `side` of the panel `to` ("tab"
 * = on the same card), or without `to` along that edge of the window. "use_layout":
 * switch to the layout preset `layout`. "group": put the card `panel` is on and the card `to`
 * is on in a group (`side` says which side of `to`'s card, "right" by default); "ungroup":
 * take apart the group `panel` is in. "float": float `panel` over the asking chat or
 * the window (`scope`), `width` by `height` if given; "dock": put it back. "chat_layout":
 * whether the asking chat keeps a layout of its own (`on`). Each needs only the fields it
 * names.
 */
export interface LayoutChange {
  op: 'show' | 'hide' | 'close' | 'resize' | 'move' | 'group' | 'ungroup' | 'use_layout' | 'float' | 'dock' | 'chat_layout'
  /** Arrange this other chat's panels instead of the asking chat's (a session id, or a chat id from `startChat`). The user is asked each time. */
  chatId?: string
  /** float: over the asking chat (the default) or over every chat. */
  scope?: 'chat' | 'window'
  /** chat_layout: give the asking chat its own layout, or (false) the shared one again. */
  on?: boolean
  panel?: string
  width?: number
  height?: number
  to?: string
  side?: 'left' | 'right' | 'top' | 'bottom' | 'tab'
  layout?: string
}

/** What a setting can be set to. A list is for settings such as the pinned panels. */
export type SettingValue = string | number | boolean | string[] | null

/**
 * Tinkr settings that widen what Claude or plugins may do. The user is asked before
 * Claude changes one, in every mode.
 */
export const GUARDED_SETTINGS: readonly string[] = ['editor.languageServers', 'editor.offerServers', 'plugins.safeMode', 'chat.autoPluginEdits', 'chat.defaultMode', 'chat.defaultAgent', 'memory.offFor', 'memory.autoSave', 'chatSearch.offFor', 'chat.maxDepth']

/** What `record` can make (also the file ending it's saved with), and each one's media type. */
export const RECORD_FORMATS = { webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', webm: 'video/webm' } as const
export type RecordFormat = keyof typeof RECORD_FORMATS

/** A frame of a recording, for Claude to look at. `at` is in seconds from its start. */
export interface ReportStill {
  mediaType: string
  data: string
  at: number
}

/** Set on a permission request to change a setting or turn a plugin on or off. */
export interface PluginToolCheck {
  plugin: string
  tool: string
  /** Which registration of the tool this is: the call is refused if it has changed. */
  revision: string
  /** The inputs as checked: exactly what the user is shown and what is run. */
  input: Record<string, unknown>
  /** What the plugin can do with its permissions, in words, for the card. */
  powers: string[]
  /** Which load of the plugin this is, for allowing all its tools until it reloads. */
  load: string
  /** What "always allow" is tied to: the tool's declaration and the plugin's permissions. */
  fingerprint: string
  /** The user always allows this tool as it is declared now: it isn't asked about. */
  always: boolean
  /** The plugin says the tool changes nothing, so it may be asked about in plan mode. */
  readOnly: boolean
  timeoutMs: number
}

export interface AppChange {
  /** A plugin's tool: the card also offers to allow all of this plugin's tools. */
  allowPlugin?: string
  /** A plugin's tool: the card also offers to always allow this one. The app remembers it. */
  allowAlways?: { label: string; plugin: string; tool: string; fingerprint: string }
  /** Finishes "Claude wants to ...", e.g. "turn on the plugin notes". */
  verb: string
  /** Only this one change can be allowed: there's no "for this chat". */
  once: boolean
  /** Why it deserves a look, shown under the change. */
  note?: string
  /**
   * Asked about in auto mode too, though "for this chat" is offered (what the screenshot
   * tool does: a picture can show anything on screen). `allowHint` says what that covers.
   */
  askInAuto?: boolean
  allowHint?: string
  /** Tinkr itself remembers "for this chat", so it's offered for every agent. */
  kept?: boolean
  /**
   * A layout change for every chat: the card has a box, ticked to begin with, that keeps it to
   * this chat. What was chosen stays in the app (`app/layoutPicks.ts`) and is read when the change is made.
   */
  layoutScope?: boolean
  /** Chats are to be started: what the agent asked for, which the user can change on the card. */
  startChat?: { chats: ChatToStart[]; agent?: AgentId; nest: boolean; report: boolean }
  /** With `startChat`: titles of the chats to start after it, which approving covers too. */
  followUps?: string[]
}

/** The answer to "checkTask": which task read_task names, and whether it is the asking chat's own. */
export interface TaskCheck {
  /** As list_tasks gives it: the chat (or "plugin") and the task. */
  id: string
  own: boolean
  kind: string
  title: string
  /** Where it is from, for the card: a chat or a plugin. */
  from: string
}

/** The answer to "checkStartChat" and "checkHandOff"; neither means an ordinary request. */
export type StartCheck = 'planned' | 'afterReply'

/** A model the user can pick: from Claude Code's list (so it follows the user's plan), or a version Tinkr adds. */
export interface ModelOption {
  /** Passed back as `send.model`. "default" means Claude Code's default model. */
  value: string
  /** The model id it resolves to, e.g. "claude-opus-5-5" (matches `turnStarted.model`). */
  resolvedModel?: string
  displayName: string
  description: string
  /** Empty if the model has no effort setting. */
  efforts: EffortLevel[]
  /** False if auto mode can't be used with this model. */
  supportsAutoMode?: boolean
  /** One specific version, added by Tinkr; absent for Claude Code's own entries. */
  pinned?: boolean
}

/** A past conversation, for the history list. */
export interface ChatSummary {
  sessionId: string
  title: string
  /** The folder the chat belongs to; null = no folder (the home folder). */
  folder: string | null
  /** Milliseconds since the epoch. */
  lastModified: number
  /** Omitted = Claude. */
  agent?: AgentId
}

/** A file shown on a message from history. `data` (base64) is included for images only. */
export interface AttachmentPreview {
  name: string
  mediaType: string
  data?: string
}

/** One row of a past conversation, in order. */
export type HistoryItem =
  | { kind: 'user'; text: string; attachments: AttachmentPreview[]; messageId?: string }
  | { kind: 'assistant'; text: string }
  | { kind: 'tool'; toolUseId: string; name: string; summary: string; isError: boolean }
  /** A card Claude showed (kept by Tinkr; Claude Code's transcript doesn't have it), after the tool call that made it. */
  | { kind: 'artifact'; artifact: Artifact }

export type SidecarEvent =
  /** First line the sidecar writes. */
  | { type: 'ready'; protocol: number; sdkVersion: string; minCliVersion: string }
  /** `models` is empty until signed in (Claude Code lists them per account). */
  | { type: 'status'; cli: CliStatus; auth: AuthStatus; models: ModelOption[] }
  /** `mode` is what Claude Code actually started in: "default" if it couldn't use "auto". */
  | { type: 'turnStarted'; turnId: string; sessionId: string; model: string; mode?: ChatMode }
  /**
   * The turn's permission mode changed: a plan was approved, Claude entered plan mode,
   * or the user switched. `error` is set if a `setMode` request failed (`mode` is then
   * the mode still in force).
   */
  | { type: 'modeChanged'; turnId: string; mode: ChatMode; error?: string }
  | { type: 'textDelta'; turnId: string; text: string }
  /**
   * What became of a `steer`. "taken": Claude is reading it now. "withdrawn": an `unsteer`
   * got there first. "returned": it never reached Claude, and the app still owns it.
   */
  | { type: 'steered'; turnId: string; messageId: string; state: SteerState }
  /** Claude is calling a tool. `summary` is a short human label, e.g. "src/main.ts" or "npm test". */
  | { type: 'toolUse'; turnId: string; toolUseId: string; name: string; summary: string }
  | { type: 'toolResult'; turnId: string; toolUseId: string; isError: boolean }
  /** Claude's to-do list, whole, each time it changes. */
  | { type: 'todos'; turnId: string; items: TodoItem[] }
  /**
   * How many background tasks (agents, commands run in the background) Claude has going.
   * Claude may have finished writing while they run; the turn stays open until they're
   * done and Claude has answered again. Sent when the number changes; 0 = none.
   */
  | { type: 'backgroundTasks'; turnId: string; count: number }
  /**
   * Claude finished answering, but background tasks keep the turn open, so no
   * `turnFinished` follows yet. Lets the app say "finished" (sound, notification) now.
   * Sent again for each later answer that leaves tasks running.
   */
  | { type: 'replyFinished'; turnId: string; contextTokens?: number }
  /**
   * The chat's context changed (Claude only). `figures` null: not known any more.
   * `breakdown` comes when a reply ends; null drops the last one (the chat was compacted).
   */
  | { type: 'context'; turnId: string; figures: ContextFigures | null; breakdown?: ContextBreakdown | null }
  /** A task or sub-agent started, made progress or ended: its whole state, to replace what the app has. */
  | { type: 'task'; turnId: string; task: TaskInfo }
  /** A step of a sub-agent's work (see `TaskInfo.toolUseId`). */
  // What became of a `messageTask`: the sub-agent read it, or ended without.
  | { type: 'taskMessage'; turnId: string; messageId: string; delivered: boolean }
  | { type: 'subagentStep'; turnId: string; toolUseId: string; step: StepUpdate }
  /** Claude shows the user something in the chat (see `Artifact`). */
  | { type: 'artifact'; turnId: string; artifact: Artifact }
  /** Claude's own thinking, as it streams (what Claude Code lets out of it; may be empty). */
  | { type: 'thinkingDelta'; turnId: string; text: string }
  /** About how many tokens Claude has thought so far in this step. */
  | { type: 'thinkingTokens'; turnId: string; tokens: number }
  /** Claude Code started (`active`) or stopped compacting the chat. It can happen in the middle of a turn. */
  | { type: 'compacting'; turnId: string; active: boolean }
  /** The chat was compacted: its size in tokens before and after (after is not always known), and how long it took. */
  | { type: 'compacted'; turnId: string; trigger: 'manual' | 'auto'; preTokens: number; postTokens?: number; durationMs?: number }
  /** How the turn's MCP servers are doing (Tinkr's own left out), for the chat folder `cwd` (null = none). */
  | { type: 'mcpServers'; turnId: string; cwd: string | null; servers: McpServerInfo[] }
  /**
   * A file-editing tool is about to change `path` (absolute). `before` is its current
   * text, or null if the file doesn't exist yet. Sent before the change is applied, so
   * the UI can keep it as the baseline for review. Files Tinkr can't diff (over 2 MB,
   * binary) are skipped.
   */
  | { type: 'fileWillChange'; turnId: string; toolUseId: string; path: string; before: string | null }
  /** A chat allowed to change card templates wrote one: the content it left may run. */
  | { type: 'cardAllowed'; turnId: string; name: string; fingerprint: string }
  /** The tool that announced `fileWillChange` has finished (the file may or may not have changed). */
  | { type: 'fileChanged'; turnId: string; toolUseId: string; path: string }
  /**
   * Claude is waiting for the user: it wants an OK for something, has a plan to approve
   * (`plan`) or has `questions` to ask. Answer with `permissionResponse`.
   */
  | { type: 'permissionRequest'; turnId: string; requestId: string; toolName: string; summary: string; detail?: string; pluginEdit?: PluginEdit; appChange?: AppChange; outsideEdit?: OutsideEdit; plan?: string; questions?: Question[]; grant?: { label: string; note: string }; anyFolder?: boolean; /** The sub-agent asking, which is its task's id. */ agentId?: string }
  /** A request answered without asking, because of an earlier "Allow for this chat". */
  | { type: 'allowedByGrant'; turnId: string; label: string }
  /** What is allowed for a chat now, sent whenever it changes. */
  | { type: 'grants'; sessionId: string; grants: ChatGrant[] }
  /** A pending request no longer needs an answer (the turn was stopped). */
  | { type: 'permissionCancelled'; requestId: string }
  /**
   * Claude used one of Tinkr's tools. Plugins and settings live in the app, not the
   * sidecar, so the app does the work and answers with `pluginResponse`.
   */
  | ({ type: 'pluginRequest'; turnId: string; requestId: string } & PluginAsk)
  | {
      type: 'turnFinished'
      turnId: string
      sessionId: string | null
      outcome: TurnOutcome
      durationMs: number
      /** Estimated API cost. Subscriptions report it too, but aren't charged it. */
      costUsd?: number
      message?: string
      /** It failed because the login no longer works: offer to sign in again. */
      signInNeeded?: boolean
      /**
       * How full the chat's context window is now, 0 to 100. Null: not known any more (the
       * chat was compacted). Left out: this turn said nothing about it.
       */
      contextPercent?: number | null
      /** Tokens in the chat's context now (Claude only). */
      contextTokens?: number
      /**
       * Estimated cost of this turn alone. `costUsd` is the chat's running total when Claude
       * Code saved one to resume from, so it can't be added up across turns.
       */
      turnCostUsd?: number
      /** Tokens this turn used (Claude only; its own replies, not its sub-agents'). */
      tokens?: TokenCount
    }
  /** Answers to the history requests (see `listChats` and friends). */
  | { type: 'subagentList'; requestId: string; tasks: SavedTask[] }
  | { type: 'agents'; requestId: string; agents: AgentInfo[] }
  | { type: 'agentModels'; requestId: string; models: ModelOption[] }
  | { type: 'chatList'; requestId: string; chats: ChatSummary[] }
  /** `agent` omitted = Claude. */
  | { type: 'chatHistory'; requestId: string; items: HistoryItem[]; agent?: AgentId }
  | { type: 'chatBranch'; requestId: string; branch: ChatBranch }
  | { type: 'sqliteResult'; requestId: string; columns: string[]; rows: (string | number | null)[][] }
  /** `data` is null if the card isn't there any more. */
  | { type: 'card'; requestId: string; data: string | null }
  | { type: 'commandList'; requestId: string; commands: SlashCommandInfo[] }
  | { type: 'usageReport'; requestId: string; report: UsageReport }
  | { type: 'filesRewound'; requestId: string; result: FileRewind }
  | { type: 'mcpStatusList'; requestId: string; servers: McpServerInfo[] }
  | { type: 'sideAnswer'; requestId: string; text: string }
  | { type: 'backgroundResult'; requestId: string; outcome: BackgroundOutcome }
  /** `content` is null for a missing file, and after a write. Failures are a `requestDone`. */
  | { type: 'backgroundFileResult'; requestId: string; content: string | null }
  | { type: 'account'; requestId: string; details: AccountDetails }
  | { type: 'agentAccount'; requestId: string; account: AgentAccount }
  | { type: 'agentUsage'; requestId: string; usage: AgentUsage }
  | { type: 'agentReset'; requestId: string; outcome: ResetOutcome }
  /** Where to sign in, if no browser opened. Not the end of the `login`. */
  | { type: 'loginUrl'; requestId: string; url: string }
  /** A history request finished; `error` is set if it failed. */
  | { type: 'requestDone'; requestId: string; error?: string }
  /** A problem not tied to a turn, e.g. a malformed request. */
  | { type: 'error'; message: string }

/** Parse one protocol line, or return null if it isn't a JSON object with a `type`. */
export function parseLine<T extends { type: string }>(line: string): T | null {
  try {
    const value = JSON.parse(line)
    return value && typeof value === 'object' && typeof value.type === 'string' ? (value as T) : null
  } catch {
    return null
  }
}
