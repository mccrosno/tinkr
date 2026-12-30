import { recordFor } from '../app/worktreeRecords'
// Chat state: one conversation with the agent, plus connection/install/login status,
// the history of past chats in the current folder, and the model/effort choice.
//
// A turn shows up as a sequence of messages: text, a tool call, more text, a permission
// card, and so on, in the order they happened. File-change events are passed on to
// listeners (the review store) instead of being shown.

import { outsidePictures } from '../app/outsidePictures'
import { titleFromPrompt } from '../../shared/chatTitle'
import { host as tinkrHost } from '../host'
import { approveTemplate } from '../chat/templates/templates'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { AGENT_LABELS, agentFeatures, isAgentId } from '@shared/agents'
import type {
  AgentEvent,
  AgentId,
  AgentInfo,
  AgentProvider,
  AgentUsage,
  Artifact,
  ReportAttachment,
  ReportImage,
  Answers,
  AppChange,
  AttachmentPreview,
  AuthStatus,
  BranchKind,
  ChatGrant,
  ChatMode,
  ChatSummary,
  CliStatus,
  EffortLevel,
  HistoryItem,
  ModelOption,
  OutsideEdit,
  PermissionDecision,
  PluginAsk,
  PluginToolCheck,
  PluginEdit,
  Question,
  SlashCommandInfo,
  SteerState,
  TaskCheck,
  TaskInfo,
  TodoItem,
  TokenCount,
  ContextBreakdown,
  ContextFigures,
  TurnOutcome,
  UsageReport,
} from '../agent/types'
import { refusedCommand } from '../app/agentCommand'
import { chatLinks, childOrder, closedChats } from '../app/chatTree'
import { pushLayoutPick } from '../app/layoutPicks'
import { setChatNames } from '../app/panels'
import { chatProjects, projectFilesDir } from '../app/chatProjects'
import { scopedThemes } from '../app/scopedThemes'
import { pluginPlaces } from '../app/pluginPlaces'
import { useLayout } from './layout'
import { grantFolder, listFolder } from '../app/projectFolder'
import { CHAT_PROJECT_LIMITS } from '@shared/chatProject'
import { exportTo } from '../app/exportRun'
import { checkExport, runExport, type ExportToolDeps } from '../app/exportTool'
import { exportChat, exportProject, safeName, type ExportSource } from '../app/exportZip'
import { useMemory } from './memory'
import { changeProject, checkProject, listProjects, type ProjectToolDeps } from '../app/projectTool'
import { changeChat, checkChatChange, type ChatToolDeps } from '../app/chatTool'
import { changeSchedule, checkSchedule, listSchedules, type ScheduleToolDeps } from '../app/scheduleTool'
import { useSchedules } from './schedules'
import { setMembers, withNested } from '../chat/projects'
import { chatOrder, pinnedChats } from '../app/pinnedChats'
import { prefs } from '../app/preferences'
import { pickedModel } from '../chat/models'
import { blockFor, blockNotes } from '../chat/blocks/registry'
import { cardsIn } from '../app/exportCards'
import { replyMarkdown } from '../chat/markdown'
import { LIMITS, formatSize, isImage, isMedia, mediaBase64, readAttachment, type DraftAttachment } from '../chat/attachments'
import { progressLabel, summarizeTools, thinkingSnippet } from '../chat/progress'
import { formatPrompt, parsePrompt, sameRef, type CodeRef } from '../chat/refs'
import { parseSlash } from '../chat/slash'
import { chatChain } from '../app/chatChain'
import { handOffMessage, handOffRequest, stillWorking, reachedSize, parseBrief, visibleHistory, HANDOFF_DIVIDER, HANDOFF_LIMITS } from '../chat/handOff'
import { chatsToStart, followUpTitles, type ChatToStart, type Tier } from '../../shared/startChat'
import { newStartForm, tierModel, withNotes, type StartForm, type TierModels } from '../chat/startForm'
import { formatHelperReplies, formatParentMessage, type HelperReply } from '../chat/helperReply'
import { messageText } from '../../shared/messageChat'
import { MAX_ORDER, applyOrder, placePin } from '../chat/order'
import { ancestors, cantMove, depthOf, lift, setParent } from '../chat/tree'
import { applyStep, formatCompaction, upsertTask, type StepEntry } from '../chat/tasks'
import { checkTaskReport, listTasksReport, readTaskReport, type TaskSources, runningAgent, stoppableTask, toldStep } from '../app/tasksTool'
import { runHistory } from '../plugins/backgroundTasks'
import { joinPath, relativeTo, samePath } from '../workspace/fs'
import { isInside, recordsFrom } from '../app/worktreeRecords'
import { useNotifications } from './notifications'
import { usePlugins } from './plugins'
import type { Caller } from '../plugins/claudeTools'
import { useSettings } from './settings'
import { useSlash } from './slash'

export type ToolStatus = 'running' | 'done' | 'error'
export type PermissionState = 'pending' | 'allowed' | 'allowedForChat' | 'denied' | 'cancelled'

/** The chat modes, under the names Claude Code gives them. */
export const CHAT_MODES: { value: ChatMode; label: string; description: string }[] = [
  { value: 'default', label: 'Manual', description: 'Claude asks before editing files, running commands or using the network.' },
  { value: 'plan', label: 'Plan', description: 'Claude looks around and proposes a plan. Nothing changes until you approve it.' },
  { value: 'auto', label: 'Auto', description: "Claude Code approves or blocks actions itself. Changes made by commands aren't shown for review." },
  { value: 'bypass', label: 'Bypass permissions', description: "Warning: nothing is asked. The agent can edit any file, run any command and use Tinkr's tools on its own, so a mistake, or a malicious instruction in something it reads, can do anything you can. Only for work you'd trust it to do unwatched." },
]
/** Whether a chat is offered a mode: only Claude's chats have Plan. */
export const offersMode = (mode: ChatMode, allModes: boolean) => allModes || mode !== 'plan'
const modeLabel = (mode: ChatMode) => CHAT_MODES.find((m) => m.value === mode)!.label
const isMode = (value: unknown): value is ChatMode => CHAT_MODES.some((m) => m.value === value)
/** The settings.json key for the agent new chats start with. */
export const KEY_DEFAULT_AGENT = 'chat.defaultAgent'
/** A model server on this computer or network, offered to OpenCode (UI only: see AgentSettings). */
export const KEY_LOCAL_SERVER = 'agents.localServer'
/** settings.json keys: the mode new chats start in, and each chat's own mode by session id. */
export const KEY_DEFAULT_MODE = 'chat.defaultMode'
const KEY_MODES = 'chat.modes'
// The model and effort new chats start with (the key names are from when there was only one of each)...
export const KEY_DEFAULT_MODEL = 'chat.model'
export const KEY_DEFAULT_EFFORT = 'chat.effort'
// ...and each chat's own, by session id.
const KEY_MODELS = 'chat.models'
const KEY_EFFORTS = 'chat.efforts'
const KEY_ALL_FOLDERS = 'chat.allFolders'
const EFFORTS: EffortLevel[] = ['low', 'medium', 'high', 'xhigh', 'max']

export interface ChatMessage {
  id: number
  role: 'user' | 'assistant' | 'error' | 'notice' | 'tool' | 'permission' | 'local' | 'artifact' | 'spawn'
  /** A chat started from this one: its card. `reply` and `done` are kept for when it's gone from memory. */
  spawn?: { key: string; title: string; helper: boolean; sessionId?: string; done?: 'finished' | 'failed' | 'stopped'; reply?: string; then?: FollowUp[] }
  /** A notice marking where a handed-off chat's new session began. */
  handOff?: boolean
  /** The earlier session of this chat the row was read from. */
  session?: string
  text: string
  /** artifact: a picture or page Claude showed (a screenshot, an image file, an HTML preview). */
  artifact?: Artifact
  /** error: the login stopped working, so offer to sign in again. */
  signIn?: boolean
  /** local: the slash command this is the output of (shown above it). `pending`: still being worked out. */
  command?: string
  pending?: boolean
  turnId?: string
  /** assistant: set on the turn's last text segment when the turn ends. `model` is the model id it ran on. */
  done?: { outcome: TurnOutcome; durationMs: number; costUsd?: number; model?: string }
  /** user: code the message refers to (shown as chips). */
  refs?: CodeRef[]
  /** user: its id in the saved chat, to fork or rewind at it. Absent for one added mid-turn. */
  messageId?: string
  /** user: files sent with the message (images keep their data, for a thumbnail). */
  attachments?: AttachmentPreview[]
  /** tool: a tool call. */
  tool?: { id: string; name: string; summary: string; status: ToolStatus }
  /** permission: something waiting for the user: a request for their OK, a plan, or questions. */
  permission?: {
    /** The sub-agent asking, if one is. */
    agentId?: string
    requestId: string
    toolName: string
    summary: string
    detail?: string
    pluginEdit?: PluginEdit
    appChange?: AppChange
    outsideEdit?: OutsideEdit
    /** What "Allow for this chat" would cover, for another agent's request that can be granted. */
    grant?: { label: string; note: string }
    /** The card may offer "files in any folder" for the chat. */
    anyFolder?: boolean
    plan?: string
    questions?: Question[]
    /** What the user answered `questions` with. */
    answers?: Answers
    /** For chats about to be started: what the user chose on the card. */
    start?: StartForm
    /** The user answered "Do it here" to starting a chat. */
    doHere?: boolean
    /** For a layout change for every chat (`appChange.layoutScope`): the box that keeps it to this chat. Ticked unless unticked. */
    onlyHere?: boolean
    /** A plan being sent back: what is typed on its card (undefined = the box is closed). */
    revising?: string
    /** What the user asked to have changed in a plan. */
    revision?: string
    state: PermissionState
  }
}

export type FileEvent = Extract<AgentEvent, { type: 'fileWillChange' | 'fileChanged' }>

export type Connection = 'connecting' | 'connected' | 'disconnected'

/** What the running turn is doing. `waiting` = it can't go on until the user answers. */
export type ActivityKind = 'idle' | 'thinking' | 'replying' | 'tool' | 'waiting'

export interface Activity {
  label: string
  waiting: boolean
}

/** Extra lines under the working indicator (Settings > "Show what Claude is doing, step by step"). */
export interface ActivityDetail {
  /** The end of Claude's thinking so far; empty if none came through. */
  thinking: string
  /** About how many tokens it has thought in this step. */
  thinkingTokens: number
  /** What the tool calls of this turn so far have done ("Read 3 files, ran 1 command"). */
  summary: string
}

/** A message written while Claude was working, until Claude has it. */
export interface FollowUp {
  title: string
  state: 'waiting' | 'started' | 'dropped'
}

/** Chats started together, until all have replied. */
export interface ReplyGroup {
  waiting: number
  replies: HelperReply[]
  /** At least one finished properly. */
  ok: boolean
  /** The user stopped every one so far. */
  stopped: boolean
  then: FollowUp[]
}

export interface QueuedMessage {
  /** Tinkr's own: not shown anywhere. */
  hidden?: boolean
  /** Asks for the brief: a turn of its own, whose reply is collected. */
  solo?: boolean
  id: number
  /** A helper's reply on its way to the chat that started it, or the message of that chat to a helper: not the user's own words. */
  fromHelper?: boolean
  /** A message from a parent chat that wants this chat's next reply back (message_chat). */
  replyTo?: Conversation
  /** Sent through the message box (or in its place), not by another chat or a schedule. */
  byUser?: boolean
  text: string
  refs: CodeRef[]
  files: DraftAttachment[]
  /** Set once it has been handed to the running turn: Claude reads it at its next step. */
  sent?: { turnId: string; messageId: string }
  /** What to do with it once it has been taken back from the turn. */
  then?: 'edit' | 'remove' | 'now'
}

/** What to call a tool while it runs. */
const TOOL_ACTIVITY: Record<string, string> = {
  Read: 'Reading',
  Write: 'Writing a file',
  Edit: 'Editing a file',
  MultiEdit: 'Editing a file',
  NotebookEdit: 'Editing a notebook',
  AskUserQuestion: 'Asking you a question',
  EnterPlanMode: 'Planning',
  ExitPlanMode: 'Presenting the plan',
  Bash: 'Running a command',
  PowerShell: 'Running a command',
  Glob: 'Searching files',
  Grep: 'Searching files',
  WebFetch: 'Reading a web page',
  WebSearch: 'Searching the web',
  Task: 'Waiting on a sub-agent',
  Agent: 'Waiting on a sub-agent',
  mcp__tinkr__reload_plugin: 'Loading the plugin',
  mcp__tinkr__reload_card: 'Loading the card template',
  mcp__tinkr__plugin_status: 'Checking the plugin',
  mcp__tinkr__inspect_ui: 'Looking at the window',
  mcp__tinkr__list_plugins: 'Looking at the plugins',
  mcp__tinkr__list_settings: 'Looking at the settings',
  mcp__tinkr__tinkr_help: 'Looking up Tinkr help',
  mcp__tinkr__query_data: 'Reading data',
  mcp__tinkr__memory_search: 'Searching memory',
  mcp__tinkr__memory_read: 'Reading a memory',
  mcp__tinkr__memory_save: 'Saving a memory',
  mcp__tinkr__memory_delete: 'Deleting a memory',
  mcp__tinkr__chats_search: 'Searching past chats',
  mcp__tinkr__chats_read: 'Reading a past chat',
  mcp__tinkr__change_setting: 'Changing a setting',
  mcp__tinkr__set_plugin_enabled: 'Turning a plugin on or off',
  mcp__tinkr__list_panels: 'Looking at the panels',
  mcp__tinkr__list_components: 'Looking at the components',
  mcp__tinkr__list_tasks: 'Looking at the tasks',
  mcp__tinkr__read_task: 'Reading a task',
  mcp__tinkr__change_layout: 'Arranging the panels',
  mcp__tinkr__move_pointer: 'Moving your pointer',
  mcp__tinkr__start_chat: 'Starting another chat',
  mcp__tinkr__hand_off: 'Handing off to a new chat',
  mcp__tinkr__rename_chat: 'Renaming a chat',
  mcp__tinkr__delete_chat: 'Deleting a chat',
  mcp__tinkr__list_plugin_tools: "Looking at the plugins' tools",
  mcp__tinkr__call_plugin_tool: "Using a plugin's tool",
  // What the other agents call their tools (ACP's kinds).
  execute: 'Running a command',
  edit: 'Editing a file',
  read: 'Reading',
  search: 'Searching files',
  fetch: 'Reading a web page',
}

/** Does what the agent's plugin tools ask for, and reports back. */
export type PluginRequestHandler = (ask: PluginAsk, caller: Caller | null) => Promise<{ text: string; isError: boolean; attachments?: ReportAttachment[]; image?: ReportImage; check?: PluginToolCheck; page?: string; task?: TaskCheck }>

/**
 * One conversation: what the chat shows, and the turn it may have running. Several can
 * run at once; the chat store shows one (`current`) and keeps the others that are still
 * running, or that finished while out of sight, in `parked`.
 */
export interface Conversation {
  /** Tinkr's own id for the chat, for plugins: stable while the app runs. */
  key: string
  messages: ChatMessage[]
  /** The agent picked for it; null = the default, until the first message fixes it. */
  agent: AgentId | null
  /** Agent-side conversation id; null until the first turn of a chat starts. */
  sessionId: string | null
  /** Set by a rewind: where the next message resumes the chat, until its turn starts. */
  resumeAt: string | null
  /** The running turn; 'pending' between sending and the sidecar naming it. */
  activeTurnId: string | null
  /** When the running turn's message was sent (ms), for the working line's timer. */
  turnStartedAt: number
  /** Background tasks Claude has running in this turn (agents, commands run in the background). */
  backgroundTasks: number
  /** Tasks and sub-agents Claude has started in this chat (for the Tasks panel). */
  tasks: TaskInfo[]
  /** What each sub-agent did, by the id of the tool call that started it. */
  steps: Record<string, StepEntry[]>
  /** Claude's own to-do list for the running turn, shown as a live checklist; cleared when a turn starts. */
  todos: TodoItem[]
  /** Claude's thinking in the step it's on, and an estimate of how long it has been. */
  thinking: string
  thinkingTokens: number
  /** A command the agent was allowed to run, waiting for its reply to end. */
  pendingCommand: string | null
  /** A folder the chat moves to once its reply ends (the agent's change_chat). */
  pendingMove?: string | null
  /** Claude Code is compacting the chat right now. */
  compacting: boolean
  /** How full the context window was after the last turn (0 to 100); null if not known. */
  contextPercent: number | null
  /** The context's exact figures and `/context`'s breakdown, for `api.usage.chat`; null if not known. */
  context: ContextFigures | null
  breakdown: ContextBreakdown | null
  /** What it has used while Tinkr has had it open, for `api.usage.chat`. */
  used: { turns: number; costUsd: number | null; chatTotalUsd: number | null; tokens: TokenCount | null; compactions: number }
  /**
   * Messages typed while a turn ran. Each is handed to the turn, which reads it at its
   * next step; one that can't be is sent after the turn.
   */
  queue: QueuedMessage[]
  /** The running turn once the agent has started it, so that it can be handed messages. */
  startedTurnId: string | null
  /** The queued message the turn is being interrupted for. */
  sendNext: number | null
  /** The mode picked for a chat that has no session id yet. */
  draftMode: ChatMode | null
  /** The model and effort picked before the chat has a session id ('default' effort: the model's). */
  draftModel: string | null
  draftEffort: EffortLevel | 'default' | null
  /** The mode its latest message was sent with, to tell when Claude Code used another. */
  sentMode: ChatMode | null
  /** The user picked "Bypass permissions" for this chat. Never saved: it ends with Tinkr. */
  bypass: boolean
  /** The folder it works in (null = none). */
  folder: string | null
  /** It finished, or needs an answer, while it wasn't on screen. */
  unseen: boolean
  /** It answered, but background work keeps the turn open: the reply is done, so the list says so. */
  replied: boolean
  /** A message sent into the running turn was taken and Claude has written no reply text since. */
  awaitingSteerReply: boolean
  /** A title asked for before the chat had a saved session to carry it. */
  pendingTitle: string | null
  /** Another chat's Claude started it with `start_chat`. */
  spunOff: boolean
  /** The scheduled entry whose run it is. */
  scheduled: string | null
  /** The session id this chat is to be listed under, until it has one of its own. */
  nestUnder: string | null
  /**
   * The chat project a chat not saved yet will join (null: none; undefined: decided by its
   * folder when the first message goes). A saved chat's is in app/chatProjects.ts.
   */
  joining?: string | null
  /** The chat waiting for this helper's reply. */
  reportTo: Conversation | null
  /** The chats started with this one whose replies go back together. */
  group: ReplyGroup | null
  /** The card for this chat, in the chat that started it. */
  card: ChatMessage['spawn'] | null
  /** What the user chose on the cards for chats about to be started. */
  startPicks: (StartForm & { onlyFirst: boolean })[]
  /** The user asked for a handoff (`/handoff`, the chat's menu), so `hand_off` needs no card. */
  handOffAsked?: boolean
  /** Tinkr has already asked this chat to hand off by itself. */
  handOffTried?: boolean
  /** The turn running now was asked for the brief: what it writes is collected, not shown. */
  quietTurn?: string
  briefText?: string
  /** Where the messages of a hand off with helpers begin; they are taken off the screen after it. */
  quietFrom?: number
  /** The brief hand_off was given, used when its turn has ended. */
  pendingBrief?: { brief: string; carryOn: boolean }
  /** The next message starts a new session from this brief. */
  carry?: { brief: string; title: string }
  /** The session the one being started carries on from. */
  continues?: string
  /** The turn was started by a helper's reply, not by the user. */
  afterReply: boolean
  /** File events from edits made while its folder isn't the open one, passed on when it is again. */
  heldFileEvents: FileEvent[]
}

/** What `onSent` reports: nothing of what was said. */
export interface SentMessage {
  chatId: string
  agent: AgentId
  sessionId: string | null
  onScreen: boolean
}

const addTokens = (a: TokenCount | null, b: TokenCount): TokenCount => ({
  input: (a?.input ?? 0) + b.input,
  output: (a?.output ?? 0) + b.output,
  cacheRead: (a?.cacheRead ?? 0) + b.cacheRead,
  cacheWrite: (a?.cacheWrite ?? 0) + b.cacheWrite,
})

let nextChat = 1

/** A worktree made for a chat started from the card: where it is and its branch. */
export interface MadeWorktree {
  folder: string
  branch: string
}
/** Makes a worktree of `source` named after `name` (and runs its Setup). Replaced in tests. */
export type WorktreeMaker = (source: string, name: string) => Promise<MadeWorktree>

/** What a scheduled entry's run starts with. */
export interface ScheduledStart {
  entryId: string
  title: string
  prompt: string
  folder: string | null
  agent: AgentId
  model: string
  mode: 'default' | 'plan' | 'auto'
}

/** The picks of a chat not started yet, carried over when it moves to a new worktree. */
export type DraftChoices = Pick<Conversation, 'agent' | 'draftMode' | 'draftModel' | 'draftEffort' | 'bypass' | 'joining'>

const blankConversation = (folder: string | null): Conversation => ({
  key: `chat-${nextChat++}`,
  messages: [],
  agent: null,
  sessionId: null,
  resumeAt: null,
  activeTurnId: null,
  turnStartedAt: 0,
  backgroundTasks: 0,
  tasks: [],
  steps: {},
  todos: [],
  thinking: '',
  thinkingTokens: 0,
  compacting: false,
  pendingCommand: null,
  contextPercent: null,
  context: null,
  breakdown: null,
  used: { turns: 0, costUsd: null, chatTotalUsd: null, tokens: null, compactions: 0 },
  queue: [],
  startedTurnId: null,
  sendNext: null,
  draftMode: null,
  draftModel: null,
  draftEffort: null,
  sentMode: null,
  bypass: false,
  folder,
  unseen: false,
  replied: false,
  awaitingSteerReply: false,
  pendingTitle: null,
  spunOff: false,
  scheduled: null,
  nestUnder: null,
  reportTo: null,
  group: null,
  card: null,
  startPicks: [],
  afterReply: false,
  heldFileEvents: [],
})

/** What a chat is doing, for the Chats list: running, waiting for the user, or finished while out of sight. */
export type LiveStatus = 'running' | 'waiting' | 'unseen'

let nextId = 1

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** How long after a new Claude chat starts to re-read the list for its title. */
const TITLE_LOOKS_MS = [3_000, 15_000, 60_000]

/** The longest message `api.tasks.send` takes (the sidecar holds to the same). */
const MAIL_TEXT_MAX = 4000

export const useChat = defineStore('chat', () => {
  const provider = shallowRef<AgentProvider | null>(null)
  const connection = ref<Connection>('connecting')
  const disconnectReason = ref('')
  const cli = ref<CliStatus | null>(null)
  const auth = ref<AuthStatus | null>(null)
  /** The chat on screen, and the others still running (or finished unseen) behind it. */
  const current = ref<Conversation>(blankConversation(null))
  const parked = ref<Conversation[]>([])
  const everyConversation = () => [current.value, ...parked.value]
  const messages = computed(() => current.value.messages)
  /** Agent-side conversation id; null until the first turn of a chat starts. */
  const sessionId = computed(() => current.value.sessionId)
  /** Which chat is on screen, for what follows it around (floating panels, layouts). */
  const currentRef = computed(() => ({ key: current.value.key, sessionId: current.value.sessionId }))
  const contextPercent = computed(() => current.value.contextPercent)
  const activeTurnId = computed(() => current.value.activeTurnId)
  const log = ref<string[]>([])
  /** Folder the agent works in (Claude Code keeps sessions per folder). Null = a chat without a folder. */
  const projectRoot = ref<string | null>(null)
  /** The text in the message box (kept here so plugins and "Ask Claude to fix" can fill it). */
  const draft = ref('')
  /** Code references waiting in the composer, sent with the next message. */
  const draftRefs = ref<CodeRef[]>([])
  /** Listeners for everything the agent reports (the plugin API's `agent.onDidReceive`). */
  const eventListeners = new Set<(e: AgentEvent) => void>()
  /** Bumped to ask the chat view to focus its input (e.g. after "Ask Claude"). */
  const focusRequests = ref(0)
  /** Turns that already finished; a turn can finish before `send()` returns its id. */
  const finishedTurns = new Set<string>()
  const fileListeners = new Set<(e: FileEvent) => void>()
  /** For plugins: a message of the user's was sent, and a chat's usage figures changed. */
  const sentListeners = new Set<(sent: SentMessage) => void>()
  const usageListeners = new Set<(chatId: string) => void>()
  function tellAll<T>(listeners: Set<(value: T) => void>, value: T) {
    for (const l of listeners) {
      try {
        l(value)
      } catch {
        /* a listener's bug must not break the chat */
      }
    }
  }
  const subscribeTo = <T>(listeners: Set<T>, listener: T) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }
  let pluginRequestHandler: PluginRequestHandler | null = null
  /** The model each running turn uses (from `turnStarted`), for its summary line. */
  const turnModels = new Map<string, string>()

  const settings = useSettings()

  // Model and effort. The list comes from Claude Code (it depends on the account).
  // "default" is Claude Code's own default, which follows the user's settings.
  const models = ref<ModelOption[]>([])
  // As with modes (below): each chat has its own model and effort, and one without yet
  // uses the default picked in Settings.
  const savedChoices = (key: string) => settings.appValue<Record<string, unknown>>(key, {})
  function saveChoice(key: string, id: string, value: string | undefined) {
    const { [id]: _previous, ...others } = savedChoices(key)
    settings.setAppValue(key, value ? { ...others, [id]: value } : others)
  }
  const defaultModel = computed(() => {
    const saved = settings.appValue<unknown>(KEY_DEFAULT_MODEL, 'default')
    return typeof saved === 'string' ? saved : 'default'
  })
  const defaultEffort = computed<EffortLevel | null>(() => {
    const saved = settings.appValue<unknown>(KEY_DEFAULT_EFFORT, null)
    return EFFORTS.find((e) => e === saved) ?? null
  })
  const modelOf = (conv: Conversation): string => {
    const saved = conv.sessionId ? savedChoices(KEY_MODELS)[conv.sessionId] : conv.draftModel
    if (typeof saved === 'string') return saved
    // The default picked in Settings is a Claude model.
    return agentOf(conv) === 'claude' ? defaultModel.value : 'default'
  }
  const effortOf = (conv: Conversation): EffortLevel | null => {
    const saved = conv.sessionId ? savedChoices(KEY_EFFORTS)[conv.sessionId] : conv.draftEffort
    if (saved === 'default') return null
    return EFFORTS.find((e) => e === saved) ?? (agentOf(conv) === 'claude' ? defaultEffort.value : null)
  }
  /** This chat's model and effort. */
  const model = computed(() => modelOf(current.value))
  const effort = computed(() => effortOf(current.value))
  // The other agents' models, asked for when a chat first needs them. `models` stays Claude's.
  const agentModels = ref<Partial<Record<AgentId, ModelOption[]>>>({})
  const modelsOf = (id: AgentId) => (id === 'claude' ? models.value : (agentModels.value[id] ?? []))
  /** The models offered for the chat on screen. */
  const chatModels = computed(() => modelsOf(agentOf(current.value)))
  const localServer = computed(() => {
    const saved = settings.appValue<unknown>(KEY_LOCAL_SERVER, '')
    return typeof saved === 'string' ? saved.trim() : ''
  })
  function setLocalServer(value: string) {
    settings.setAppValue(KEY_LOCAL_SERVER, value.trim() || undefined)
  }
  const askedModels = new Set<AgentId>()
  async function loadModels(id: AgentId) {
    if (id === 'claude' || askedModels.has(id) || !provider.value || connection.value !== 'connected') return
    if (agents.value?.find((a) => a.id === id)?.installed === false) return
    askedModels.add(id)
    try {
      const list = await provider.value.listAgentModels(id, id === 'opencode' ? localServer.value || undefined : undefined)
      if (list.length) agentModels.value = { ...agentModels.value, [id]: list }
      else askedModels.delete(id)
    } catch (e) {
      askedModels.delete(id) // asked again next time
      addLog(`couldn't list ${AGENT_LABELS[id]}'s models: ${errorText(e)}`)
    }
  }
  /** After a change of account, which may be offered other models. */
  function forgetModels(id: AgentId) {
    askedModels.delete(id)
    const { [id]: _old, ...rest } = agentModels.value
    agentModels.value = rest
  }
  /** The picked model (see `pickedModel` for a pick that isn't in the list). */
  const modelOption = computed(() => pickedModel(chatModels.value, model.value))
  const effortLevels = computed(() => modelOption.value?.efforts ?? [])
  const defaultModelOption = computed(() => pickedModel(models.value, defaultModel.value))
  const defaultEffortLevels = computed(() => defaultModelOption.value?.efforts ?? [])
  /** The effort sent with a message: null (the model's default) if the picked level isn't offered. */
  const effortFor = (conv: Conversation) => {
    const picked = effortOf(conv)
    return picked && pickedModel(modelsOf(agentOf(conv)), modelOf(conv))?.efforts.includes(picked) ? picked : null
  }
  const effectiveEffort = computed(() => effortFor(current.value))

  /** Files waiting in the composer, sent with the next message. */
  const draftAttachments = ref<DraftAttachment[]>([])
  /** Why the last files couldn't be attached (shown in the composer until the next try). */
  const attachError = ref('')

  // Mode: how much Claude may do without asking. Each chat has its own, kept in
  // settings.json by session id; a chat without one yet uses the default (Auto unless
  // the user picks another in Settings).
  const defaultMode = computed<ChatMode>(() => {
    const saved = settings.appValue<unknown>(KEY_DEFAULT_MODE, 'auto')
    // Bypass is only ever picked for one chat, never what new chats start in.
    return isMode(saved) && saved !== 'bypass' ? saved : 'auto'
  })
  const savedModes = () => settings.appValue<Record<string, unknown>>(KEY_MODES, {})
  /**
   * The chats left in bypass, for as long as the app is open. A chat that is opened again
   * from the list is built afresh from its history, which would otherwise quietly end bypass.
   * Never saved: starting the app again always starts in a mode that asks.
   */
  const bypassed = new Set<string>()
  /** A chat's mode as picked, whether or not the model can use it. */
  const modeOf = (conv: Conversation): ChatMode => {
    if (conv.bypass) return 'bypass'
    const saved = conv.sessionId ? savedModes()[conv.sessionId] : conv.draftMode
    // The other agents start in manual whatever the default is: their Auto is picked per chat.
    if (!featuresOf(conv).allModes) return saved === 'auto' ? 'auto' : 'default'
    return isMode(saved) && saved !== 'bypass' ? saved : defaultMode.value
  }
  const chosenMode = computed<ChatMode>(() => modeOf(current.value))
  const autoAvailable = computed(() => modelOption.value?.supportsAutoMode !== false)
  /** The mode a message is sent with: manual stands in for auto on a model without it, and for other agents. */
  const mode = computed<ChatMode>(() => {
    const chosen = chosenMode.value
    if (chosen === 'bypass' || !features.value.allModes) return chosen
    return chosen === 'auto' && !autoAvailable.value ? 'default' : chosen
  })

  const saveMode = (id: string, value: ChatMode | undefined) => saveChoice(KEY_MODES, id, value)

  /** Change this chat's mode, including that of a turn that's running. */
  async function setMode(value: ChatMode) {
    const conv = current.value
    if (value === 'bypass') {
      // Only the mode picker gets here: no command, plugin call or agent tool picks it.
      conv.bypass = true
      if (conv.sessionId) bypassed.add(conv.sessionId)
    } else {
      if (!offersMode(value, featuresOf(conv).allModes)) return
      conv.bypass = false
      if (conv.sessionId) bypassed.delete(conv.sessionId)
      if (conv.sessionId) saveMode(conv.sessionId, value)
      else conv.draftMode = value
    }
    const turn = conv.activeTurnId
    if (turn && turn !== 'pending') await provider.value?.setMode(turn, value)
  }

  // Agent: which one a chat talks to. It can change until the chat has a session.
  const defaultAgent = computed<AgentId>(() => {
    const saved = settings.appValue<unknown>(KEY_DEFAULT_AGENT, 'claude')
    return isAgentId(saved) ? saved : 'claude'
  })
  const agentOf = (conv: Conversation): AgentId => conv.agent ?? defaultAgent.value
  const featuresOf = (conv: Conversation) => agentFeatures(agentOf(conv))
  const agentId = computed(() => agentOf(current.value))
  const agentLabel = computed(() => AGENT_LABELS[agentId.value])
  const features = computed(() => featuresOf(current.value))
  /** The other agents as found on this machine; null until asked. */
  const agents = ref<AgentInfo[] | null>(null)
  // `agentOf` and `connection` decide when a list is wanted; a new server address
  // means OpenCode's has to be asked again.
  watch(
    () => [agentOf(current.value), connection.value, agents.value] as const,
    ([id]) => void loadModels(id),
  )
  watch(localServer, () => {
    askedModels.delete('opencode')
    const { opencode: _old, ...others } = agentModels.value
    agentModels.value = others
    void loadModels(agentOf(current.value))
  })
  async function loadAgents() {
    try {
      agents.value = (await provider.value?.listAgents()) ?? null
    } catch (e) {
      addLog(`couldn't look for the other agents: ${errorText(e)}`)
    }
  }
  const canChangeAgent = computed(() => current.value.sessionId === null && current.value.activeTurnId === null)
  function setAgent(value: AgentId) {
    if (canChangeAgent.value) current.value.agent = value
  }
  function setDefaultAgent(value: AgentId) {
    settings.setAppValue(KEY_DEFAULT_AGENT, value === 'claude' ? undefined : value)
  }

  // History: past chats in the current folder (or the chats without one), or with
  // `allFolders` every chat Claude Code has stored, from any tool and folder.
  const chats = ref<ChatSummary[]>([])
  /** Chats of the user's projects that the folder's own list doesn't have. */
  const projectChats = ref<ChatSummary[]>([])
  const allFolders = computed(() => settings.appValue<unknown>(KEY_ALL_FOLDERS, false) === true)
  const chatsError = ref('')
  /** A past chat is being loaded into the view. */
  const loadingChat = ref(false)
  /** The app is switching folders to open a chat there (see `openChatIn`). */
  const switchingToChat = ref(false)
  /** A chat is on its way: the chat says so, and nothing can be sent meanwhile. */
  const openingChat = computed(() => switchingToChat.value || loadingChat.value)
  /** Bumped when the folder changes, so a slow answer about the old folder is dropped. */
  let chatsGeneration = 0
  /** The most recently used listed chat that belongs to the folder open now (or has none, if none is open). */
  const lastChat = computed(() =>
    chats.value.filter((c) => isHere(c.folder)).reduce<ChatSummary | null>((a, b) => (a && a.lastModified >= b.lastModified ? a : b), null),
  )

  /** Why `conv` can't be sent to right now, or null if it can. */
  const blockerOf = (conv: Conversation): string | null => {
    if (connection.value === 'connecting') return 'Starting the agent…'
    if (connection.value === 'disconnected') return 'The agent process stopped.'
    const id = agentOf(conv)
    if (id !== 'claude') return agents.value?.find((a) => a.id === id)?.installed === false ? `${AGENT_LABELS[id]} isn't installed. See Settings, Agents.` : null
    if (!cli.value) return 'Checking for Claude Code…'
    if (cli.value.state !== 'ok') return 'Claude Code needs attention.'
    if (auth.value?.state === 'signedOut') return 'Not signed in to Claude Code.'
    return null
  }
  /** Why sending is blocked right now, or null if it isn't. */
  const blocker = computed(() => blockerOf(current.value))
  const busy = computed(() => activeTurnId.value !== null)
  /** Kept with the chat, so switching chats doesn't start its timer again. */
  const turnStartedAt = computed(() => current.value.turnStartedAt)
  /** Claude's to-do list for the running turn. */
  const todos = computed(() => current.value.todos)
  /** What the whole chat on screen has cost, earlier turns too; null until a turn of it ends. */
  const chatCostUsd = computed(() => current.value.used.chatTotalUsd)
  const canSend = computed(() => !blocker.value && !busy.value && !openingChat.value)
  /**
   * The reply text still arriving: the newest message, if it's Claude's text in the
   * running turn. Only that one shows the typing cursor. Earlier text of the same turn
   * (before a tool call), replies loaded from history and turns cut off by a crash have
   * no cursor, though none of them has a `done` marker.
   */
  const streamingId = computed(() => {
    const last = messages.value.at(-1)
    return last?.role === 'assistant' && !last.done && last.turnId !== undefined && last.turnId === activeTurnId.value ? last.id : null
  })
  const pendingPermissions = computed(() => messages.value.filter((m) => m.permission?.state === 'pending').length)

  /** What the turn is doing, in one word (also `<html data-tk-activity>`). */
  const activityKind = computed<ActivityKind>(() => {
    if (!busy.value) return 'idle'
    if (pendingPermissions.value) return 'waiting'
    if (messages.value.some((m) => m.turnId === activeTurnId.value && m.tool?.status === 'running')) return 'tool'
    return streamingId.value !== null ? 'replying' : 'thinking'
  })

  /** The tool running now (its name, e.g. "Bash"), while `activityKind` is "tool". */
  const activityTool = computed(() =>
    activityKind.value === 'tool' ? messages.value.findLast((m) => m.turnId === activeTurnId.value && m.tool?.status === 'running')?.tool?.name : undefined,
  )

  /** How many background tasks the running turn has alive. */
  const backgroundTasks = computed(() => current.value.backgroundTasks)
  /** Claude has answered and only background tasks keep the turn open. */
  const onlyBackground = computed(() => current.value.replied && current.value.backgroundTasks > 0)

  /** For the working indicator; null when no turn is running. */
  const activity = computed<Activity | null>(() => {
    if (!busy.value) return null
    if (pendingPermissions.value) return { label: 'Waiting for your answer', waiting: true }
    const turn = messages.value.filter((m) => m.turnId === activeTurnId.value)
    const tool = turn.findLast((m) => m.tool?.status === 'running')?.tool
    const detailed = prefs.progressDetail.get()
    // After text, Claude may still be writing, or preparing its next step (a long file, say).
    if (current.value.compacting) return { label: 'Compacting…', waiting: false }
    const idle = mode.value === 'plan' ? 'Planning' : turn.at(-1)?.role === 'assistant' ? (detailed && streamingId.value !== null ? 'Writing the reply' : 'Working') : 'Thinking'
    const waiting = current.value.backgroundTasks
    const background = waiting === 1 ? 'Waiting for a background task' : `Waiting for ${waiting} background tasks`
    const named = detailed && tool ? progressLabel(tool.name, tool.summary) : null
    const label = tool ? (named ?? TOOL_ACTIVITY[tool.name] ?? `Using ${tool.name}`) : waiting ? background : idle
    return { label: `${label}…`, waiting: false }
  })

  /** The lines under the working indicator; null when the setting is off or no turn is running. */
  const activityDetail = computed<ActivityDetail | null>(() => {
    if (!busy.value || !prefs.progressDetail.get()) return null
    const conv = current.value
    const tools = conv.messages.filter((m) => m.turnId === activeTurnId.value && m.tool).map((m) => m.tool!.name)
    return {
      thinking: thinkingSnippet(conv.thinking),
      thinkingTokens: conv.thinkingTokens,
      summary: tools.length ? summarizeTools(tools) : '',
    }
  })

  /** Tasks and sub-agents of the chat on screen, and what a sub-agent did. */
  const tasks = computed(() => current.value.tasks)
  const conversationBy = (key?: string) => (key ? everyConversation().find((c) => c.key === key) : current.value)
  const stepsOf = (toolUseId: string | undefined, key?: string) => (toolUseId ? (conversationBy(key)?.steps[toolUseId] ?? []) : [])
  /** Every open chat's tasks, for the Tasks panel: the chat on screen first. */
  /** The sub-agents of a chat that are waiting for the user's answer. */
  const askingIn = (c: Conversation) =>
    new Set(c.messages.flatMap((m) => (m.permission?.state === 'pending' && m.permission.agentId ? [m.permission.agentId] : [])))
  const askingTasks = computed(() => askingIn(current.value))
  const taskGroups = computed(() =>
    everyConversation()
      .filter((c) => c.tasks.length)
      .map((c) => ({ key: c.key, title: titleOf(c), tasks: c.tasks, busy: !!c.activeTurnId, asking: askingIn(c), claude: agentOf(c) === 'claude', agent: agentOf(c) })),
  )
  /** The same tasks and plugins' runs, for `api.tasks` and the agents' task tools. */
  const taskSources = (): TaskSources => ({ groups: taskGroups.value, runs: runHistory, stepsOf })

  /** Told of each sub-agent tool call, as it starts and as it ends, and what it writes (`api.tasks.onDidStep`). */
  const stepListeners = new Set<(taskId: string, step: StepEntry) => void>()
  function onTaskStep(listener: (taskId: string, step: StepEntry) => void) {
    stepListeners.add(listener)
    return () => void stepListeners.delete(listener)
  }

  /** Messages to sub-agents not yet read or given up on. */
  const taskMail = new Map<string, { turnId: string; done: (delivered: boolean) => void }>()
  function settleTaskMail(turnId?: string) {
    for (const [id, m] of taskMail) {
      if (turnId !== undefined && m.turnId !== turnId) continue
      taskMail.delete(id)
      m.done(false)
    }
  }

  /** A plugin's message to a running sub-agent. Resolves once that agent has it. */
  async function sendToTask(id: string, text: string, from: string): Promise<void> {
    if (typeof text !== 'string' || !text.trim()) throw new Error('send: the text is empty')
    if (text.length > MAIL_TEXT_MAX) throw new Error(`send: at most ${MAIL_TEXT_MAX} characters`)
    const to = runningAgent(taskSources(), id)
    const turnId = to && conversationBy(to.chatKey)?.activeTurnId
    const agent = provider.value
    if (!to || !turnId || turnId === 'pending' || !agent) throw new Error('send: there is no running Claude sub-agent with that id')
    const messageId = crypto.randomUUID()
    const delivered = new Promise<boolean>((done) => taskMail.set(messageId, { turnId, done }))
    try {
      await agent.messageTask(turnId, to.taskId, messageId, from, text)
    } catch (e) {
      taskMail.delete(messageId)
      throw e
    }
    if (!(await delivered)) throw new Error("send: the sub-agent ended, or couldn't take the message, before reading it")
  }

  /** A reopened chat's sub-agents are read from what Claude Code saved of them. */
  async function loadSavedTasks() {
    const conv = current.value
    if (!provider.value || !conv.sessionId || conv.tasks.length || conv.activeTurnId || agentOf(conv) !== 'claude') return
    try {
      const saved = await provider.value.listSubagents(conv.sessionId, conv.folder ?? undefined)
      if (conv.tasks.length) return
      for (const { task, steps } of saved) conv.steps[task.toolUseId ?? task.id] = steps.reduce((list, step) => applyStep(list, step), [] as StepEntry[])
      conv.tasks = saved.map((s) => s.task)
    } catch (e) {
      addLog(`couldn't read the chat's sub-agents: ${errorText(e)}`)
    }
  }

  /** The Tasks panel's "Run again" and "Convert to chat": a chat of its own for a task, which the user lands in. */
  async function openAsChat(key: string, { title, prompt, model }: { title: string; prompt: string; model?: string }) {
    const from = conversationBy(key)
    if (!from || !provider.value) return
    const conv = blankConversation(from.folder)
    conv.agent = agentOf(from)
    conv.draftModel = model ?? modelOf(from)
    conv.pendingTitle = title.slice(0, 100)
    conv.joining = projectOf(from)
    const links = chatLinks.get()
    if (from.sessionId && depthOf(links, from.sessionId) + 1 <= prefs.chatDepth.get()) conv.nestUnder = from.sessionId
    showConversation(conv)
    await dispatch(conv, { id: nextId++, text: prompt, refs: [], files: [] })
  }
  const queue = computed(() => current.value.queue.filter((q) => !q.hidden))

  function addLog(line: string) {
    log.value.push(`${new Date().toLocaleTimeString()}  ${line}`)
    if (log.value.length > 300) log.value.splice(0, log.value.length - 300)
  }

  const push = (conv: Conversation, m: Omit<ChatMessage, 'id'>) => {
    conv.messages.push({ id: nextId++, ...m })
    return conv.messages[conv.messages.length - 1] // the reactive copy
  }

  /**
   * The text segment to append to: the turn's latest message if it's text, else a new one.
   * A message the user added to the turn ends a segment too: the reply goes below it.
   */
  function assistantFor(conv: Conversation, turnId: string) {
    const last = conv.messages.findLast((x) => x.turnId === turnId || x.role === 'user')
    return last?.role === 'assistant' ? last : push(conv, { role: 'assistant', text: '', turnId })
  }

  const toolMessage = (conv: Conversation, id: string) => conv.messages.findLast((m) => m.tool?.id === id)
  const permissionMessage = (id: string) => {
    for (const c of everyConversation()) {
      const m = c.messages.findLast((x) => x.permission?.requestId === id)
      if (m) return m
    }
    return undefined
  }

  /** The chat a turn belongs to (null for a turn that is over or dropped). */
  /** Session ids to chat keys, so a chat reopened from the list keeps its key. */
  const chatKeys = new Map<string, string>()

  /** What the other agents were allowed to keep doing, by session. */
  const grantsBySession = ref<Record<string, ChatGrant[]>>({})
  const grants = computed(() => (current.value.sessionId ? (grantsBySession.value[current.value.sessionId] ?? []) : []))
  async function revokeGrant(grantId?: string) {
    const id = current.value.sessionId
    if (id) await provider.value?.revokeGrant(id, grantId)
  }

  /** Who a chat is and what it can do, for plugins. */
  function chatInfo(conv: Conversation) {
    const agent = agentOf(conv)
    const can = agentFeatures(agent)
    const picked = modelOf(conv)
    return {
      id: conv.key,
      agent,
      sessionId: conv.sessionId,
      folder: conv.folder,
      projectId: projectOf(conv),
      model: picked === 'default' ? null : picked,
      effort: effortFor(conv),
      mode: modeFor(conv),
      capabilities: {
        modes: CHAT_MODES.map((m) => m.value).filter((m) => offersMode(m, can.allModes)),
        attachments: can.attachments,
        steering: can.steering,
        branching: can.branching,
        sideQuestions: can.sideQuestions,
        // Every agent gets Tinkr's tools, plugins' own among them.
        pluginTools: true,
        // Gemini's requests haven't been seen, so only Tinkr's own tools are remembered there.
        reusableApprovals: agent !== 'gemini',
      },
    }
  }
  const currentChat = () => chatInfo(current.value)
  /** The chat a running turn belongs to, or null. */
  function turnChat(turnId: string) {
    const conv = conversationOf(turnId)
    return conv && { chatId: conv.key, agent: agentOf(conv), sessionId: conv.sessionId }
  }

  /** The chat behind a turn, as a plugin's tool is told it. */
  function callerOf(turnId: string): Caller | null {
    const conv = conversationOf(turnId)
    return conv && {
      chatId: conv.key,
      agent: agentOf(conv),
      sessionId: conv.sessionId,
      folder: conv.folder,
      hidden: pluginPlaces.hiddenAt({ chatKey: conv.key, sessionId: conv.sessionId, projectId: projectOf(conv), folder: conv.folder, sourceFolder: recordFor(conv.folder)?.source }),
      pictures: () =>
        conv.messages
          .filter((m) => m.role === 'user')
          .reverse()
          // Within one message the last attached is the newest.
          .flatMap((m) => [...(m.attachments ?? [])].reverse())
          .flatMap((a) => (a.mediaType.startsWith('image/') && a.data ? [{ name: a.name, data: a.data }] : [])),
    }
  }

  function conversationOf(turnId: string) {
    if (finishedTurns.has(turnId)) return null
    const all = everyConversation()
    // Events can arrive before `send` has been told its turn's id: they belong to the chat still "pending".
    const conv = all.find((c) => c.activeTurnId === turnId) ?? all.find((c) => c.activeTurnId === 'pending')
    if (conv && conv.activeTurnId === 'pending') conv.activeTurnId = turnId
    return conv ?? null
  }

  /** A name for a chat in a toast: its title in the list, else what it started with. */
  function titleOf(conv: Conversation) {
    const listed = conv.sessionId ? chats.value.find((c) => c.sessionId === conv.sessionId)?.title : undefined
    const first = conv.messages.find((m) => m.role === 'user')?.text
    const name = conv.pendingTitle ?? listed ?? (first && titleFromPrompt(first, 40))
    return name ? (name.length > 40 ? `${name.slice(0, 39)}…` : name) : 'A chat'
  }

  /** Tell the user about a chat that isn't on screen. */
  function tellAbout(conv: Conversation, what: string) {
    const id = conv.sessionId
    useNotifications().show({
      level: 'info',
      text: `“${titleOf(conv)}” ${what}`,
      ...(id ? { actions: [{ label: 'Open', run: () => void reveal(id) }] } : {}),
    })
  }

  /** Bring a chat to the front (and the Chat panel on screen). */
  async function reveal(id: string) {
    const folder = parked.value.find((c) => c.sessionId === id)?.folder
    if (folder !== undefined && !isHere(folder)) return (await import('../app/workspace')).openChatIn(folder, id)
    if (await openChat(id)) useLayout().show('chat')
  }

  /**
   * Put a chat on screen. The one that was there stays alive in the background if it's
   * running; one that is idle is dropped (it can be loaded again from history).
   */
  function showConversation(next: Conversation) {
    const prev = current.value
    if (prev !== next) {
      parked.value = parked.value.filter((c) => c !== next)
      // Kept too while a helper still has a reply to bring it.
      // And one with tasks, which the Tasks panel still lists.
      if (prev.activeTurnId || prev.queue.length || prev.resumeAt || prev.tasks.length || parked.value.some((c) => c.reportTo === prev) || next.reportTo === prev) parked.value.push(prev)
      current.value = next
    }
    current.value.unseen = false
  }

  /** Can an edit by this chat be shown now? Yes in the open folder, and in the plugins folder, which belongs to no project. */
  function editsShownNow(conv: Conversation, path: string) {
    const plugins = usePlugins().dir
    // So are a chat project's folder: it belongs to no open folder.
    if (chatProjects.all().some((p) => p.home && relativeTo(p.home, path) !== path)) return true
    return isHere(conv.folder) || (!!plugins && relativeTo(plugins, path) !== path)
  }

  /** Pass on the edits held for chats whose folder is open now. */
  function releaseHeldFileEvents() {
    for (const c of everyConversation()) {
      if (!c.heldFileEvents.length || !isHere(c.folder)) continue
      const held = c.heldFileEvents
      c.heldFileEvents = []
      for (const e of held) for (const l of fileListeners) l(e)
    }
  }

  /**
   * The chats open here, as list entries, for the ones the history list doesn't have:
   * those running in another folder, and a new chat Claude Code hasn't saved far enough
   * to list yet (its transcript has no message in it when the turn starts).
   */
  const liveChats = computed<ChatSummary[]>(() =>
    everyConversation()
      .filter((c) => c.sessionId)
      .map((c) => ({ sessionId: c.sessionId!, title: titleOf(c), folder: c.folder, lastModified: Date.now(), ...(agentOf(c) === 'claude' ? {} : { agent: agentOf(c) }) })),
  )

  /** What each chat that has a session id is doing, for the Chats list (the one on screen too). */
  const liveStatus = computed(() => {
    const out: Record<string, LiveStatus> = {}
    for (const c of everyConversation()) {
      if (!c.sessionId) continue
      const waiting = c.messages.some((m) => m.permission?.state === 'pending')
      const status = waiting ? 'waiting' : c.activeTurnId && !c.replied ? 'running' : c.unseen ? 'unseen' : null
      if (status) out[c.sessionId] = status
    }
    return out
  })

  function handle(e: AgentEvent) {
    for (const l of eventListeners) {
      try {
        l(e)
      } catch {
        /* a listener's bug must not break the chat */
      }
    }
    // The chat this event is about (several can be running at once).
    const conv = 'turnId' in e ? conversationOf(e.turnId) : null
    switch (e.type) {
      case 'connected':
        connection.value = 'connected'
        disconnectReason.value = ''
        break
      case 'disconnected':
        connection.value = 'disconnected'
        grantsBySession.value = {} // they lived in the process that ended
        settleTaskMail()
        disconnectReason.value = e.reason
        for (const c of everyConversation()) {
          if (c.activeTurnId) settleTurn(c, c.activeTurnId)
          c.activeTurnId = null
          c.backgroundTasks = 0
          releaseQueue(c)
          c.sendNext = null
        }
        addLog(e.reason)
        break
      case 'status':
        cli.value = e.cli
        auth.value = e.auth
        models.value = e.models
        void refreshChats() // the other agents' chats don't need Claude Code
        void loadAgents()
        break
      case 'grants':
        grantsBySession.value = { ...grantsBySession.value, [e.sessionId]: e.grants }
        break
      case 'turnStarted': {
        if (!conv) break
        conv.replied = false
        chatKeys.set(e.sessionId, conv.key)
        // Read before the chat gets its session id.
        const chosen = modeOf(conv)
        const chosenModel = modelOf(conv)
        const chosenEffort = effortOf(conv) ?? 'default'
        const isNew = conv.sessionId === null
        conv.sessionId = e.sessionId
        if (conv.bypass) bypassed.add(e.sessionId) // a new chat that was started in bypass
        if (conv.continues) {
          carriedOn(conv.continues, e.sessionId)
          conv.continues = undefined
        }
        conv.resumeAt = null // the rewind has happened
        // A new chat keeps the mode, model and effort it started with, even if the defaults change later.
        // (Another agent's chat only needs one kept if it's Auto: it starts in manual.)
        const claude = agentOf(conv) === 'claude'
        if (chosen !== 'bypass' && (claude || chosen === 'auto') && !isMode(savedModes()[e.sessionId])) saveMode(e.sessionId, chosen)
        if (isNew) {
          saveChoice(KEY_MODELS, e.sessionId, chosenModel)
          saveChoice(KEY_EFFORTS, e.sessionId, chosenEffort)
          scopedThemes.started(conv.key, e.sessionId)
          pluginPlaces.started(conv.key, e.sessionId)
          useLayout().chatStarted(conv.key, e.sessionId)
        }
        conv.draftMode = null
        conv.draftModel = null
        conv.draftEffort = null
        turnModels.set(e.turnId, !claude && e.model === 'default' ? AGENT_LABELS[agentOf(conv)] : e.model)
        addLog(`turn ${e.turnId} started on ${e.model}`)
        if (e.mode && conv.sentMode && e.mode !== conv.sentMode) {
          const text = `${modeLabel(conv.sentMode)} mode isn't available here, so Claude Code is running this turn in ${modeLabel(e.mode)} mode.`
          push(conv, { role: 'notice', turnId: e.turnId, text })
        }
        listUnder(conv)
        if (isNew) {
          void refreshChats() // a new chat shows up in the list while it runs
          // Claude Code writes its own short title moments later: look again, so a long first reply doesn't leave the prompt as the name.
          if (claude) for (const ms of TITLE_LOOKS_MS) setTimeout(() => { if (conv.activeTurnId === e.turnId) void refreshChats() }, ms)
        }
        conv.startedTurnId = e.turnId
        // "Send now" was pressed before the turn could be stopped.
        if (conv.sendNext !== null) void provider.value?.abort(e.turnId)
        else handOver(conv)
        break
      }
      case 'steered':
        if (conv) steered(conv, e.messageId, e.state)
        break
      case 'modeChanged':
        if (!conv || e.turnId !== conv.activeTurnId) break
        // Claude can move out of bypass itself (into plan mode); bypass is never saved.
        if (e.mode !== 'bypass') {
          conv.bypass = false
          if (conv.sessionId) bypassed.delete(conv.sessionId)
          if (conv.sessionId) saveMode(conv.sessionId, e.mode)
        }
        if (e.error) push(conv, { role: 'notice', turnId: e.turnId, text: `Couldn't change the mode: ${e.error}` })
        break
      case 'text':
        if (conv) {
          conv.replied = false
          conv.awaitingSteerReply = false
          if (e.turnId === conv.quietTurn) conv.briefText += e.text
          else assistantFor(conv, e.turnId).text += e.text
          conv.thinking = ''
          conv.thinkingTokens = 0
        }
        break
      case 'artifact':
        if (conv) push(conv, { role: 'artifact', text: '', turnId: e.turnId, artifact: e.artifact })
        break
      case 'thinkingDelta':
        if (conv) {
          conv.replied = false
          conv.thinking = (conv.thinking + e.text).slice(-2000)
        }
        break
      case 'thinkingTokens':
        if (conv) conv.thinkingTokens = e.tokens
        break
      case 'compacting':
        if (conv) conv.compacting = e.active
        break
      case 'compacted':
        if (conv) {
          conv.compacting = false
          conv.used.compactions++
          push(conv, { role: 'notice', turnId: e.turnId, text: formatCompaction(e) })
          tellAll(usageListeners, conv.key)
        }
        break
      case 'task':
        if (conv) conv.tasks = upsertTask(conv.tasks, e.task)
        break
      case 'subagentStep':
        if (conv) {
          conv.steps[e.toolUseId] = applyStep(conv.steps[e.toolUseId], e.step, Date.now())
          const task = stepListeners.size ? conv.tasks.find((t) => t.toolUseId === e.toolUseId) : undefined
          const step = task && conv.steps[e.toolUseId]!.find((s) => s.id === e.step.id)
          if (step && toldStep(step)) for (const tell of stepListeners) tell(`${conv.key}/${task!.id}`, step)
        }
        break
      case 'taskMessage': {
        const sent = taskMail.get(e.messageId)
        taskMail.delete(e.messageId)
        sent?.done(e.delivered)
        break
      }
      case 'toolUse':
        if (conv) answerFromThinking(conv, e.turnId)
        if (conv) conv.thinking = ''
        if (conv) conv.replied = false
        if (conv) push(conv, { role: 'tool', text: '', turnId: e.turnId, tool: { id: e.toolUseId, name: e.name, summary: e.summary, status: 'running' } })
        break
      case 'todos':
        if (conv) conv.todos = e.items
        break
      case 'toolResult': {
        const m = conv && toolMessage(conv, e.toolUseId)
        if (m?.tool) m.tool.status = e.isError ? 'error' : 'done'
        break
      }
      case 'replyFinished':
        // Claude answered and only background work keeps the turn open: say it's done, not "Running…".
        if (!conv || e.turnId !== conv.activeTurnId) break
        conv.replied = true
        if (conv !== current.value) {
          conv.unseen = true
          tellAbout(conv, 'has finished (background work is still running)')
        }
        // With helpers running the turn stays open, so this is the only time the size is seen.
        void handOffIfLong(conv, e.contextTokens)
        break
      case 'context':
        if (conv) {
          conv.context = e.figures
          if (e.breakdown !== undefined) conv.breakdown = e.breakdown
          tellAll(usageListeners, conv.key)
        }
        break
      case 'backgroundTasks':
        if (conv) conv.backgroundTasks = e.count
        break
      case 'permissionRequest':
        if (!conv) break
        push(conv, {
          role: 'permission',
          text: '',
          turnId: e.turnId,
          permission: {
            requestId: e.requestId,
            toolName: e.toolName,
            summary: e.summary,
            detail: e.detail,
            pluginEdit: e.pluginEdit,
            appChange: e.appChange,
            outsideEdit: e.outsideEdit,
            grant: e.grant,
            anyFolder: e.anyFolder,
            agentId: e.agentId,
            plan: e.plan,
            questions: e.questions,
            state: 'pending',
          },
        })
        if (conv !== current.value) {
          conv.unseen = true
          tellAbout(conv, e.questions ? 'has a question for you' : e.plan ? 'has a plan for you to look at' : 'is waiting for your answer')
        }
        break
      case 'pluginRequest':
        void answerPluginRequest(e)
        break
      case 'permissionCancelled': {
        const m = permissionMessage(e.requestId)
        if (m?.permission?.state === 'pending') m.permission.state = 'cancelled'
        break
      }
      case 'cardAllowed':
        approveTemplate(e.name, e.fingerprint)
        break
      case 'fileWillChange':
      case 'fileChanged':
        // Review and the editor show the open folder. An edit in another folder (a chat
        // running there while you work elsewhere) waits until that folder is open again.
        if (conv && !editsShownNow(conv, e.path)) conv.heldFileEvents.push(e)
        else for (const l of fileListeners) l(e)
        break
      case 'turnFinished': {
        finishedTurns.add(e.turnId)
        settleTaskMail(e.turnId)
        if (!conv) break
        answerFromThinking(conv, e.turnId)
        if (e.sessionId) conv.sessionId = e.sessionId
        listUnder(conv)
        if (conv.pendingTitle && conv.sessionId) {
          const title = conv.pendingTitle
          conv.pendingTitle = null
          void renameChat(conv.sessionId, title)
        }
        if (conv.activeTurnId === e.turnId) conv.activeTurnId = null
        if (e.contextPercent !== undefined) conv.contextPercent = e.contextPercent
        conv.used.turns++
        if (e.turnCostUsd !== undefined) conv.used.costUsd = (conv.used.costUsd ?? 0) + e.turnCostUsd
        // `costUsd` is Claude Code's running total for the whole chat. A crashed turn reports 0.
        if (e.costUsd) conv.used.chatTotalUsd = e.costUsd
        if (e.tokens) conv.used.tokens = addTokens(conv.used.tokens, e.tokens)
        conv.backgroundTasks = 0
        conv.compacting = false
        conv.thinking = ''
        conv.thinkingTokens = 0
        settleTurn(conv, e.turnId)
        // The turn's summary line goes under its last text (a new empty one if it had none).
        const quiet = e.turnId === conv.quietTurn
        if (!quiet) {
          const lastText = conv.messages.findLast((x) => x.role === 'assistant' && x.turnId === e.turnId)
          const target = lastText && conv.messages[conv.messages.length - 1] === lastText ? lastText : push(conv, { role: 'assistant', text: '', turnId: e.turnId })
          target.done = { outcome: e.outcome, durationMs: e.durationMs, costUsd: e.turnCostUsd, model: turnModels.get(e.turnId) }
        }
        turnModels.delete(e.turnId)
        if (e.outcome === 'error') push(conv, { role: 'error', text: e.message ?? 'The turn failed.', turnId: e.turnId, ...(e.signInNeeded ? { signIn: true } : {}) })
        addLog(`turn ${e.turnId} ${e.outcome} in ${e.durationMs} ms`)
        const alreadyTold = conv.replied
        conv.replied = false
        if (conv !== current.value && e.outcome !== 'aborted' && !quiet) {
          conv.unseen = true
          if (!alreadyTold || e.outcome === 'error') tellAbout(conv, e.outcome === 'error' ? 'stopped with an error' : 'has finished')
        }
        void refreshChats() // a new chat appears in the list; a continued one moves to the top
        // Stopping a chat also stops it waiting for its helpers: nothing restarts it.
        if (e.outcome === 'aborted') for (const c of everyConversation()) if (c.reportTo === conv) c.reportTo = null
        // Nothing left that could start them: stopped, failed, or a reply came and went.
        if (e.outcome !== 'success' || (conv.afterReply && !conv.queue.some((q) => q.fromHelper) && !everyConversation().some((c) => c.reportTo === conv))) {
          dropFollowUps(conv.messages.flatMap((m) => m.spawn?.then ?? []))
        }
        finishSpawned(conv, e.turnId, e.outcome)
        tellAll(usageListeners, conv.key)
        if (quiet) takeBrief(conv, e.outcome === 'success')
        else if (e.outcome === 'success' && conv.pendingBrief) {
          if (conv.quietFrom !== undefined) conv.messages.splice(conv.quietFrom)
          handOverTo(conv, conv.pendingBrief)
        }
        if (e.outcome !== 'success') conv.pendingBrief = conv.quietFrom = undefined
        releaseQueue(conv)
        // "Send now" interrupted it for one message. Otherwise, a command the agent was
        // allowed to run goes first, then messages the turn never read; after a stop or an
        // error the command is dropped and the messages wait: the user decides.
        if (e.outcome !== 'success') conv.pendingCommand = conv.pendingMove = null
        if (conv.sendNext !== null) {
          moveToFront(conv, conv.sendNext)
          conv.sendNext = null
          void sendNextQueued(conv)
        } else if (e.outcome === 'success') {
          const done = conv
          const carryOn = () => {
            if (!done.pendingCommand) void sendNextQueued(done)
            // A command that starts a turn leaves the queue for the end of that one.
            else void runPendingCommand(done).then((started) => (started ? undefined : sendNextQueued(done)))
          }
          // First, so what follows runs in the new folder.
          if (done.pendingMove) void runPendingMove(done).then(carryOn)
          else carryOn()
          if (!quiet) void handOffIfLong(done, e.contextTokens)
        }
        break
      }
      case 'log':
        addLog(e.message)
        break
    }
  }

  /** The connected agent, for plugins' background tasks. */
  function agent() {
    if (!provider.value) throw new Error('the agent is not connected')
    return provider.value
  }

  /** The agent used a plugin tool: do it, and always answer, since the turn waits for it. */
  /** How many chats started by other chats may run at once, so a runaway chain can't fill the machine. */
  const MAX_SPUN_OFF_RUNNING = 5

  /** Save where a started chat belongs, once it has a session id to say it by. */
  function listUnder(conv: Conversation) {
    if (!conv.sessionId) return
    if (conv.card) conv.card.sessionId = conv.sessionId
    if (conv.joining) chatProjects.put([conv.sessionId], conv.joining)
    conv.joining = null
    if (!conv.nestUnder) return
    chatLinks.set(setParent(chatLinks.get(), conv.sessionId, conv.nestUnder))
    conv.nestUnder = null
  }

  /** A started chat finished a turn: note it on its card, and send replies back once all are in. */
  function finishSpawned(conv: Conversation, turnId: string, outcome: TurnOutcome) {
    // A chat a parent messaged has no card when it was opened from disk, but still reports back.
    if (!conv.card && !conv.reportTo) return
    const text = conv.messages.filter((m) => m.role === 'assistant' && m.turnId === turnId && m.text).map((m) => m.text).join('\n\n')
    if (conv.card) {
      conv.card.done = outcome === 'success' ? 'finished' : outcome === 'error' ? 'failed' : 'stopped'
      conv.card.reply = text
    }
    const parent = conv.reportTo
    const group = conv.group
    conv.reportTo = null
    conv.group = null
    if (!parent || !group || !everyConversation().includes(parent)) return dropFollowUps(conv.card?.then)
    const said =
      outcome === 'success'
        ? text || '(It finished without saying anything.)'
        : `${outcome === 'error' ? 'It stopped with an error.' : 'The user stopped it before it finished.'}${text ? `\n\n${text}` : ''}`
    group.replies.push({ title: conv.card?.title ?? titleOf(conv), text: said })
    if (outcome === 'success') group.ok = true
    if (outcome !== 'aborted') group.stopped = false
    sendReplies(parent, group)
  }

  /** One chat of a group is done with; the last one sends what they all said. */
  function sendReplies(parent: Conversation, group: ReplyGroup) {
    if (--group.waiting > 0) return
    if (!group.ok) dropFollowUps(group.then)
    // Stopping them all is not a reason to start this chat up again.
    if (group.stopped || !group.replies.length) return
    const item: QueuedMessage = { id: nextId++, fromHelper: true, text: formatHelperReplies(group.replies), refs: [], files: [] }
    if (parent.activeTurnId || parent.queue.length) {
      parent.queue.push(item)
      handOver(parent)
    } else void dispatch(parent, item)
  }

  function dropFollowUps(steps: FollowUp[] | undefined) {
    for (const s of steps ?? []) if (s.state === 'waiting') s.state = 'dropped'
  }

  /** Before start_chat asks the user: follow-ups they approved are used up and need no card. */
  function checkStart(conv: Conversation | null, titles: string[]) {
    const waiting = conv?.messages.flatMap((m) => m.spawn?.then ?? []).filter((s) => s.state === 'waiting') ?? []
    const steps = titles.map((title) => {
      const at = waiting.findIndex((s) => s.title.toLowerCase() === title.trim().toLowerCase())
      return at < 0 ? null : waiting.splice(at, 1)[0]
    })
    const planned = steps.length > 0 && steps.every((s) => s !== null)
    if (planned) for (const s of steps) s!.state = 'started'
    const start = planned ? ('planned' as const) : conv?.afterReply ? ('afterReply' as const) : undefined
    return { text: '', isError: false, ...(start ? { start } : {}) }
  }

  /** `/handoff` and the chat's menu: hand the chat on screen off. Why not, or null. */
  async function handOff(note = ''): Promise<string | null> {
    const conv = current.value
    if (!conv.sessionId) return 'There is nothing to hand off yet.'
    const blocked = blockerOf(conv)
    if (blocked || openingChat.value || !provider.value) return blocked ?? 'The chat is still opening.'
    const helpers = stillWorking(conv.tasks).length > 0
    conv.handOffAsked = helpers
    // With helpers the chat has to talk to them first; without, its reply is the brief.
    if (helpers) conv.quietFrom = conv.messages.length
    const item: QueuedMessage = { id: nextId++, text: handOffRequest(note, false, helpers), refs: [], files: [], hidden: true, solo: !helpers }
    if (conv.activeTurnId) {
      // Background commands keep a finished reply's turn open: stop them, so it can end.
      if (conv.replied) await stopCommands(conv)
      conv.queue.push(item)
      handOver(conv)
    } else await dispatch(conv, item)
    return null
  }

  async function stopCommands(conv: Conversation) {
    const turn = conv.activeTurnId
    if (!turn || turn === 'pending') return
    for (const t of conv.tasks.filter((t) => t.kind === 'local_bash' && t.status === 'running')) await provider.value?.stopTask(turn, t.id).catch(() => {})
  }

  /** Chats the user told to stay: they don't hand off by themselves. */
  const KEY_KEPT = 'chat.handOffKeep'
  const kept = () => settings.appValue<string[]>(KEY_KEPT, []) ?? []
  const isKept = (sessionId: string) => kept().includes(sessionId)
  const toggleKept = (sessionId: string) => settings.setAppValue(KEY_KEPT, isKept(sessionId) ? kept().filter((id) => id !== sessionId) : [...kept(), sessionId])

  /** After a reply: a chat past the size set in Settings hands itself off, once. */
  async function handOffIfLong(conv: Conversation, tokens: number | undefined) {
    if (!reachedSize(tokens, prefs.handOffAt.get()) || conv.handOffTried || agentOf(conv) !== 'claude') return
    // With helpers the turn is still open after the reply, and the request goes into it. Without,
    // wait for the turn to end: a background command would be cut short.
    const helpers = stillWorking(conv.tasks).length > 0
    if ((conv.activeTurnId && !(helpers && conv.replied)) || !conv.sessionId) return
    // Not while something else is to happen here, or where nobody could follow it.
    if (conv.queue.length || conv.pendingCommand || conv.pendingMove || conv.resumeAt || conv.carry || modeOf(conv) === 'plan') return
    if (conv.spunOff || conv.reportTo || conv.scheduled || everyConversation().some((c) => c.reportTo === conv)) return
    if (conv.messages.some((m) => m.permission?.state === 'pending') || isKept(conv.sessionId) || blockerOf(conv)) return
    conv.handOffTried = true
    conv.handOffAsked = helpers
    if (helpers) conv.quietFrom = conv.messages.length
    const item: QueuedMessage = { id: nextId++, text: handOffRequest('', true, helpers), refs: [], files: [], hidden: true, solo: !helpers }
    if (conv.activeTurnId) {
      conv.queue.push(item)
      handOver(conv)
    } else await dispatch(conv, item)
  }

  /** The turn asked for the brief has ended. */
  function takeBrief(conv: Conversation, ok: boolean) {
    const found = ok ? parseBrief(conv.briefText ?? '') : null
    conv.quietTurn = conv.briefText = undefined
    if (found) handOverTo(conv, found)
    else if (ok) push(conv, { role: 'error', text: 'Not handed off: no brief came back. /handoff tries again.' })
  }

  /** Mark the chat: the next message starts its new session. With work waiting, that is now. */
  function handOverTo(conv: Conversation, { brief, carryOn }: { brief: string; carryOn: boolean }) {
    conv.carry = { brief, title: titleOf(conv).slice(0, HANDOFF_LIMITS.title) }
    conv.pendingBrief = conv.quietFrom = undefined
    conv.handOffAsked = false
    conv.handOffTried = false
    conv.contextPercent = null
    conv.context = conv.breakdown = null
    // The old session's finished work would otherwise be listed under the divider.
    conv.tasks = conv.tasks.filter((t) => t.status === 'running')
    push(conv, { role: 'notice', text: HANDOFF_DIVIDER, handOff: true })
    // After the turn's end has been dealt with, so it doesn't run into it.
    if (carryOn) queueMicrotask(() => void dispatch(conv, { id: nextId++, text: '', refs: [], files: [], hidden: true }))
  }

  /** The new session has its id: what the user set for the chat goes with it. */
  function carriedOn(from: string, to: string) {
    chatChain.add(to, from)
    scopedThemes.copyChat(from, to)
    pluginPlaces.copyChat(from, to)
    // The old session's row goes now; the next listing keeps it out.
    chats.value = chats.value.filter((c) => c.sessionId !== from)
    projectChats.value = projectChats.value.filter((c) => c.sessionId !== from)
    const swap = (ids: readonly string[]) => ids.map((id) => (id === from ? to : id))
    pinnedChats.set(swap(pinnedChats.get()))
    chatOrder.set(swap(chatOrder.get()))
    if (isKept(from)) settings.setAppValue(KEY_KEPT, swap(kept()))
    const links = chatLinks.get()
    chatLinks.set(Object.fromEntries(Object.entries(links).map(([child, parent]) => [child === from ? to : child, parent === from ? to : parent])))
  }

  function checkHandOff(conv: Conversation | null) {
    if (!conv) return { text: 'This chat is gone.', isError: true }
    const working = stillWorking(conv.tasks)
    if (working.length) {
      return { text: `Not handed off yet: ${working.length} still running (${working.map((t) => t.description).join('; ').slice(0, 300)}). Have them save and report, or stop them, first.`, isError: true }
    }
    return { text: '', isError: false, ...(conv.handOffAsked ? { start: 'planned' as const } : {}) }
  }

  /** The agent's hand_off: kept until its turn ends, when the chat moves to a new session. */
  async function handOffFrom(from: Conversation | null, ask: { brief: string; carryOn?: boolean }) {
    const check = checkHandOff(from)
    if (check.isError || !from) return check
    if (!ask.brief?.trim()) return { text: 'Not handed off: the brief is empty.', isError: true }
    from.pendingBrief = { brief: ask.brief, carryOn: ask.carryOn !== false }
    // Background commands would keep the turn open, and run on beside the new session's.
    await stopCommands(from)
    return { text: 'Handed off. End your reply now with one short line, and do no more work.', isError: false }
  }

  const tierModels = () => settings.appValue<TierModels>('chat.tierModels', {}) ?? {}
  /** Name the model another agent uses for a tier of task; "" forgets it. */
  function setTierModel(agent: AgentId, tier: Tier, model: string) {
    const all = tierModels()
    const { [tier]: _old, ...rest } = all[agent] ?? {}
    settings.setAppValue('chat.tierModels', { ...all, [agent]: model ? { ...rest, [tier]: model } : rest })
  }

  /** The model a new chat gets unless the user picks one: by its tier, else the asking chat's. */
  function startModel(from: Conversation | null, agent: AgentId, tier?: Tier) {
    return tierModel(agent, modelsOf(agent), tier, tierModels()) ?? (from && agentOf(from) === agent ? modelOf(from) : 'default')
  }

  /** For the card: which agent and model a chat asked for there would get. */
  function startModelFor(requestId: string, tier?: Tier, wanted?: AgentId) {
    const from = everyConversation().find((c) => c.messages.some((m) => m.permission?.requestId === requestId)) ?? current.value
    const agent = wanted ?? agentOf(from)
    return { agent, model: startModel(from, agent, tier) }
  }

  let worktreeMaker: WorktreeMaker = async (source, name) => (await import('./worktrees')).useWorktrees().makeForChat(source, name)
  /** Tests make worktrees their own way. */
  function setWorktreeMaker(maker: WorktreeMaker) {
    worktreeMaker = maker
  }

  /** What the chat on screen was set to before it has started (to carry to a new worktree's chat). */
  function draftChoices(): DraftChoices {
    const { agent, draftMode, draftModel, draftEffort, bypass, joining } = current.value
    return { agent, draftMode, draftModel, draftEffort, bypass, joining }
  }
  /** Give the chat on screen those picks, if it hasn't started. */
  function applyDraftChoices(choices: DraftChoices) {
    const conv = current.value
    if (conv.sessionId || conv.activeTurnId || conv.messages.length) return
    Object.assign(conv, choices)
  }

  /** Is a chat working in `folder` (or a folder inside it): a turn running, or messages waiting? */
  function busyIn(folder: string) {
    return everyConversation().some((c) => !!c.folder && isInside(c.folder, folder) && (c.activeTurnId || c.queue.length))
  }

  /** Claude's start_chat: new chats with their prompts as first messages. */
  async function startChatFrom(from: Conversation | null, ask: { chats: ChatToStart[]; agent?: AgentId; nest?: boolean; report?: boolean; then?: string[] }) {
    if (!provider.value) return { text: 'The agent is not connected.', isError: true }
    // The user's choices on the card win over the agent's.
    const pick = from?.startPicks.shift()
    const list = chatsToStart(ask.chats)
    if (!list.length) return { text: 'Not started: give at least one chat with a prompt.', isError: true }
    const running = everyConversation().filter((c) => c.spunOff && c.activeTurnId).length
    if (running + list.length > MAX_SPUN_OFF_RUNNING) {
      return { text: `Not started: at most ${MAX_SPUN_OFF_RUNNING} chats started this way run at once, and ${running} are running. Wait for one to finish, or ask for fewer.`, isError: true }
    }
    const report = !!from?.sessionId && (pick?.report ?? ask.report === true)
    let nest = !!from?.sessionId && (pick?.nest ?? ask.nest !== false)
    // Only a message from the user can line up more chats, so a chain can't extend itself.
    const then = report && !from!.afterReply && !pick?.onlyFirst ? followUpTitles(ask.then) : []
    const links = chatLinks.get()
    const max = prefs.chatDepth.get()
    // A chat still waiting to be listed counts from where it will be.
    const depth = from ? (from.nestUnder ? depthOf(links, from.nestUnder) + 1 : from.sessionId ? depthOf(links, from.sessionId) : 0) : 0
    const tooDeep = nest && depth + 1 > max
    if (tooDeep) nest = false
    const agent = ask.agent ?? (from ? agentOf(from) : null) ?? defaultAgent.value
    await loadModels(agent)
    const group: ReplyGroup | null = report ? { waiting: list.length, replies: [], ok: false, stopped: true, then: [] } : null
    const started: string[] = []
    const failed: string[] = []
    for (const [index, wanted] of list.entries()) {
      const choice = pick?.chats[index]
      // A worktree only when the user ticked it on the card: `pick` exists only after the
      // card's Start, never from the agent's request, Bypass or an approved follow-up.
      let made: MadeWorktree | null = null
      if (pick?.worktree && from?.folder) {
        try {
          made = await worktreeMaker(from.folder, wanted.title || wanted.prompt)
        } catch (e) {
          const why = `"${wanted.title}" couldn't be started: no worktree could be made (${errorText(e)}).`
          failed.push(why)
          push(from, { role: 'error', text: why, turnId: from.activeTurnId ?? undefined })
          if (group) {
            group.replies.push({ title: wanted.title, text: `It couldn't be started: ${why}` })
            sendReplies(from, group)
          }
          continue
        }
      }
      const conv = blankConversation(made?.folder ?? from?.folder ?? projectRoot.value)
      conv.agent = agent
      conv.draftModel = choice?.model ?? startModel(from, agent, wanted.tier)
      conv.draftEffort = choice?.effort ?? wanted.effort ?? 'default'
      conv.spunOff = true
      conv.pendingTitle = wanted.title
      // A helper stays in its parent's project, whatever folder it runs in.
      if (from && projectOf(from)) conv.joining = projectOf(from)
      // Under the chat that asked, or beside it.
      conv.nestUnder = nest ? from!.sessionId : ((from?.sessionId && links[from.sessionId]) || null)
      conv.reportTo = report ? from : null
      conv.group = group
      if (from) {
        const steps = index === 0 && then.length ? { then: then.map((title) => ({ title, state: 'waiting' as const })) } : {}
        const card = push(from, { role: 'spawn', text: '', turnId: from.activeTurnId ?? undefined, spawn: { key: conv.key, title: wanted.title, helper: report, ...steps } })
        conv.card = card.spawn!
        if (group && index === 0) group.then = card.spawn!.then ?? []
      }
      // It runs behind the chat on screen; the user opens it from the chat list or its card.
      parked.value.push(conv)
      conv.unseen = true
      await dispatch(conv, { id: nextId++, text: withNotes(wanted.prompt, pick?.note ?? '', choice?.note ?? ''), refs: [], files: [] })
      const error = conv.messages.find((m) => m.role === 'error')
      if (error) {
        parked.value = parked.value.filter((c) => c !== conv)
        if (conv.card) conv.card.done = 'failed'
        failed.push(`"${wanted.title}" couldn't be started: ${error.text}`)
        conv.reportTo = null
        conv.group = null
        // If none starts, nothing is sent: the error below says why.
        if (group) {
          group.replies.push({ title: wanted.title, text: `It couldn't be started: ${error.text}` })
          sendReplies(from!, group)
        }
      } else started.push(`${conv.key} "${wanted.title}"${made ? ` (in a new git worktree, ${made.folder}, on branch ${made.branch})` : ''}`)
    }
    if (!started.length) {
      dropFollowUps(group?.then)
      return { text: failed.join(' '), isError: true }
    }
    const several = list.length > 1
    const after = report
      ? `${several ? 'Their first replies will be sent to you together, once all have finished' : 'Its first reply will be sent to you here when it finishes'}, so end your reply if you have nothing else to do meanwhile.`
      : `${several ? 'They run on their own' : 'It runs on its own'} and you won't get the result here.`
    const moved = tooDeep ? ` Placed beside this chat, not under it: nesting stops at ${max} (Settings).` : ''
    const next = then.length ? ` Approved to follow: when the reply arrives, start each with exactly this title: ${then.map((t) => `"${t}"`).join(', ')}.` : ''
    const label = AGENT_LABELS[agent]
    return { text: `Started ${several ? `${started.length} chats` : 'chat'} (${label}): ${started.join(', ')}. ${after}${moved}${next}${failed.length ? ` ${failed.join(' ')}` : ''} The user can open ${several ? 'them' : 'it'} from the chat list.`, isError: false }
  }

  /** The chat on screen or behind it that a card is about; undefined once it's only on disk. */
  const startedChat = (key: string) => everyConversation().find((c) => c.key === key)

  /**
   * A scheduled entry's run: a new chat behind the one on
   * screen, listed in the Chats panel, that the user opens when they like. Only the
   * Scheduled panel's store calls this; no agent tool or plugin call reaches it.
   */
  async function startScheduled(run: ScheduledStart): Promise<{ chat: string } | { error: string }> {
    if (!provider.value || connection.value !== 'connected') return { error: 'The agent is not connected.' }
    await loadModels(run.agent)
    const conv = blankConversation(run.folder)
    conv.agent = run.agent
    conv.draftModel = run.model
    // Never bypass, whatever was saved: nobody is watching a scheduled chat.
    conv.draftMode = run.mode === 'auto' ? 'auto' : run.mode === 'plan' && agentFeatures(run.agent).allModes ? 'plan' : 'default'
    conv.bypass = false
    conv.pendingTitle = run.title.slice(0, 100)
    conv.scheduled = run.entryId
    parked.value.push(conv)
    conv.unseen = true
    await dispatch(conv, { id: nextId++, text: run.prompt, refs: [], files: [] })
    const error = conv.messages.find((m) => m.role === 'error')
    if (error) {
      parked.value = parked.value.filter((c) => c !== conv)
      return { error: error.text }
    }
    return { chat: conv.key }
  }

  /** A chat of this scheduled entry is still working, or waiting for the user's answer. */
  const scheduledRunning = (entryId: string) => everyConversation().some((c) => c.scheduled === entryId && (c.activeTurnId || c.queue.length))
  /** How many scheduled chats are working. */
  const scheduledCount = () => everyConversation().filter((c) => c.scheduled && (c.activeTurnId || c.queue.length)).length
  /** The session id of a scheduled run's chat, once it has one. */
  const scheduledSession = (key: string) => everyConversation().find((c) => c.key === key)?.sessionId ?? null

  /** Put a chat under another (null: the top level), before `before` among its new neighbours. */
  function moveChat(id: string, parent: string | null, before: string | null = null) {
    const links = chatLinks.get()
    const refused = cantMove(links, id, parent, prefs.chatDepth.get())
    if (refused) return refused
    // Nested under a chat, it and everything under it are in that chat's project.
    if (parent) chatProjects.saveMembers(setMembers(chatProjects.members(), withNested(links, id), chatProjects.of(parent)))
    chatLinks.set(setParent(links, id, parent))
    if (parent) {
      const next = setParent(links, id, parent)
      const neighbours = applyOrder(Object.keys(next).filter((c) => next[c] === parent).map((sessionId) => ({ sessionId })), childOrder.get()).map((c) => c.sessionId)
      childOrder.set([...childOrder.get().filter((c) => !neighbours.includes(c)), ...placePin(neighbours, id, before, MAX_ORDER)])
      closedChats.set(closedChats.get().filter((c) => c !== parent))
    }
    return null
  }

  /** The agent's move_chat. Chats are named by session id, or the id start_chat returned. */
  function moveChatFor(from: Conversation | null, ask: { chatId?: string; under?: string; before?: string }) {
    const find = (name: string) => everyConversation().find((c) => c.key === name || c.sessionId === name)?.sessionId ?? chats.value.find((c) => c.sessionId === name)?.sessionId
    const id = ask.chatId ? find(ask.chatId) : from?.sessionId
    if (!id) return { text: 'There is no saved chat with that id. Use chats_search to find one.', isError: true }
    const before = ask.before ? find(ask.before) : null
    // `under` left out keeps it where it is when only reordering; "" is the top level.
    const under = ask.under === undefined ? (before ? (chatLinks.get()[before] ?? '') : '') : ask.under
    const parent = under ? find(under) : null
    if (parent === undefined || before === undefined) return { text: 'There is no saved chat with that id. Use chats_search to find one.', isError: true }
    // Which project a chat is in decides what it may read, so only the user changes it.
    if (parent && chatProjects.of(parent) !== chatProjects.of(id)) return { text: 'Not moved: that chat is in a different project. To move a chat between projects, use change_project with op move_chat.', isError: true }
    const refused = moveChat(id, parent, before)
    if (refused) return { text: refused, isError: true }
    if (!parent && before) chatOrder.set(placePin(applyOrder(chats.value.filter((c) => !chatLinks.get()[c.sessionId]), chatOrder.get()).map((c) => c.sessionId), id, before, MAX_ORDER))
    return { text: parent ? 'Moved under that chat.' : 'Moved to the top level.', isError: false }
  }

  /** What the project tools need to know about the chat asking and the chats it names. */
  function projectToolDeps(from: Conversation | null): ProjectToolDeps {
    const findSession = (name: string) => everyConversation().find((c) => c.key === name || c.sessionId === name)?.sessionId ?? chats.value.find((c) => c.sessionId === name)?.sessionId
    return {
      projects: chatProjects,
      files: {
        // The agent may name a path outside the open folder, which the window can't read by itself.
        stat: (path) => tinkrHost.fs.pathInfo({ path }),
        // Only reached once the user has approved that one file.
        async readFile(path) {
          await tinkrHost.fs.allowFile({ path })
          return tinkrHost.fs.readFile({ path })
        },
      },
      asking: from?.sessionId ?? null,
      findChat: findSession,
      titleOf: (id) => [...liveChats.value, ...chats.value].find((c) => c.sessionId === id)?.title || 'untitled chat',
      moveToProject,
    }
  }

  /** What an export reads: the chats as the history list has them, and the projects. */
  function exportSource(): ExportSource {
    const agentProvider = () => {
      if (!provider.value) throw new Error('the agent isn’t running yet')
      return provider.value
    }
    return {
      listChats: () => agentProvider().listChats(cwdArg(), true),
      loadChat: (id, folder) => agentProvider().loadChat(id, folder ?? undefined),
      loadCard: (id, card) => agentProvider().loadCard(id, card),
      project: (id) => chatProjects.get(id),
      members: () => chatProjects.members(),
      async projectFile(id, name) {
        const dir = projectFilesDir(id)
        return dir ? tinkrHost.fs.readFile({ path: joinPath(dir, name) }).catch(() => null) : null
      },
      cards: (text, folder) => cardsIn(replyMarkdown, text, (name) => !!blockFor(name), folder),
      async folderFiles(id) {
        const home = chatProjects.get(id)?.home
        if (!home) return []
        await grantFolder(home)
        const { documents, media } = await listFolder(home)
        return Promise.all(
          [...documents, ...media].slice(0, CHAT_PROJECT_LIMITS.files).map(async (f) => ({
            name: f.name,
            bytes: f.size <= 20 * 1024 * 1024 ? await tinkrHost.fs.readFile({ path: f.path }).catch(() => null) : null,
          })),
        )
      },
      async projectMemories(id) {
        const entries = await useMemory().listChatProjectMemories(id)
        return Promise.all(entries.map(async (e) => ({ id: e.id, text: new TextDecoder().decode(await tinkrHost.fs.readFile({ path: e.path })) })))
      },
      now: () => new Date(),
    }
  }

  function exportToolDeps(from: Conversation | null): ExportToolDeps {
    return {
      source: exportSource(),
      projects: () => chatProjects.all(),
      asking: from?.sessionId ?? null,
      sessionOf: (name) => everyConversation().find((c) => c.key === name)?.sessionId ?? undefined,
      downloads: () => tinkrHost.path.downloads(),
      pathInfo: (path) => tinkrHost.fs.pathInfo({ path }),
      async writeNew(path, bytes) {
        await tinkrHost.export.newZip({ path })
        await tinkrHost.fs.writeFile({ path, data: bytes })
      },
    }
  }

  /** "Export…" on a chat in the list. */
  async function exportSavedChat(id: string) {
    const title = [...liveChats.value, ...chats.value, ...projectChats.value].find((c) => c.sessionId === id)?.title ?? 'chat'
    await exportTo(`${safeName(title)}.zip`, () => exportChat(id, exportSource()))
  }

  /** "Export…" on a project in the list. */
  async function exportSavedProject(id: string) {
    await exportTo(`${safeName(chatProjects.get(id)?.name ?? 'project', 'project')}.zip`, () => exportProject(id, exportSource()))
  }

  function scheduleToolDeps(from: Conversation | null): ScheduleToolDeps {
    const schedules = useSchedules()
    return {
      store: {
        get all() { return schedules.entries },
        add: schedules.add, update: schedules.update, setPaused: schedules.setPaused, remove: schedules.remove, runNow: schedules.runNow,
      },
      folder: from?.folder ?? null,
      agent: from ? agentOf(from) : 'claude',
    }
  }

  /** The folder a set_folder names, if it is one. */
  async function folderFor(ask: { op: string; value?: string }) {
    const path = ask.op === 'set_folder' ? ask.value?.trim() : undefined
    if (!path) return null
    const info = await tinkrHost.fs.pathInfo({ path }).catch(() => null)
    return info?.isDirectory ? path : null
  }

  /** `folderFound`: the folder a set_folder names, once it has been seen to exist. */
  function chatToolDeps(from: Conversation | null, folderFound: string | null = null): ChatToolDeps {
    const deps = projectToolDeps(from)
    const convOf = (id: string) => everyConversation().find((c) => c.sessionId === id)
    return {
      pins: pinnedChats,
      asking: deps.asking,
      findChat: deps.findChat,
      titleOf: deps.titleOf,
      isNested: (id) => !!chatLinks.get()[id],
      modelValues: (id) => { const c = convOf(id); return c ? modelsOf(agentOf(c)).map((m) => m.value) : null },
      setModel: (id, value) => saveChoice(KEY_MODELS, id, value),
      setEffort: (id, value) => saveChoice(KEY_EFFORTS, id, value),
      isFolder: (path) => path === folderFound,
      agentOf: (id) => convOf(id)?.agent ?? chats.value.find((c) => c.sessionId === id)?.agent ?? 'claude',
      setFolder: (id, folder) => {
        const c = convOf(id)
        // A running chat (the asking one, usually) moves when its reply ends.
        if (c?.activeTurnId) c.pendingMove = folder
        else void moveChatToFolder(id, folder)
      },
    }
  }

  /** Claude's rename_chat. `chatId` is a session id or a chat id from start_chat; without it, `from` is renamed. */
  async function renameChatFor(from: Conversation | null, { title, chatId }: { title: string; chatId?: string }) {
    const name = title.trim()
    if (!name) return { text: 'The title is empty.', isError: true }
    const conv = chatId ? everyConversation().find((c) => c.key === chatId || c.sessionId === chatId) : from
    if (chatId && !conv && !chats.value.some((c) => c.sessionId === chatId)) return { text: 'There is no chat with that id. Use chats_search to find one.', isError: true }
    const id = conv ? conv.sessionId : chatId
    if (!id) {
      // Not saved yet: the title is given once its first turn has finished.
      if (!conv) return { text: 'That chat has no saved session to rename.', isError: true }
      conv.pendingTitle = name
      return { text: `The chat will be titled "${name}" once its first turn finishes.`, isError: false }
    }
    chatsError.value = ''
    await renameChat(id, name)
    if (chatsError.value) return { text: chatsError.value, isError: true }
    return { text: `Renamed to "${name}".`, isError: false }
  }

  /**
   * The agent's delete_chat, before the user is asked: which chat, and may it go? `text` is
   * what the question names (the title, and that it is running), or why not.
   */
  function checkDeleteChatFor(from: Conversation | null, { chatId, nested }: { chatId: string; nested?: boolean }) {
    const conv = everyConversation().find((c) => c.key === chatId || c.sessionId === chatId)
    const id = conv ? conv.sessionId : chatId
    const saved = id ? chats.value.find((c) => c.sessionId === id) : undefined
    if (!id || (!conv && !saved)) return { text: 'There is no chat with that id. Use chats_search to find one.', isError: true }
    const links = chatLinks.get()
    const inside = Object.keys(links).filter((c) => ancestors(links, c).includes(id))
    // The chat asking is working in the chat it would delete.
    if ((from && (from === conv || from.sessionId === id)) || (nested && from?.sessionId && inside.includes(from.sessionId))) {
      return { text: "You can't delete the chat you are running in, or one it is nested in when deleting what is inside. Tell the user, who can delete it from the Chats panel.", isError: true }
    }
    const listed = [...liveChats.value, ...chats.value].find((c) => c.sessionId === id)?.title
    const title = (listed || (conv ? titleOf(conv) : '') || id).trim().slice(0, 80)
    const running = (chat: string) => everyConversation().some((c) => c.sessionId === chat && (c.activeTurnId || c.queue.length))
    const stops = running(id) || (nested === true && inside.some(running))
    const rest = !inside.length ? '' : nested ? ` with the ${inside.length === 1 ? 'chat' : `${inside.length} chats`} inside it` : ''
    return { text: `“${title}”${rest}${stops ? ' (running, will be stopped first)' : ''}`, isError: false }
  }

  /** The agent's delete_chat, once the user has said yes. */
  async function deleteChatFor(from: Conversation | null, ask: { chatId: string; nested?: boolean }) {
    const checked = checkDeleteChatFor(from, ask)
    if (checked.isError) return checked
    const conv = everyConversation().find((c) => c.key === ask.chatId || c.sessionId === ask.chatId)
    const id = conv ? conv.sessionId : ask.chatId
    if (!id) return { text: 'That chat has no saved session to delete.', isError: true }
    chatsError.value = ''
    const gone = await deleteChat(id, ask.nested ? 'delete' : 'keep')
    if (!gone) return { text: chatsError.value || "Couldn't delete that chat.", isError: true }
    return { text: `Deleted ${checked.text.replace(/ \(running.*$/, '')}.`, isError: false }
  }

  /** `conv` is to send its next reply to `parent`, as a helper that was started with `report` does. */
  function expectReply(conv: Conversation, parent: Conversation) {
    conv.reportTo = parent
    conv.group = { waiting: 1, replies: [], ok: false, stopped: true, then: [] }
  }

  /**
   * The chat a message_chat names, if `from` may message it: one `from` started, or one nested
   * under it. Only those, so a message can't pass between unrelated chats or loop back up.
   */
  function messageTarget(from: Conversation | null, chatId: string): { conv?: Conversation; id: string; title: string } | { error: string } {
    const conv = everyConversation().find((c) => c.key === chatId || c.sessionId === chatId)
    const id = conv ? conv.sessionId : chatId
    const saved = id ? chats.value.find((c) => c.sessionId === id) : undefined
    if (!from) return { error: 'There is no chat to send it from.' }
    if (!id && !conv) return { error: 'There is no chat with that id. Use the id start_chat returned.' }
    if (!conv && !saved) return { error: 'There is no chat with that id. Use the id start_chat returned.' }
    if (conv === from || (id && id === from.sessionId)) return { error: "That is this chat. Messages go to the chats this one started." }
    const started = !!conv && from.messages.some((m) => m.spawn?.key === conv.key)
    const nested = !!id && !!from.sessionId && ancestors(chatLinks.get(), id).includes(from.sessionId)
    if (!started && !nested) return { error: 'Only chats this one started, or that are nested under it, can be messaged. Ask the user to say what they want sent.' }
    const listed = id ? [...liveChats.value, ...chats.value].find((c) => c.sessionId === id)?.title : undefined
    return { conv, id: id ?? '', title: (listed || (conv ? titleOf(conv) : '') || id || 'A chat').trim().slice(0, 80) }
  }

  /** Before the user is asked: which chat, and may it be messaged? `text` is what the question names. */
  function checkMessageChatFor(from: Conversation | null, { chatId }: { chatId: string }) {
    const target = messageTarget(from, chatId)
    if ('error' in target) return { text: target.error, isError: true }
    const working = target.conv && (target.conv.activeTurnId || target.conv.queue.length)
    return { text: `“${target.title}”${working ? ' (working: the message goes into its running turn)' : ''}`, isError: false }
  }

  /** A saved chat that isn't open, loaded behind the one on screen so it can take a message. */
  async function reviveChat(id: string): Promise<Conversation | string> {
    if (!provider.value) return 'The agent is not connected.'
    const listed = chats.value.find((c) => c.sessionId === id)
    if (!listed || !isHere(listed.folder)) return 'That chat is saved in another folder, and messaging chats there is not built yet. Ask the user to open that folder.'
    try {
      const { items, agent } = await provider.value.loadChat(id, folderArg(id))
      const known = everyConversation().find((c) => c.sessionId === id)
      if (known) return known
      const conv = blankConversation(listed.folder)
      conv.messages = historyMessages(items)
      conv.sessionId = id
      conv.bypass = bypassed.has(id)
      conv.agent = agent ?? 'claude'
      const key = chatKeys.get(id)
      if (key) conv.key = key
      else chatKeys.set(id, conv.key)
      parked.value.push(conv)
      return conv
    } catch (e) {
      return `Couldn't load that chat: ${errorText(e)}`
    }
  }

  /**
   * The agent's message_chat, once the user has said yes. An idle chat starts a turn for the
   * message; a working one is handed it in its running turn (queued, if its agent can't take
   * messages mid-turn, and sent when the turn ends). Either way its next reply comes back.
   */
  async function messageChatFor(from: Conversation | null, ask: { chatId: string; message: string; report?: boolean }) {
    if (!provider.value) return { text: 'The agent is not connected.', isError: true }
    const target = messageTarget(from, ask.chatId)
    if ('error' in target) return { text: target.error, isError: true }
    const body = messageText(ask.message)
    if (!body) return { text: 'The message is empty.', isError: true }
    let conv = target.conv
    if (!conv) {
      const found = await reviveChat(target.id)
      if (typeof found === 'string') return { text: found, isError: true }
      conv = found
    }
    if (!from || !everyConversation().includes(from)) return { text: 'This chat is gone.', isError: true }
    const report = ask.report !== false && !!from.sessionId
    const item: QueuedMessage = { id: nextId++, fromHelper: true, text: formatParentMessage(titleOf(from), body), refs: [], files: [], ...(report ? { replyTo: from } : {}) }
    const label = `“${target.title}”`
    const back = report ? ` Its reply will be sent back to you here, so end your reply if you have nothing else to do meanwhile.` : " You won't get its reply."
    if (!conv.activeTurnId && !conv.queue.length) {
      const blocked = blockerOf(conv)
      if (blocked) {
        conv.queue.push(item)
        return { text: `${label} is waiting for the user (${blocked}), so the message is queued and goes when they have answered.${back}`, isError: false }
      }
      await dispatch(conv, item)
      const error = conv.messages.findLast((m) => m.role === 'error' && m.turnId === undefined)
      if (!conv.activeTurnId && error) return { text: `Couldn't send it: ${error.text}`, isError: true }
      return { text: `Sent to ${label}, which was idle: it started a turn for the message.${back}`, isError: false }
    }
    // Working: its next reply (the end of this turn) is the one that answers, so it is expected now.
    if (report && !conv.reportTo) expectReply(conv, from)
    conv.queue.push(item)
    handOver(conv)
    return item.sent
      ? { text: `${label} is working. The message was handed to its running turn, which reads it at its next step.${back}`, isError: false }
      : { text: `${label} is working and its agent can't take a message mid-turn, so the message is queued and goes as soon as the turn ends.${back}`, isError: false }
  }

  /** The agent's run_command: checked before the user is asked, and held until the reply ends. */
  function commandFor(from: Conversation | null, command: string, run: boolean) {
    if (!from) return { text: 'There is no chat to run it in.', isError: true }
    const refused = refusedCommand(command, agentOf(from))
    if (refused) return { text: refused, isError: true }
    if (from.pendingCommand) return { text: `${from.pendingCommand} is already waiting to run. One command at a time.`, isError: true }
    if (!run) return { text: 'ok', isError: false }
    from.pendingCommand = command.trim()
    return { text: `${from.pendingCommand} will run when your reply ends, so finish the reply now. You won't see its output.`, isError: false }
  }

  /** Run the command `conv` was holding. True if it started a turn. */
  async function runPendingCommand(conv: Conversation): Promise<boolean> {
    const line = conv.pendingCommand
    if (!line) return false
    conv.pendingCommand = null
    const say = (text: string) => void push(conv, { role: 'local', text, command: line })
    const refused = refusedCommand(line, agentOf(conv))
    if (refused) {
      say(refused)
      return false
    }
    const parsed = parseSlash(line)!
    const found = useSlash().resolve(parsed.name, agentOf(conv))!
    const send = async (text: string) => {
      await dispatch(conv, { id: nextId++, text, refs: [], files: [] })
      return true
    }
    // The agent's own commands and prompt commands are messages, so they can go to any chat.
    if (found.kind === 'claude') return send(line)
    try {
      if (found.kind === 'local' && found.command.prompt) return await send(found.command.prompt(parsed.args))
      // The rest act on whatever chat is on screen.
      if (conv !== current.value) {
        say(`Not run: you had switched chats, and \`/${parsed.name}\` acts on the chat on screen. Type it here to run it.`)
        return false
      }
      if (found.kind === 'panel') (await import('./layout')).useLayout().show(found.id)
      else {
        const result = await found.command.run!(parsed.args, { reply: (markdown) => void addLocal(markdown, line) })
        if (typeof result === 'string' && result) addLocal(result, line)
      }
    } catch (e) {
      say(`/${parsed.name} failed: ${errorText(e)}`)
    }
    // /plan with text sends a message itself.
    return !!conv.activeTurnId
  }

  async function answerPluginRequest({ type: _type, turnId, requestId, ...ask }: Extract<AgentEvent, { type: 'pluginRequest' }>) {
    let report: Awaited<ReturnType<PluginRequestHandler>>
    try {
      if (ask.action === 'startChat') report = await startChatFrom(conversationOf(turnId), ask)
      else if (ask.action === 'checkHandOff') report = checkHandOff(conversationOf(turnId))
      else if (ask.action === 'handOff') report = await handOffFrom(conversationOf(turnId), ask)
      else if (ask.action === 'checkStartChat') report = checkStart(conversationOf(turnId), ask.titles)
      else if (ask.action === 'renameChat') report = await renameChatFor(conversationOf(turnId), ask)
      else if (ask.action === 'moveChat') report = moveChatFor(conversationOf(turnId), ask)
      else if (ask.action === 'listProjects') report = await listProjects(projectToolDeps(conversationOf(turnId)))
      else if (ask.action === 'checkProject') report = await checkProject(ask, projectToolDeps(conversationOf(turnId)))
      else if (ask.action === 'changeProject') report = await changeProject(ask, projectToolDeps(conversationOf(turnId)))
      else if (ask.action === 'listSchedules') report = listSchedules(scheduleToolDeps(conversationOf(turnId)).store)
      else if (ask.action === 'checkSchedule') report = await checkSchedule(ask, scheduleToolDeps(conversationOf(turnId)))
      else if (ask.action === 'changeSchedule') report = await changeSchedule(ask, scheduleToolDeps(conversationOf(turnId)))
      else if (ask.action === 'checkChatChange') report = checkChatChange(ask, chatToolDeps(conversationOf(turnId), await folderFor(ask)))
      else if (ask.action === 'changeChat') {
        const found = await folderFor(ask)
        report = changeChat(ask, chatToolDeps(conversationOf(turnId), found))
      }
      else if (ask.action === 'checkExport') report = await checkExport(ask, exportToolDeps(conversationOf(turnId)))
      else if (ask.action === 'exportZip') report = await runExport(ask, exportToolDeps(conversationOf(turnId)))
      else if (ask.action === 'checkDeleteChat') report = checkDeleteChatFor(conversationOf(turnId), ask)
      else if (ask.action === 'checkMessageChat') report = checkMessageChatFor(conversationOf(turnId), ask)
      else if (ask.action === 'messageChat') report = await messageChatFor(conversationOf(turnId), ask)
      else if (ask.action === 'deleteChat') report = await deleteChatFor(conversationOf(turnId), ask)
      else if (ask.action === 'checkCommand' || ask.action === 'runCommand') report = commandFor(conversationOf(turnId), ask.command, ask.action === 'runCommand')
      else if (ask.action === 'listTasks') report = listTasksReport(taskSources(), conversationOf(turnId)?.key ?? null)
      else if (ask.action === 'checkTask') report = checkTaskReport(taskSources(), ask.id, conversationOf(turnId)?.key ?? null)
      else if (ask.action === 'readTask') report = readTaskReport(taskSources(), ask.id)
      else {
        if (!pluginRequestHandler) throw new Error('plugins are not available')
        report = await pluginRequestHandler(ask, callerOf(turnId))
      }
    } catch (e) {
      report = { text: `Tinkr couldn't do that: ${errorText(e)}`, isError: true }
    }
    try {
      await provider.value?.respondToPluginRequest(requestId, report)
    } catch (e) {
      addLog(`couldn't answer the agent's plugin request: ${errorText(e)}`)
    }
  }

  /** A turn ended: nothing of it is running or waiting any more. */
  function settleTurn(conv: Conversation, turnId: string) {
    for (const m of conv.messages) {
      if (m.turnId !== turnId) continue
      if (m.tool?.status === 'running') m.tool.status = 'done'
      if (m.permission?.state === 'pending') m.permission.state = 'cancelled'
    }
  }

  async function connect(p: AgentProvider) {
    provider.value = p
    p.onEvent(handle)
    try {
      await p.connect()
    } catch (e) {
      handle({ type: 'disconnected', reason: String(e) })
    }
  }

  /**
   * Send a message (with any code references and files in the composer). While a turn is
   * running it's queued and handed to the turn, which reads it at its next step. Returns
   * false if nothing was sent or queued. `byUser` is false for a plugin's message.
   */
  /**
   * A plugin's message to a chat by its key or saved id (`api.agent.send` with `chatId`), on
   * screen or not. The message box and what is attached to it are left alone.
   */
  async function sendToChat(chatId: string, text: string): Promise<boolean> {
    const trimmed = text.trim()
    if (!trimmed || !provider.value) return false
    const open = everyConversation().find((c) => c.key === chatId || c.sessionId === chatId)
    // A chat that was left while idle isn't kept open: its key finds its saved id.
    const saved = [...chatKeys].find(([, key]) => key === chatId)?.[0] ?? chatId
    const conv = open ?? (await reviveChat(saved))
    if (typeof conv === 'string' || blockerOf(conv)) return false
    const item: QueuedMessage = { id: nextId++, text: trimmed, refs: [], files: [], byUser: false }
    if (conv.activeTurnId) {
      conv.queue.push(item)
      handOver(conv)
    } else await dispatch(conv, item)
    return true
  }

  async function send(text: string, { byUser = true } = {}) {
    const conv = current.value
    const trimmed = text.trim()
    const refs = draftRefs.value
    const files = draftAttachments.value
    if ((!trimmed && !refs.length && !files.length) || blocker.value || openingChat.value || !provider.value) return false
    if (files.length && !featuresOf(conv).attachments) {
      attachError.value = `${AGENT_LABELS[agentOf(conv)]} chats can't take attachments yet. Remove them, or start a Claude chat.`
      return false
    }
    draftRefs.value = []
    draftAttachments.value = []
    attachError.value = ''
    // Something else from the user: a handoff asked for earlier is asked about again.
    // And their message must not be taken off the screen with the talk with the helpers.
    if (byUser) {
      conv.handOffAsked = false
      conv.quietFrom = undefined
    }
    const item: QueuedMessage = { id: nextId++, text: trimmed, refs, files, byUser }
    if (conv.activeTurnId) {
      conv.queue.push(item)
      handOver(conv)
      return true
    }
    await dispatch(conv, item)
    return true
  }

  /** The mode a message to `conv` is sent with: manual stands in for auto on a model without it. */
  const modeFor = (conv: Conversation): ChatMode => {
    const chosen = modeOf(conv)
    if (chosen === 'bypass' || !featuresOf(conv).allModes) return chosen
    return chosen === 'auto' && pickedModel(models.value, modelOf(conv))?.supportsAutoMode === false ? 'default' : chosen
  }

  const attachmentsOf = (files: DraftAttachment[]) => (files.length ? files.map(({ name, mediaType, data }) => ({ name, mediaType, data })) : undefined)

  /** The chat project a conversation is in, or will join, or null. */
  const projectOf = (conv: Conversation) => (conv.sessionId ? chatProjects.of(conv.sessionId) : (conv.joining ?? null))
  const currentProject = computed(() => projectOf(current.value))

  /** Show a project's overview: a new chat that will be in it. */
  function openProject(id: string) {
    if (currentProject.value === id && !current.value.sessionId && !current.value.messages.length) return
    const conv = blankConversation(projectRoot.value)
    conv.joining = id
    showConversation(conv)
  }

  /** The user puts a chat, with everything nested under it, into a project (null: takes it out). */
  function moveToProject(sessionId: string, project: string | null) {
    const links = chatLinks.get()
    const parent = links[sessionId]
    // It can't stay nested under a chat of another project.
    if (parent && chatProjects.of(parent) !== project) chatLinks.set(setParent(links, sessionId, null))
    chatProjects.put(withNested(links, sessionId), project)
    void refreshChats()
  }

  /** What of Tinkr's shared data `agent` gets, as Settings has it. */
  const sharedAccess = (agent: AgentId) => ({
    memory: !prefs.memoryOffFor.get().includes(agent),
    chatSearch: !prefs.chatSearchOffFor.get().includes(agent),
    autoSave: prefs.memoryAutoSave.get(),
  })

  /** Show a message of the user's in its chat. */
  function showSent(conv: Conversation, { text, refs, files, byUser, hidden }: QueuedMessage, messageId?: string) {
    if (hidden) return
    push(conv, {
      role: 'user',
      messageId,
      text,
      refs: refs.length ? refs : undefined,
      attachments: files.length
        ? files.map((f) => ({ name: f.name, mediaType: f.mediaType, data: isImage(f.mediaType) ? f.data : undefined }))
        : undefined,
    })
    if (byUser) tellAll(sentListeners, { chatId: conv.key, agent: agentOf(conv), sessionId: conv.sessionId, onScreen: conv === current.value })
  }

  /** Show a message in its chat and start the turn for it. */
  async function dispatch(conv: Conversation, item: QueuedMessage) {
    if (!provider.value) return
    const { text, refs, files } = item
    conv.afterReply = !!item.fromHelper
    if (item.replyTo && !conv.reportTo) expectReply(conv, item.replyTo)
    // The first message fixes the chat's agent, whatever the default becomes later.
    const id = (conv.agent ??= agentOf(conv))
    // An id to fork or rewind at, which only saved history can do.
    const messageId = agentFeatures(id).branching ? crypto.randomUUID() : undefined
    showSent(conv, item, messageId)
    // A hand off takes effect here: the same chat, a new session that starts from the brief.
    const carry = conv.carry
    const previous = carry ? conv.sessionId : null
    if (previous) {
      conv.draftMode = modeOf(conv)
      conv.draftModel = modelOf(conv)
      conv.draftEffort = effortOf(conv) ?? 'default'
      conv.joining = projectOf(conv)
      conv.pendingTitle = carry!.title
      conv.continues = previous
      conv.resumeAt = null
      // Rewind and fork work within one session.
      for (const m of conv.messages) if (m.messageId !== messageId) m.messageId = undefined
      useLayout().chatRestarting(previous, conv.key)
      pluginPlaces.restarting(previous, conv.key)
      conv.sessionId = null
    }
    if (!conv.sessionId && conv.joining === undefined) conv.joining = chatProjects.forFolder(conv.folder)
    const chatProject = chatProjects.context(projectOf(conv))
    const projectIndex = chatProjects.index()
    // The chat's own model: a queued message may belong to a chat that isn't on screen.
    const picked = pickedModel(models.value, modelOf(conv))
    try {
      // Mark busy before awaiting so a double Enter can't send twice.
      conv.activeTurnId = 'pending'
      conv.turnStartedAt = Date.now()
      conv.todos = []
      conv.sentMode = modeFor(conv)
      const written = formatPrompt(text, refs)
      const prompt = carry ? handOffMessage({ title: carry.title, sessionId: previous }, carry.brief, written) : written
      const own = modelOf(conv)
      const turnId = id !== 'claude' ? await provider.value.send(conv.sessionId, prompt, {
        agent: id,
        cwd: conv.folder ?? undefined,
        // As saved: if it's no longer offered the agent says so, rather than another being used.
        model: own !== 'default' ? own : undefined,
        effort: effortOf(conv) ?? undefined,
        attachments: attachmentsOf(files),
        localServer: id === 'opencode' ? localServer.value || undefined : undefined,
        blocks: blockNotes(chatInfo(conv)),
        replyStyle: prefs.replyStyle.isDefault() ? undefined : prefs.replyStyle.get(),
        pluginsDir: usePlugins().dir ?? undefined,
        mode: conv.sentMode ?? undefined,
        shared: sharedAccess(id),
        chatProject,
        chatProjects: projectIndex,
      }) : await provider.value.send(conv.sessionId, prompt, {
        cwd: conv.folder ?? undefined,
        model: picked && picked.value !== 'default' ? picked.value : undefined,
        effort: effortFor(conv) ?? undefined,
        attachments: attachmentsOf(files),
        pluginsDir: usePlugins().dir ?? undefined,
        blocks: blockNotes(chatInfo(conv)),
        replyStyle: prefs.replyStyle.isDefault() ? undefined : prefs.replyStyle.get(),
        mode: conv.sentMode ?? undefined,
        autoPluginEdits: prefs.autoPluginEdits.get() || undefined,
        autoCompactWindow: prefs.autoCompactWindow.get() || undefined,
        subagentModel: prefs.subagentModel.isDefault() ? undefined : prefs.subagentModel.get(),
        shared: sharedAccess(id),
        chatProject,
        chatProjects: projectIndex,
        messageId,
        resumeAt: conv.resumeAt ?? undefined,
      })
      conv.activeTurnId = finishedTurns.has(turnId) ? null : turnId
      conv.carry = undefined
      if (item.solo) {
        conv.quietTurn = turnId
        conv.briefText = ''
      }
    } catch (e) {
      conv.activeTurnId = null
      if (previous) {
        conv.sessionId = previous
        conv.continues = undefined
      }
      push(conv, { role: 'error', text: String(e) })
    }
  }

  /**
   * A message sent into a running turn that Claude had to think about is often answered inside
   * a thinking block, and then Claude goes straight on with its next tool call: no reply text
   * is ever sent, so the answer would be lost with the thinking line. When that happens, the
   * thinking is shown as the reply (measured with e2e/steerReply.e2e.ts).
   */
  function answerFromThinking(conv: Conversation, turnId: string) {
    if (!conv.awaitingSteerReply || turnId === conv.quietTurn) return
    conv.awaitingSteerReply = false
    const text = conv.thinking.trim()
    if (text) push(conv, { role: 'assistant', text, turnId })
  }

  /** Hand queued messages to the running turn, in order. */
  function handOver(conv: Conversation) {
    const turnId = conv.startedTurnId
    if (!turnId || turnId !== conv.activeTurnId || !provider.value || !featuresOf(conv).steering) return
    for (const item of conv.queue) {
      if (item.sent) continue
      // A slash command runs as a turn of its own, and nothing jumps ahead of it.
      if (parseSlash(item.text) || item.solo) break
      const sent = { turnId, messageId: crypto.randomUUID() }
      item.sent = sent
      provider.value.steer(turnId, sent.messageId, formatPrompt(item.text, item.refs), attachmentsOf(item.files)).catch((e) => {
        item.sent = undefined
        addLog(`couldn't hand the message to Claude: ${errorText(e)}`)
      })
    }
  }

  /** What the agent says became of a handed-over message. */
  function steered(conv: Conversation, messageId: string, state: SteerState) {
    const item = conv.queue.find((q) => q.sent?.messageId === messageId)
    if (!item) return
    const then = item.then
    item.sent = undefined
    item.then = undefined
    if (state === 'taken') {
      conv.queue = conv.queue.filter((q) => q.id !== item.id)
      showSent(conv, item)
      conv.awaitingSteerReply = true
    } else if (state === 'withdrawn') {
      if (then === 'edit') takeBack(conv, item)
      else if (then === 'remove') conv.queue = conv.queue.filter((q) => q.id !== item.id)
      else if (then === 'now') void interruptFor(conv, item)
    }
  }

  /** The turn is gone: nothing is with it any more. Does what was asked of messages it still had. */
  function releaseQueue(conv: Conversation) {
    conv.startedTurnId = null
    for (const item of [...conv.queue]) {
      const then = item.then
      item.sent = undefined
      item.then = undefined
      if (then === 'edit') takeBack(conv, item)
      else if (then === 'remove') conv.queue = conv.queue.filter((q) => q.id !== item.id)
      else if (then === 'now') conv.sendNext = item.id
    }
  }

  /** Ask for a handed-over message back, to do `then` with it if Claude hasn't read it. */
  function withdraw(item: QueuedMessage, then: NonNullable<QueuedMessage['then']>) {
    item.then = then
    void provider.value?.unsteer(item.sent!.turnId, item.sent!.messageId)
  }

  /** Stop the running turn; `item` is sent as soon as it has ended. */
  async function interruptFor(conv: Conversation, item: QueuedMessage) {
    conv.sendNext = item.id
    const turn = conv.activeTurnId
    if (turn && turn !== 'pending') await provider.value?.abort(turn)
  }

  function moveToFront(conv: Conversation, id: number) {
    const item = conv.queue.find((q) => q.id === id)
    if (item) conv.queue = [item, ...conv.queue.filter((q) => q.id !== id)]
  }

  /** Send the oldest queued message of `conv`, if it's idle. */
  async function sendNextQueued(conv: Conversation) {
    if (conv.activeTurnId || blockerOf(conv) || !provider.value) return
    const next = conv.queue.shift()
    if (next) await dispatch(conv, next)
  }

  /**
   * Send a queued message (the oldest, without an id) right away. A running turn is
   * interrupted for it, unless Claude turns out to have read it already.
   */
  async function sendQueuedNow(id?: number) {
    const conv = current.value
    const item = id === undefined ? conv.queue[0] : conv.queue.find((q) => q.id === id)
    if (!item) return
    if (!conv.activeTurnId) {
      moveToFront(conv, item.id)
      await sendNextQueued(conv)
    } else if (item.sent) withdraw(item, 'now')
    else await interruptFor(conv, item)
  }

  /** Move a queued message's text, references and files back to the message box. */
  function takeBack(conv: Conversation, item: QueuedMessage) {
    // The box belongs to the chat on screen: elsewhere the message stays queued.
    if (conv !== current.value) return
    conv.queue = conv.queue.filter((q) => q.id !== item.id)
    if (!draft.value) draft.value = item.text
    draftRefs.value = [...draftRefs.value, ...item.refs]
    draftAttachments.value = [...draftAttachments.value, ...item.files]
    focusRequests.value++
  }

  /** Take a message out of the queue; its text goes back in the message box. */
  function unqueue(id: number) {
    const conv = current.value
    const item = conv.queue.find((q) => q.id === id)
    if (!item) return
    if (item.sent) withdraw(item, 'edit')
    else takeBack(conv, item)
  }

  /** Throw a queued message away. */
  function dropQueued(id: number) {
    const item = current.value.queue.find((q) => q.id === id)
    if (item?.sent) withdraw(item, 'remove')
    else current.value.queue = current.value.queue.filter((q) => q.id !== id)
  }

  function clearQueue() {
    current.value.queue = []
  }

  /** A fork or rewind is being worked out. */
  const branching = ref(false)

  /**
   * Go back to just before one of the user's messages, and put that message back in the
   * box. "fork" does it in a copy of the chat, leaving this one as it is; "rewind" does it
   * to this chat, which can't be running. Files stay as they are; `before` (a file rewind,
   * `stores/rewind.ts`) runs once the chat is known to be able to go back, and stops it by
   * returning false. True if the chat went back.
   */
  async function branchAt(id: number, how: BranchKind, before?: () => Promise<boolean>): Promise<boolean> {
    const conv = current.value
    const index = conv.messages.findIndex((m) => m.id === id)
    const message = conv.messages[index]
    if (!message?.messageId || !conv.sessionId || !provider.value || branching.value || openingChat.value) return false
    if (how === 'rewind' && conv.activeTurnId) return false
    const chosen = modeOf(conv)
    const chosenModel = modelOf(conv)
    const chosenEffort = effortOf(conv) ?? 'default'
    branching.value = true
    try {
      const branch = await provider.value.branchChat(conv.sessionId, message.messageId, how, conv.folder ?? undefined)
      if (conv !== current.value) return false // the user went elsewhere meanwhile
      if (before && !(await before())) return false
      if (conv !== current.value) return false
      if (!branch.sessionId) {
        // It was the first message: there's nothing to carry over.
        const fresh = blankConversation(conv.folder)
        fresh.joining = projectOf(conv)
        fresh.agent = conv.agent
        fresh.draftMode = chosen
        fresh.draftModel = chosenModel
        fresh.draftEffort = chosenEffort
        useLayout().chatCopied({ key: conv.key, sessionId: conv.sessionId }, { key: fresh.key, sessionId: null })
        showConversation(fresh)
      } else if (how === 'fork') {
        saveMode(branch.sessionId, chosen)
        saveChoice(KEY_MODELS, branch.sessionId, chosenModel)
        saveChoice(KEY_EFFORTS, branch.sessionId, chosenEffort)
        if (conv.sessionId) scopedThemes.copyChat(conv.sessionId, branch.sessionId)
        if (conv.sessionId) pluginPlaces.copyChat(conv.sessionId, branch.sessionId)
        useLayout().chatCopied({ key: conv.key, sessionId: conv.sessionId }, { key: '', sessionId: branch.sessionId })
        await refreshChats()
        if (!(await openChat(branch.sessionId))) return false
      } else {
        conv.resumeAt = branch.resumeAt ?? null
        conv.messages = conv.messages.slice(0, index)
      }
      restoreDraft(message)
      return true
    } catch (e) {
      push(conv, { role: 'notice', text: `Couldn't ${how} the chat: ${errorText(e)}` })
      return false
    } finally {
      branching.value = false
    }
  }

  /** Put a sent message back in the box, ahead of anything already typed there. */
  function restoreDraft({ text, refs = [], attachments = [] }: ChatMessage) {
    draft.value = [text, draft.value].filter(Boolean).join('\n\n')
    draftRefs.value = [...refs, ...draftRefs.value]
    // Only images keep their data once sent.
    const files = attachments.flatMap((a) => (a.data ? [{ id: nextId++, name: a.name, mediaType: a.mediaType, data: a.data, size: Math.floor((a.data.length * 3) / 4) }] : []))
    draftAttachments.value = [...files, ...draftAttachments.value]
    const lost = attachments.filter((a) => !a.data).map((a) => a.name)
    attachError.value = lost.length ? `Attach again: ${lost.join(', ')}` : ''
    focusRequests.value++
  }

  /** A line of output from a slash command, shown in the chat but never sent to Claude. */
  function addLocal(text: string, command?: string, pending = false) {
    return push(current.value, { role: 'local', text, command, pending })
  }

  /** A quick question about this chat, answered without adding to it (`/btw`). */
  async function askSide(question: string) {
    if (!provider.value) throw new Error('the agent is not connected')
    const conv = current.value
    if (!featuresOf(conv).sideQuestions) throw new Error('/btw only works in Claude chats.')
    const picked = modelOption.value
    return provider.value.sideQuestion(question, conv.sessionId, {
      cwd: conv.folder ?? undefined,
      model: picked && picked.value !== 'default' ? picked.value : undefined,
    })
  }

  /** The last usage report asked for: reading one starts a Claude Code process. */
  let lastUsage: { at: number; report: Promise<UsageReport> } | null = null

  /** What `/usage` shows. `maxAgeMs` accepts a report asked for that recently. */
  async function usage(maxAgeMs = 0): Promise<UsageReport> {
    if (!provider.value) throw new Error('the agent is not connected')
    if (lastUsage && Date.now() - lastUsage.at < maxAgeMs) return lastUsage.report
    const asked = { at: Date.now(), report: provider.value.getUsage(cwdArg()) }
    lastUsage = asked
    // A failure isn't worth keeping.
    asked.report.catch(() => {
      if (lastUsage === asked) lastUsage = null
    })
    return asked.report
  }

  /** Claude Code's slash commands for the open folder. */
  async function claudeCommands(): Promise<SlashCommandInfo[]> {
    return provider.value ? provider.value.listCommands(cwdArg()) : []
  }

  /** Stop a task or sub-agent that's running in this chat's turn. */
  async function backgroundTool(toolUseId: string, key?: string) {
    const turn = conversationBy(key)?.activeTurnId
    if (turn && turn !== 'pending') await provider.value?.backgroundTask(turn, toolUseId)
  }

  async function stopTask(taskId: string, key?: string) {
    const turn = conversationBy(key)?.activeTurnId
    if (turn && turn !== 'pending') await provider.value?.stopTask(turn, taskId)
  }

  /** A plugin stopping a running task of any open chat (`api.tasks.stop`). */
  async function stopTaskFor(id: string): Promise<void> {
    const found = stoppableTask(taskSources(), id)
    const turn = found && conversationBy(found.chatKey)?.activeTurnId
    if (!found || !turn || turn === 'pending' || !provider.value) throw new Error('stop: there is no running Claude task with that id')
    await provider.value.stopTask(turn, found.taskId)
  }

  async function stop() {
    current.value.handOffAsked = false
    current.value.sendNext = null // a plain stop leaves queued messages waiting
    const turn = current.value.activeTurnId
    // Stopping a reply leaves background tasks running. With the reply done and only them
    // left, Stop means them.
    if (turn && turn !== 'pending') await provider.value?.abort(turn, { keepBackground: !current.value.replied })
  }

  /** Stop the reply of a chat that isn't on screen. */
  async function stopChat(id: string) {
    const conv = parked.value.find((c) => c.sessionId === id)
    const turn = conv?.activeTurnId
    if (turn && turn !== 'pending') await provider.value?.abort(turn, { keepBackground: !conv!.replied })
  }

  /** Another agent's plan limits, read at most once per `maxAgeMs`. */
  const agentLimits = new Map<AgentId, { at: number; usage: Promise<AgentUsage> }>()
  async function agentUsage(id: AgentId, maxAgeMs = 0): Promise<AgentUsage> {
    if (!provider.value) throw new Error('the agent is not connected')
    const last = agentLimits.get(id)
    if (last && Date.now() - last.at < maxAgeMs) return last.usage
    const asked = { at: Date.now(), usage: provider.value.getAgentUsage(id) }
    agentLimits.set(id, asked)
    asked.usage.catch(() => {
      if (agentLimits.get(id) === asked) agentLimits.delete(id)
    })
    return asked.usage
  }

  /** After a limit reset, what was read before is wrong. */
  const forgetAgentUsage = (id: AgentId) => void agentLimits.delete(id)

  /** The pending cards asking about the same plugin tool, declared the same way. */
  const waitingFor = (same: { plugin: string; tool: string; fingerprint: string }) =>
    everyConversation().flatMap((c) =>
      c.messages.flatMap((m) => {
        const asked = m.permission?.state === 'pending' ? m.permission.appChange?.allowAlways : undefined
        return asked && asked.plugin === same.plugin && asked.tool === same.tool && asked.fingerprint === same.fingerprint ? [m.permission!.requestId] : []
      }),
    )

  async function respondToPermission(requestId: string, decision: PermissionDecision, answers?: Answers, onlyFirst = false, note?: string) {
    const m = permissionMessage(requestId)
    if (!m?.permission || m.permission.state !== 'pending') return
    m.permission.doHere = decision === 'doHere'
    m.permission.state = decision === 'deny' || decision === 'doHere' ? 'denied' : decision === 'allowForChat' || decision === 'allowPlugin' || decision === 'allowAnyFolder' ? 'allowedForChat' : 'allowed'
    m.permission.answers = answers
    // Files in any folder covers the pictures reply cards draw from them too.
    if (decision === 'allowAnyFolder') outsidePictures.allow(everyConversation().find((c) => c.messages.includes(m))?.sessionId ?? null)
    // A note only ever goes with a refusal.
    const revision = decision === 'deny' ? note?.trim() || undefined : undefined
    m.permission.revision = revision
    if (m.permission.appChange?.layoutScope && (decision === 'allow' || decision === 'allowForChat')) {
      const asking = everyConversation().find((c) => c.messages.includes(m))
      if (asking) pushLayoutPick(asking.key, m.permission.onlyHere !== false)
    }
    const asked = m.permission.appChange?.startChat
    const conv = asked ? everyConversation().find((c) => c.messages.includes(m)) : undefined
    const form = asked ? (m.permission.start ?? newStartForm(asked)) : null
    if (form && conv && decision !== 'deny' && decision !== 'doHere') conv.startPicks.push({ ...form, onlyFirst })
    // What they typed on the card still counts when the work stays in this chat.
    const hereNote = form && decision === 'doHere' ? [form.note, ...form.chats.map((c) => c.note)].map((n) => n.trim()).filter(Boolean).join('\n\n') : ''
    const always = decision === 'allowAlways' ? m.permission.appChange?.allowAlways : undefined
    if (always) useSettings().setAllowedTool(always.plugin, always.tool, always.fingerprint)
    await provider.value?.respondToPermission(requestId, decision, answers, revision)
    // Sub-agents often ask for the same tool at once: the other cards waiting for it are answered too.
    if (always) await Promise.all(waitingFor(always).map((id) => respondToPermission(id, 'allow')))
    if (hereNote && conv) {
      conv.queue.push({ id: nextId++, text: hereNote, refs: [], files: [] })
      handOver(conv)
    }
  }

  /** Add a code reference to the composer and focus it ("Ask Claude" / "Request changes"). */
  function addRef(r: CodeRef) {
    if (!draftRefs.value.some((x) => sameRef(x, r))) draftRefs.value.push(r)
    else draftRefs.value = draftRefs.value.map((x) => (sameRef(x, r) ? r : x)) // same lines: take the new purpose
    focusRequests.value++
  }

  function removeRef(index: number) {
    draftRefs.value.splice(index, 1)
  }

  /** Change this chat's model (the picker, `/model`). */
  function setModel(value: string) {
    const conv = current.value
    if (conv.sessionId) saveChoice(KEY_MODELS, conv.sessionId, value)
    else conv.draftModel = value
  }

  function setEffort(value: EffortLevel | null) {
    const conv = current.value
    if (conv.sessionId) saveChoice(KEY_EFFORTS, conv.sessionId, value ?? 'default')
    else conv.draftEffort = value ?? 'default'
  }

  /** What new chats start with (Settings). */
  function setDefaultModel(value: string) {
    settings.setAppValue(KEY_DEFAULT_MODEL, value === 'default' ? undefined : value)
  }

  function setDefaultEffort(value: EffortLevel | null) {
    settings.setAppValue(KEY_DEFAULT_EFFORT, value ?? undefined)
  }

  /** Read files into the composer. Files that can't be attached are skipped, with a message. */
  async function addAttachments(files: Iterable<Blob & { name?: string }>) {
    const problems: string[] = []
    for (const file of files) {
      try {
        const a = await readAttachment(file)
        // Claude Code would leave out what doesn't fit, without a word: refuse it here instead.
        if (isMedia(a) && mediaBase64([...draftAttachments.value, a]) > LIMITS.media) {
          throw new Error(`${a.name} doesn't fit: Claude Code sends at most ${formatSize((LIMITS.media / 4) * 3)} of pictures and PDFs with a message.`)
        }
        draftAttachments.value.push(a)
      } catch (e) {
        problems.push(errorText(e))
      }
    }
    attachError.value = problems.join(' ')
    focusRequests.value++
  }

  /**
   * Put a made picture (a marked-up one) in the composer, in the place of attachment `replace`
   * if that is still there. Returns what was added, or null after saying why it couldn't be.
   */
  async function putAttachment(file: Blob & { name?: string }, replace?: number): Promise<DraftAttachment | null> {
    try {
      const a = await readAttachment(file)
      const others = draftAttachments.value.filter((d) => d.id !== replace)
      if (isMedia(a) && mediaBase64([...others, a]) > LIMITS.media) {
        throw new Error(`${a.name} doesn't fit: Claude Code sends at most ${formatSize((LIMITS.media / 4) * 3)} of pictures and PDFs with a message.`)
      }
      const at = draftAttachments.value.findIndex((d) => d.id === replace)
      if (at < 0) draftAttachments.value.push(a)
      else draftAttachments.value.splice(at, 1, a)
      attachError.value = ''
      focusRequests.value++
      return a
    } catch (e) {
      attachError.value = errorText(e)
      return null
    }
  }

  function removeAttachment(id: number) {
    draftAttachments.value = draftAttachments.value.filter((a) => a.id !== id)
    attachError.value = ''
  }

  const cwdArg = () => projectRoot.value ?? undefined

  /** Does a chat in `folder` (null = no folder) belong to the folder open now? */
  const isHere = (folder: string | null) =>
    folder === null || projectRoot.value === null ? folder === projectRoot.value : samePath(folder, projectRoot.value)

  /** The folder to name in a request about chat `id`: its own (from the list), else the current one. */
  function folderArg(id: string) {
    const live = everyConversation().find((c) => c.sessionId === id)
    if (live) return live.folder ?? undefined
    const c = chats.value.find((x) => x.sessionId === id)
    return c ? (c.folder ?? undefined) : cwdArg()
  }

  /**
   * Reload the history list (the current folder's, or all folders'). A folder's list also
   * has the chats of the worktrees Tinkr made from it, since those live in their own folders.
   */
  async function refreshChats() {
    if (!provider.value) return
    const generation = chatsGeneration
    try {
      const p = provider.value
      const worktrees = !allFolders.value && projectRoot.value ? recordsFrom(projectRoot.value).filter((r) => !isHere(r.path)) : []
      const own = await p.listChats(cwdArg(), allFolders.value)
      // A project's chats are listed whatever folder they're in.
      const members = chatProjects.members()
      const listed = new Set(own.map((c) => c.sessionId))
      const elsewhere = !allFolders.value && Object.keys(members).some((id) => !listed.has(id))
        ? (await p.listChats(cwdArg(), true).catch(() => [] as ChatSummary[])).filter((c) => members[c.sessionId])
        : []
      // A worktree that is gone, or unreadable, just lists nothing.
      const others = worktrees.length ? await Promise.all(worktrees.map((r) => p.listChats(r.path, false).catch(() => [] as ChatSummary[]))) : []
      if (generation !== chatsGeneration) return
      const seen = new Set(own.map((c) => c.sessionId))
      const extra = others.flat().filter((c) => !seen.has(c.sessionId) && (seen.add(c.sessionId), true))
      const list = extra.length ? [...own, ...extra].sort((a, b) => b.lastModified - a.lastModified) : own
      const gone = chatChain.superseded()
      chats.value = list.filter((c) => !gone.has(c.sessionId))
      projectChats.value = elsewhere.filter((c) => !seen.has(c.sessionId) && !gone.has(c.sessionId))
      chatsError.value = ''
    } catch (e) {
      if (generation === chatsGeneration) chatsError.value = `Couldn't list past chats: ${errorText(e)}`
    }
  }

  /** History rows as chat messages: references come back as chips, attachments as previews. */
  function historyMessages(items: HistoryItem[]): ChatMessage[] {
    const root = projectRoot.value
    const toAbsolute = root ? (rel: string) => joinPath(root, root.includes('\\') ? rel.replaceAll('/', '\\') : rel) : undefined
    return items.map((item): ChatMessage => {
      const id = nextId++
      if (item.kind === 'user') {
        const { text, refs } = parsePrompt(item.text, toAbsolute)
        return { id, role: 'user', messageId: item.messageId, text, refs: refs.length ? refs : undefined, attachments: item.attachments.length ? item.attachments : undefined }
      }
      if (item.kind === 'assistant') return { id, role: 'assistant', text: item.text }
      if (item.kind === 'artifact') return { id, role: 'artifact', text: '', artifact: item.artifact }
      return { id, role: 'tool', text: '', tool: { id: item.toolUseId, name: item.name, summary: item.summary, status: item.isError ? 'error' : 'done' } }
    })
  }

  function setAllFolders(value: boolean) {
    settings.setAppValue(KEY_ALL_FOLDERS, value || undefined)
  }

  // From the switch in the Chats list, or settings.json being edited. `sync`, so the
  // list is being reloaded by the time `setAllFolders` returns.
  watch(
    allFolders,
    () => {
      chatsGeneration++ // a list still loading is for the other view
      void refreshChats()
    },
    { flush: 'sync' },
  )

  /** A saved session, and the sessions it carries on from as messages ending in a divider each. */
  async function loadWhole(id: string, cwd: string | undefined) {
    const p = provider.value!
    const earlier: { sessionId: string; messages: ChatMessage[] }[] = []
    for (const sessionId of chatChain.of(id).slice(0, -1)) {
      // One that can't be read (deleted, or moved) just isn't shown.
      const saved = await p.loadChat(sessionId, cwd).catch(() => null)
      if (!saved) continue
      const messages: ChatMessage[] = historyMessages(visibleHistory(saved.items)).map((m) => ({ ...m, messageId: undefined, session: sessionId }))
      messages.push({ id: nextId++, role: 'notice', text: HANDOFF_DIVIDER, handOff: true, messageId: undefined })
      earlier.push({ sessionId, messages })
    }
    return { ...(await p.loadChat(id, cwd)), earlier }
  }

  /**
   * Show a past chat of the current folder; the next message continues it. Returns false
   * if it couldn't be opened. A chat from another folder (in the all-folders list) needs
   * that folder opened first, which the app does (see `openChatIn` in app/workspace.ts).
   */
  async function openChat(id: string) {
    // Not `openingChat`: `openChatIn` calls this while it is still switching.
    if (loadingChat.value || !provider.value) return false
    if (id === current.value.sessionId) return true
    // A chat that is still running (or finished while out of sight) is shown as it is.
    const live = parked.value.find((c) => c.sessionId === id)
    if (live) {
      showConversation(live)
      return true
    }
    const listed = chats.value.find((c) => c.sessionId === id)
    if (listed && !isHere(listed.folder)) return false
    const generation = chatsGeneration
    loadingChat.value = true
    try {
      const { items, agent, earlier } = await loadWhole(id, cwdArg())
      if (generation !== chatsGeneration) return false // the folder changed meanwhile
      const conv = blankConversation(projectRoot.value)
      conv.messages = [...earlier.flatMap((e) => e.messages), ...historyMessages(visibleHistory(items))]
      conv.sessionId = id
      conv.bypass = bypassed.has(id)
      conv.agent = agent ?? 'claude'
      const known = chatKeys.get(id)
      if (known) conv.key = known
      else chatKeys.set(id, conv.key)
      showConversation(conv)
      chatsError.value = ''
      const shown = current.value
      void loadCards(shown, id)
      return true
    } catch (e) {
      chatsError.value = `Couldn't open that chat: ${errorText(e)}`
      return false
    } finally {
      loadingChat.value = false
    }
  }

  /**
   * Fetch the pictures a reopened chat left for later, one at a time, newest first (they're
   * the ones on screen). All of them, not only those scrolled to: plugins and reply blocks
   * look through the chat's pictures. Stops once the chat is dropped.
   */
  async function loadCards(conv: Conversation, sessionId: string) {
    const waiting = conv.messages.filter((m) => m.artifact && 'later' in m.artifact && m.artifact.later).reverse()
    for (const message of waiting) {
      if (!provider.value || !everyConversation().includes(conv)) return
      const card = message.artifact!
      if (card.kind !== 'image' && card.kind !== 'audio' && card.kind !== 'video') continue
      const data = await provider.value.loadCard(message.session ?? sessionId, card.id).catch(() => null)
      message.artifact = data ? { ...card, data, later: undefined } : { ...card, later: { ...card.later, failed: true } }
    }
  }

  async function renameChat(id: string, title: string) {
    if (!provider.value || !title.trim()) return
    try {
      await provider.value.renameChat(id, title.trim(), folderArg(id))
    } catch (e) {
      chatsError.value = `Couldn't rename that chat: ${errorText(e)}`
      return
    }
    await refreshChats()
  }

  /**
   * Stop a chat's reply and everything waiting behind it, and wait until it has really ended
   * (the end is what saves the chat, so deleting before it would leave a copy behind).
   * False if it would not stop.
   */
  async function stopAndWait(conv: Conversation, waitMs = 10_000) {
    conv.sendNext = null
    conv.queue = []
    conv.pendingCommand = conv.pendingMove = null
    for (const c of everyConversation()) if (c.reportTo === conv) c.reportTo = null
    const until = Date.now() + waitMs
    const pause = () => new Promise((r) => setTimeout(r, 25))
    // A turn that was just sent has no id yet to stop by.
    while (conv.activeTurnId === 'pending' && Date.now() < until) await pause()
    const turn = conv.activeTurnId
    if (turn && turn !== 'pending') await provider.value?.abort(turn).catch(() => undefined)
    while (conv.activeTurnId && Date.now() < until) await pause()
    return !conv.activeTurnId
  }

  /**
   * Delete a chat for good (the agent's saved copy too), stopping it first if it is running.
   * Chats nested under it go with it, or move up to where it was. True if it is gone.
   */
  async function deleteChat(id: string, nested: 'keep' | 'delete' = 'keep'): Promise<boolean> {
    if (!provider.value) return false
    const convOf = (chat: string) => everyConversation().find((c) => c.sessionId === chat)
    if (nested === 'delete') {
      const links = chatLinks.get()
      const below = Object.keys(links).filter((c) => ancestors(links, c).includes(id))
      // Deepest first, so a failure part way leaves what is left still nested.
      for (const child of below.sort((a, b) => depthOf(links, b) - depthOf(links, a))) if (!(await deleteChat(child))) return false
    }
    const conv = convOf(id)
    if (conv && (conv.activeTurnId || conv.queue.length) && !(await stopAndWait(conv))) {
      chatsError.value = "Couldn't stop that chat, so it wasn't deleted."
      return false
    }
    try {
      for (const earlier of chatChain.of(id).slice(0, -1)) await provider.value.deleteChat(earlier, folderArg(id)).catch(() => undefined)
      await provider.value.deleteChat(id, folderArg(id))
    } catch (e) {
      chatsError.value = `Couldn't delete that chat: ${errorText(e)}`
      return false
    }
    chatChain.forget(id)
    chatLinks.set(lift(chatLinks.get(), id))
    chatProjects.put([id], null)
    parked.value = parked.value.filter((c) => c.sessionId !== id)
    if (id === current.value.sessionId) showConversation(blankConversation(projectRoot.value))
    saveMode(id, undefined)
    saveChoice(KEY_MODELS, id, undefined)
    saveChoice(KEY_EFFORTS, id, undefined)
    scopedThemes.forget('chat', id)
    pluginPlaces.forget('chat', id)
    useLayout().chatForgotten(id)
    await refreshChats()
    return true
  }

  /**
   * A saved Claude chat goes on in another folder. One on screen is opened there, which asks
   * first about unsaved edits and running terminals, as opening any chat elsewhere does.
   */
  async function moveChatToFolder(id: string, folder: string): Promise<boolean> {
    if (!provider.value?.moveChatFolder) return false
    const conv = everyConversation().find((c) => c.sessionId === id)
    if (conv?.activeTurnId) {
      chatsError.value = 'That chat is working. Move it when it has finished.'
      return false
    }
    try {
      await provider.value.moveChatFolder(id, folder)
    } catch (e) {
      chatsError.value = `Couldn't move that chat: ${errorText(e)}`
      return false
    }
    if (conv) conv.folder = folder
    if (conv && conv === current.value && !isHere(folder)) {
      await (await import('../app/workspace')).openChatIn(folder, id)
      // Staying where you are: the chat isn't of this folder any more.
      if (!isHere(folder) && current.value === conv) showConversation(blankConversation(projectRoot.value))
    }
    await refreshChats()
    return true
  }

  async function runPendingMove(conv: Conversation) {
    const folder = conv.pendingMove
    conv.pendingMove = null
    // The turn has ended, but `activeTurnId` is already clear, so this goes through.
    if (folder && conv.sessionId && !(await moveChatToFolder(conv.sessionId, folder))) {
      push(conv, { role: 'local', text: chatsError.value, command: 'Move chat' })
    }
  }

  /** Replace the message box's text and focus it (without sending). */
  function setDraft(text: string) {
    draft.value = text
    focusRequests.value++
  }

  /** Add text to the end of the message box (a space between, unless it starts a new line) and focus it. */
  function insertDraft(text: string) {
    const t = draft.value
    draft.value = t && !/\s$/.test(t) && !/^\s/.test(text) ? `${t} ${text}` : t + text
    focusRequests.value++
  }

  /** Is this turn's chat the one on screen? False for one running behind it. */
  function isTurnOnScreen(turnId: string) {
    return conversationOf(turnId) === current.value
  }

  /** Is this a turn of one of the chats here? */
  function hasTurn(turnId: string) {
    return conversationOf(turnId) !== null
  }

  /** The mode the chat a turn belongs to is in; null if the turn isn't one of ours. */
  function turnMode(turnId: string): ChatMode | null {
    const conv = conversationOf(turnId)
    return conv ? modeOf(conv) : null
  }

  /** What to call the chat a turn belongs to: its name in the list, else how it began. */
  function turnTitle(turnId: string): string {
    const conv = conversationOf(turnId)
    if (!conv) return ''
    const listed = [...liveChats.value, ...chats.value].find((c) => c.sessionId === conv.sessionId)?.title
    const first = conv.messages.find((m) => m.role === 'user')?.text ?? ''
    return (listed || first).trim().slice(0, 80)
  }

  /** The turns going on now, in every chat. */
  function runningTurns() {
    return everyConversation().flatMap((c) => c.activeTurnId ?? [])
  }

  function onAgentEvent(listener: (e: AgentEvent) => void) {
    eventListeners.add(listener)
    return () => eventListeners.delete(listener)
  }

  const onSent = (listener: (sent: SentMessage) => void) => subscribeTo(sentListeners, listener)
  const onUsage = (listener: (chatId: string) => void) => subscribeTo(usageListeners, listener)

  /** The open chats (on screen first), with what the plugin API says about each. */
  const openChats = () =>
    everyConversation().map((conv) => ({
      conv,
      agent: agentOf(conv),
      title: () => titleOf(conv),
      onScreen: conv === current.value,
    }))
  /** An open chat by its id (default: the one on screen); undefined if it isn't open. */
  const openChatBy = (key?: string) => conversationBy(key)

  /** An open chat's context, cost and tokens (default: the one on screen). */
  function chatUsage(key?: string) {
    const conv = conversationBy(key)
    if (!conv) return null
    return {
      chatId: conv.key,
      sessionId: conv.sessionId,
      contextPercent: conv.contextPercent,
      // Copies: a plugin mustn't be able to change the chat's own figures.
      context: conv.context && { ...conv.context },
      breakdown: conv.breakdown && (JSON.parse(JSON.stringify(conv.breakdown)) as ContextBreakdown),
      costUsd: conv.used.costUsd,
      turns: conv.used.turns,
      tokens: conv.used.tokens && { ...conv.used.tokens },
      compactions: conv.used.compactions,
      compacting: conv.compacting,
      compactsAt: agentOf(conv) === 'claude' ? prefs.autoCompactWindow.get() || null : null,
    }
  }

  /** The tool calls of a turn still running, and one of them by its id. */
  const runningTools = (turnId: string) =>
    conversationOf(turnId)?.messages.flatMap((m) => (m.turnId === turnId && m.tool?.status === 'running' ? [m.tool] : [])) ?? []
  const runningTool = (turnId: string, toolUseId: string) => runningTools(turnId).find((t) => t.id === toolUseId)

  function onFileEvent(listener: (e: FileEvent) => void) {
    fileListeners.add(listener)
    return () => fileListeners.delete(listener)
  }

  function setPluginRequestHandler(handler: PluginRequestHandler) {
    pluginRequestHandler = handler
  }

  // Lets list_panels and change_layout name another chat (app/panels.ts).
  setChatNames({
    find: (name) => {
      const open = everyConversation().find((c) => c.key === name || c.sessionId === name)
      if (open) return { key: open.key, sessionId: open.sessionId ?? null }
      const saved = chats.value.find((c) => c.sessionId === name)
      return saved ? { key: '', sessionId: saved.sessionId } : undefined
    },
    title: (ref) => (ref.sessionId ? ([...liveChats.value, ...chats.value].find((c) => c.sessionId === ref.sessionId)?.title || 'untitled chat') : 'a new chat'),
  })

  /** Start a fresh chat. One that is running keeps going in the background. */
  function newChat() {
    showConversation(blankConversation(projectRoot.value))
  }

  /**
   * Switch the folder the agent works in. Conversations don't carry across folders.
   * Everything changes before the first `await`, so a second call for the same folder
   * (the app's folder watcher and `openChatIn` can both make one) sees it done and returns.
   */
  async function setProject(root: string | null) {
    if (root === projectRoot.value) return
    // Chats still running in the old folder carry on in the background: only the chat on
    // screen changes. (Their edits are held until their folder is open again.)
    showConversation(blankConversation(root))
    projectRoot.value = root
    draftRefs.value = []
    chatsGeneration++
    if (!allFolders.value) chats.value = [] // the all-folders list stays the same
    projectChats.value = []
    chatsError.value = ''
    releaseHeldFileEvents()
    await refreshChats()
  }

  async function restart() {
    connection.value = 'connecting'
    cli.value = null
    auth.value = null
    try {
      await provider.value?.restart()
    } catch (e) {
      handle({ type: 'disconnected', reason: String(e) })
    }
  }

  async function recheck() {
    cli.value = null
    await provider.value?.refreshStatus()
  }

  /** The agent, for the account page. */
  const agentProvider = () => provider.value
  /** Some chat, on screen or not, has a turn running. */
  const anyRunning = computed(() => [current.value, ...parked.value].some((c) => c.activeTurnId !== null))

  return {
    onSent, onUsage, openChats, openChatBy, chatUsage, runningTools, runningTool,
    agentProvider, anyRunning,
    grants, revokeGrant, currentChat, currentRef, turnChat, agentUsage, forgetAgentUsage,
    agentId, agentLabel, features, forgetModels, agents, loadAgents, canChangeAgent, setAgent, defaultAgent, setDefaultAgent, chatModels, localServer, setLocalServer,
    connection, disconnectReason, cli, auth, messages, sessionId, contextPercent, activeTurnId, turnStartedAt, log, projectRoot, draft, draftRefs, focusRequests,
    models, model, effort, modelOption, effortLevels, effectiveEffort, draftAttachments, attachError, chats, chatsError, openingChat, switchingToChat,
    allFolders, isHere, lastChat,
    blocker, busy, backgroundTasks, onlyBackground, canSend, pendingPermissions, streamingId, activity,
    connect, send, stop, respondToPermission, addRef, removeRef, onFileEvent, newChat, setProject, restart, recheck,
    mode, defaultMode, autoAvailable, setMode,
    setModel, setEffort, defaultModel, defaultEffort, defaultModelOption, defaultEffortLevels, setDefaultModel, setDefaultEffort, addAttachments, putAttachment, removeAttachment, refreshChats, setAllFolders, openChat, renameChat, deleteChat, moveChatToFolder,
    activityKind, activityTool, setDraft, insertDraft, isTurnOnScreen, hasTurn, turnMode, turnTitle, runningTurns, onAgentEvent, setPluginRequestHandler,
    liveStatus, liveChats, projectChats, exportSavedChat, exportSavedProject, currentProject, openProject, moveToProject, stopChat, startedChat, startScheduled, scheduledRunning, scheduledCount, scheduledSession, reveal, moveChat, setWorktreeMaker, draftChoices, applyDraftChoices, busyIn, tierModels, setTierModel, startModelFor, modelsOf, loadModels,
    branching, branchAt, agent, activityDetail, tasks, askingTasks, taskGroups, taskSources, onTaskStep, sendToTask, sendToChat, stopTaskFor, handOff, isKept, toggleKept, loadSavedTasks, openAsChat, backgroundTool, stepsOf, todos, chatCostUsd, queue, sendQueuedNow, unqueue, dropQueued, clearQueue, addLocal, askSide, usage, claudeCommands, stopTask,
  }
})
