// Whether a call to one of Tinkr's own tools may run, and passing it to the app. One copy
// for every agent: Claude reaches it from its permission check (agent.ts), the others from
// Tinkr's server (acp/tinkrServer.ts). What each tool needs asking about is `decide`
// (tools.ts); the tools themselves are `pluginTools` (pluginTools.ts).

import { randomUUID } from 'node:crypto'
import { GUARDED_SETTINGS, type AppChange, type PermissionDecision, type PluginAsk, type PluginToolCheck, type SidecarEvent } from '../../shared/protocol'
import { browserToolName, gateBrowser, type BrowserAsk, type BrowserToolName } from './browserTools'
import { gateDataTool, visible, type DataAccess } from './dataGate'
import { DATA_TOOLS } from './dataNames'
import type { DataAsk, DataToolName } from './dataTypes'
import type { Grants } from './grants'
import { CALL_PLUGIN_TOOL, CHANGE_CHAT_TOOL, CHANGE_PROJECT_TOOL, CHANGE_SCHEDULE_TOOL, DELETE_CHAT_TOOL, EXPORT_TOOL, OPEN_FILE_TOOL, LAYOUT_TOOL, MESSAGE_CHAT_TOOL, MOVE_CHAT_TOOL, POINTER_TOOL, READ_TASK_TOOL, RECORD_TOOL,QUERY_DATA_TOOL, RENAME_CHAT_TOOL, RUN_COMMAND_TOOL, SCREENSHOT_TOOL, SHOW_TOOL, START_CHAT_TOOL, HAND_OFF_TOOL, type PluginReport } from './pluginTools'
import { basename } from 'node:path'
import { shownOutside } from './artifacts'
import { chatsToStart } from '../../shared/startChat'
import { gatedFrom, gatedSource } from '../../shared/data/sources'
import { RISKY_PROJECT_OPS, type ProjectOp } from '../../shared/chatProject'
import { RISKY_SCHEDULE_OPS, type ScheduleOp } from '../../shared/scheduleTool'
import { CHANGE_TOOLS } from './pluginTools'
import { decide, describeChange, describePluginCall } from './tools'

/** How long the app has to check a plugin tool call before it's given up. */
const CHECK_TIMEOUT_MS = 30_000

/** The calls the user's answer let through, each usable once. */
export class ToolApprovals {
  private pages = new Map<string, { turnId: string; tool: BrowserToolName; ask: BrowserAsk }>()
  private calls = new Map<string, { turnId: string; check: PluginToolCheck; agentId?: string }>()
  private asks = new Map<string, { turnId: string; ask: DataAsk }>()
  private tasks = new Map<string, { turnId: string; id: string }>()
  private queries = new Map<string, { turnId: string; query: string }>()
  private shows = new Map<string, { turnId: string; path: string }>()
  /** Calls to plugin tools running now, to cancel when their turn is stopped. */
  private running = new Map<string, string>()

  page(turnId: string, tool: BrowserToolName, ask: BrowserAsk) {
    const approval = randomUUID()
    this.pages.set(approval, { turnId, tool, ask })
    return approval
  }

  call(turnId: string, check: PluginToolCheck, agentId?: string) {
    const approval = randomUUID()
    this.calls.set(approval, { turnId, check, ...(agentId ? { agentId } : {}) })
    return approval
  }

  /** A shared-memory or past-chat call as the data gate checked it. */
  data(turnId: string, ask: DataAsk) {
    const approval = randomUUID()
    this.asks.set(approval, { turnId, ask })
    return approval
  }

  /** Use up the approval of a data call, for the turn and tool it was given for. */
  takeData(turnId: string, approval: string, tool: DataToolName) {
    const held = this.asks.get(approval)
    if (!held || held.turnId !== turnId || held.ask.tool !== tool) return undefined
    this.asks.delete(approval)
    return held.ask
  }

  /** A task that read_task may read, as checked. */
  task(turnId: string, id: string) {
    const approval = randomUUID()
    this.tasks.set(approval, { turnId, id })
    return approval
  }

  takeTask(turnId: string, approval: string) {
    const held = this.tasks.get(approval)
    if (!held || held.turnId !== turnId) return undefined
    this.tasks.delete(approval)
    return held.id
  }

  /** A `query_data` call on a database or a plugin's source, as the user was shown it. */
  query(turnId: string, query: string) {
    const approval = randomUUID()
    this.queries.set(approval, { turnId, query })
    return approval
  }

  takeQuery(turnId: string, approval: string) {
    const held = this.queries.get(approval)
    if (!held || held.turnId !== turnId) return undefined
    this.queries.delete(approval)
    return held.query
  }

  /** A picture or sound outside the project that `show` may show, as the user was told its real path. */
  show(turnId: string, path: string) {
    const approval = randomUUID()
    this.shows.set(approval, { turnId, path })
    return approval
  }

  takeShow(turnId: string, approval: string) {
    const held = this.shows.get(approval)
    if (!held || held.turnId !== turnId) return undefined
    this.shows.delete(approval)
    return held.path
  }

  /** Use up the approval of a browser call, for the tool it was given for. */
  takePage(turnId: string, approval: string, tool: BrowserToolName) {
    const page = this.pages.get(approval)
    if (!page || page.turnId !== turnId || page.tool !== tool) return undefined
    this.pages.delete(approval)
    return page.ask
  }

  /** Use up the approval of a call to a plugin's tool. */
  takeCall(turnId: string, approval: string) {
    const call = this.calls.get(approval)
    if (!call || call.turnId !== turnId) return undefined
    this.calls.delete(approval)
    this.running.set(approval, turnId)
    return { check: call.check, agentId: call.agentId, callId: approval, done: () => void this.running.delete(approval) }
  }

  /** The turn is over: drop what it never used, and give back the calls still running. */
  forget(turnId: string): string[] {
    for (const [approval, call] of this.calls) if (call.turnId === turnId) this.calls.delete(approval)
    for (const [approval, page] of this.pages) if (page.turnId === turnId) this.pages.delete(approval)
    for (const [approval, held] of this.asks) if (held.turnId === turnId) this.asks.delete(approval)
    for (const [approval, held] of this.tasks) if (held.turnId === turnId) this.tasks.delete(approval)
    for (const [approval, held] of this.queries) if (held.turnId === turnId) this.queries.delete(approval)
    for (const [approval, held] of this.shows) if (held.turnId === turnId) this.shows.delete(approval)
    const running = [...this.running].filter(([, turn]) => turn === turnId).map(([callId]) => callId)
    for (const callId of running) this.running.delete(callId)
    return running
  }
}

/** Requests to the app on behalf of a tool, and the app's answers. */
export class AppRequests {
  readonly approvals = new ToolApprovals()
  private waiting = new Map<string, { turnId: string; resolve: (report: PluginReport) => void }>()
  private next = 0

  /** `mark` keeps the ids of two agents' requests apart. */
  constructor(
    private emit: (event: SidecarEvent) => void,
    private mark = 'g',
  ) {}

  /**
   * Pass a call to one of Tinkr's tools to the app and wait for its report. No time limit
   * unless one is given: loading a new plugin waits for the user to answer a dialog.
   * Plugin tools get one, so a stuck window can't stall the chat.
   */
  async ask(turnId: string, ask: PluginAsk, timeoutMs?: number): Promise<PluginReport> {
    const requestId = `${turnId}-${this.mark}${++this.next}`
    let timer: ReturnType<typeof setTimeout> | undefined
    const report = await new Promise<PluginReport>((resolve) => {
      this.waiting.set(requestId, { turnId, resolve })
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => resolve({ text: "Tinkr didn't answer in time. A plugin may have frozen the window.", isError: true }), timeoutMs)
      }
      this.emit({ type: 'pluginRequest', turnId, requestId, ...ask })
    })
    clearTimeout(timer)
    this.waiting.delete(requestId)
    return report
  }

  answer(requestId: string, report: PluginReport) {
    this.waiting.get(requestId)?.resolve(report)
  }

  /** The turn is over or being stopped: nothing it's waiting for matters any more. */
  cancel(turnId: string) {
    for (const p of this.waiting.values()) if (p.turnId === turnId) p.resolve({ text: 'The user stopped this turn.', isError: true })
    // Tell the app to give up on plugin tools this turn is running. Nothing waits for it.
    for (const callId of this.approvals.forget(turnId)) {
      this.emit({ type: 'pluginRequest', turnId, requestId: `${turnId}-${this.mark}${++this.next}`, action: 'cancelPluginTool', callId })
    }
  }
}

/** What asking about a tool needs, from whichever agent's turn the call is in. */
export interface ToolGate {
  turnId: string
  /** The sub-agent making the call, as its task's id. */
  agentId?: string
  /** The agent's name, for its cursor in the Browser panel. */
  who: string
  askApp(ask: PluginAsk, timeoutMs?: number): Promise<PluginReport>
  /** Put a permission card up in the chat. */
  askUser(card: { toolName: string; summary: string; detail: string; appChange: AppChange }): Promise<PermissionDecision | 'cancelled'>
  approvals: ToolApprovals
  grants: Grants
  session: () => string | null
  project?: string
  pluginsDir?: string
  /** The chat project's own folder, which `show` reads from without asking. */
  chatFolder?: string
  planning: boolean
  /** The chat is in "Bypass permissions": nothing is asked, except `keepsAsking`. */
  bypass?: boolean
  /** The chat is in Auto: ordinary changes aren't asked about, as for Claude. */
  auto?: boolean
  /** The shared-memory and past-chat tools: the user's switches and what they're judged by. */
  data?: DataAccess
}

/**
 * Asked about even in bypass: Tinkr's own guarded settings, which decide what later chats
 * and plugins may do, so a change would outlast the chat the user turned bypass on for.
 * And a script for a web page, which can do anything there as the signed-in user (until
 * scripts on that site are allowed for the chat). And a
 * slash command, which acts as the user's own typing. And deleting a chat, which can't be undone.
 */
const keepsAsking = (toolName: string, input: Record<string, unknown>) =>
  toolName === 'mcp__tinkr__browser_js' || toolName === RUN_COMMAND_TOOL || toolName === DELETE_CHAT_TOOL || (toolName === CHANGE_PROJECT_TOOL && RISKY_PROJECT_OPS.includes(input.op as ProjectOp)) || (toolName === CHANGE_SCHEDULE_TOOL && RISKY_SCHEDULE_OPS.includes(input.op as ScheduleOp)) || (toolName === SET_SETTING && typeof input.plugin !== 'string' && GUARDED_SETTINGS.includes(String(input.key)))

/** `input` is what the tool is to be run with, which may not be what the agent sent. */
export type Gated = { input: Record<string, unknown> } | { refused: string } | { stopped: true }

const DECLINED = 'The user declined this in Tinkr.'
const SET_SETTING = 'mcp__tinkr__change_setting'
const AFTER_REPLY = "Not part of what you approved: this is asked after a helper's reply, not a message from you."
const DO_HERE = 'The user wants this done here instead. Do not start another chat for it: do the work yourself in this chat.'

/**
 * A change to a setting, the layout or whether a plugin is on, or a picture of the window.
 * Pictures, recordings, layout changes, pointer moves and setting changes are each allowed
 * "for this chat" on their own; a guarded change is asked about every time.
 */
async function gateChange(toolName: string, input: Record<string, unknown>, gate: ToolGate, afterReply = false, shown?: string): Promise<Gated> {
  const described = await describeChange(toolName, input, gate.pluginsDir)
  // `shown`: what the app says it is about (a chat's title, not the id the agent gave).
  const line = shown ?? described.line
  // A chat asked for after a helper's reply wasn't asked for by the user just now, so
  // "for this chat" doesn't cover it, and it can't line up more.
  const appChange: AppChange = afterReply ? { ...described.appChange, followUps: undefined, note: AFTER_REPLY } : described.appChange
  const kind = toolName === SCREENSHOT_TOOL ? 'screenshot' : toolName === RECORD_TOOL ? 'recording' : toolName === LAYOUT_TOOL ? 'layout' : toolName === POINTER_TOOL ? 'pointer' : toolName === START_CHAT_TOOL ? 'startChat' : toolName === HAND_OFF_TOOL ? 'handOff' : toolName === RENAME_CHAT_TOOL ? 'renameChat' : toolName === MOVE_CHAT_TOOL ? 'moveChat' : toolName === MESSAGE_CHAT_TOOL ? 'messageChat' : toolName === DELETE_CHAT_TOOL ? 'deleteChat' : toolName === CHANGE_PROJECT_TOOL ? 'project' : toolName === CHANGE_SCHEDULE_TOOL ? 'schedule' : toolName === CHANGE_CHAT_TOOL ? 'chatChange' : toolName === OPEN_FILE_TOOL ? 'openFile' : toolName === EXPORT_TOOL ? 'export' : 'settings'
  if (gate.auto && CHANGE_TOOLS.has(toolName) && !appChange.once && !appChange.askInAuto) return { input }
  const key = `app:${kind}`
  const session = gate.session() ?? ''
  if (!appChange.once && gate.grants.has(session, key)) return { input }
  const answer = await gate.askUser({ toolName, summary: line, detail: line, appChange })
  if (answer === 'cancelled') return { stopped: true }
  if (answer === 'deny') return { refused: DECLINED }
  if (answer === 'doHere') return { refused: DO_HERE }
  if (!appChange.once && answer === 'allowForChat') {
    const labels = { screenshot: 'Take pictures of the Tinkr window', recording: 'Record the Tinkr window', layout: 'Change the panel layout', pointer: 'Move your mouse pointer', startChat: 'Start other chats' /* never offered: always asked */, handOff: 'Hand off the chat' /* never offered: always asked */, renameChat: 'Rename chats', moveChat: 'Rearrange chats', messageChat: 'Send messages to the chats it started', deleteChat: 'Delete chats' /* never offered: always asked */, project: 'Change chat projects', schedule: 'Change scheduled chats', chatChange: 'Pin chats and change their model or effort', openFile: 'Open files in the editor', export: 'Export chats and projects', settings: 'Change ordinary settings' }
    gate.grants.add(session, { kind: 'tinkr', key, label: labels[kind] })
  }
  return { input }
}

/** A chat to start. One the user already approved as a follow-up starts without a card. */
async function gateStartChat(input: Record<string, unknown>, gate: ToolGate): Promise<Gated> {
  const titles = chatsToStart(input.chats).map((c) => c.title)
  if (!titles.length) return { refused: 'Give at least one chat with a prompt.' }
  const report = await gate.askApp({ action: 'checkStartChat', titles }, CHECK_TIMEOUT_MS)
  if (report.isError) return { refused: report.text }
  if (report.start === 'planned') return { input }
  return gateChange(START_CHAT_TOOL, input, gate, report.start === 'afterReply')
}

/** A handoff the user asked for with `/handoff` or the menu goes ahead; any other is asked about. */
async function gateHandOff(input: Record<string, unknown>, gate: ToolGate): Promise<Gated> {
  const report = await gate.askApp({ action: 'checkHandOff' }, CHECK_TIMEOUT_MS)
  if (report.isError) return { refused: report.text }
  if (report.start === 'planned') return { input }
  return gateChange(HAND_OFF_TOOL, input, gate)
}

/** A change to a chat project. The app checks it first, so the user is never asked about one that can't happen, and sees what it would do. */
async function gateProject(input: Record<string, unknown>, gate: ToolGate): Promise<Gated> {
  const { chat_id, new_name, ...rest } = input
  const report = await gate.askApp({ action: 'checkProject', ...rest, chatId: typeof chat_id === 'string' ? chat_id : undefined, newName: typeof new_name === 'string' ? new_name : undefined } as PluginAsk, CHECK_TIMEOUT_MS)
  if (report.isError) return { refused: report.text }
  return gateChange(CHANGE_PROJECT_TOOL, input, gate, false, report.text)
}

/** An export, or a change to a scheduled chat or to one chat in the list: checked by the app first, which says what it would do. */
async function gateChecked(tool: string, check: 'checkSchedule' | 'checkChatChange' | 'checkExport' | 'checkLayoutChat', input: Record<string, unknown>, gate: ToolGate): Promise<Gated> {
  const { chat_id, ...rest } = input
  const report = await gate.askApp({ action: check, ...rest, chatId: typeof chat_id === 'string' ? chat_id : undefined } as PluginAsk, CHECK_TIMEOUT_MS)
  if (report.isError) return { refused: report.text }
  return gateChange(tool, input, gate, false, report.text)
}

/** A message to a chat this one started. The app checks it first, so the user is only asked about one that can go, and sees the chat's title. */
async function gateMessageChat(input: Record<string, unknown>, gate: ToolGate): Promise<Gated> {
  const report = await gate.askApp({ action: 'checkMessageChat', chatId: String(input.chat_id ?? '') }, CHECK_TIMEOUT_MS)
  if (report.isError) return { refused: report.text }
  const said = String(input.message ?? '').replace(/\s+/g, ' ').trim()
  return gateChange(MESSAGE_CHAT_TOOL, input, gate, false, `${report.text}: ${said.slice(0, 200)}${said.length > 200 ? '…' : ''}`)
}

/** A chat to delete. The app checks it first, so the user is never asked about one that can't go, and names it. */
async function gateDeleteChat(input: Record<string, unknown>, gate: ToolGate): Promise<Gated> {
  const report = await gate.askApp({ action: 'checkDeleteChat', chatId: String(input.chat_id ?? ''), nested: input.delete_nested === true }, CHECK_TIMEOUT_MS)
  if (report.isError) return { refused: report.text }
  return gateChange(DELETE_CHAT_TOOL, input, gate, false, report.text)
}

/**
 * A slash command. Checked by the app first, so the user is never asked about one that
 * can't run, then asked about every time: something the agent read could have told it to.
 */
async function gateCommand(input: Record<string, unknown>, gate: ToolGate): Promise<Gated> {
  const command = String(input.command ?? '').trim()
  const report = await gate.askApp({ action: 'checkCommand', command }, CHECK_TIMEOUT_MS)
  if (report.isError) return { refused: report.text }
  const { appChange, line } = await describeChange(RUN_COMMAND_TOOL, { command }, gate.pluginsDir)
  const answer = await gate.askUser({ toolName: RUN_COMMAND_TOOL, summary: line, detail: line, appChange })
  if (answer === 'cancelled') return { stopped: true }
  if (answer === 'deny') return { refused: DECLINED }
  return { input: { command } }
}

/**
 * read_task. The chat's own task is free. Anything else (another chat's, a plugin's, or
 * one the app can't place) is asked about every time, in every mode, bypass included.
 */
async function gateReadTask(input: Record<string, unknown>, gate: ToolGate): Promise<Gated> {
  const report = await gate.askApp({ action: 'checkTask', id: String(input.id ?? '') }, CHECK_TIMEOUT_MS)
  const task = report.task
  if (report.isError || !task) return { refused: report.text }
  if (task.own !== true) {
    const line = visible(`${task.title} (from ${task.from})`)
    const answer = await gate.askUser({
      toolName: READ_TASK_TOOL,
      summary: line,
      detail: visible([`${task.kind}: ${task.title}`, `From: ${task.from}`, `Id: ${task.id}`].join('\n')),
      appChange: {
        verb: "read a task from outside this chat",
        once: true,
        askInAuto: true,
        kept: true,
        note: "What it was asked and did is sent to this chat's model.",
      },
    })
    if (answer === 'cancelled') return { stopped: true }
    if (answer !== 'allow' && answer !== 'allowForChat') return { refused: DECLINED }
  }
  return { input: { id: task.id, approval: gate.approvals.task(gate.turnId, task.id) } }
}

/**
 * A call to a plugin's tool. The app checks it first, so the user is never asked about one
 * that can't run, and is shown exactly what will.
 */
async function gatePluginCall(input: Record<string, unknown>, gate: ToolGate): Promise<Gated> {
  const report = await gate.askApp(
    { action: 'checkPluginTool', plugin: String(input.plugin ?? ''), tool: String(input.tool ?? ''), input: input.input as Record<string, unknown> | undefined },
    CHECK_TIMEOUT_MS,
  )
  const check = report.check
  if (report.isError || !check) return { refused: report.text }
  // Before any grant: what was allowed earlier doesn't carry into planning.
  if (gate.planning && !check.readOnly) {
    return { refused: "This chat is in plan mode: only plugin tools that say they change nothing can run until the user approves your plan." }
  }
  // "For this chat" covers one tool as registered now, or all of one plugin's as loaded
  // now: a reloaded plugin is asked about again.
  const all = `plugin:${check.plugin}:${check.load}`
  const key = `tool:${check.plugin}/${check.tool}:${check.revision}`
  const session = gate.session() ?? ''
  if (!check.always && !gate.grants.has(session, key) && !gate.grants.has(session, all)) {
    const { appChange, line, detail } = describePluginCall(check)
    const answer = await gate.askUser({ toolName: CALL_PLUGIN_TOOL, summary: line, detail, appChange })
    if (answer === 'cancelled') return { stopped: true }
    if (answer === 'deny') return { refused: DECLINED }
    if (answer === 'allowForChat') gate.grants.add(session, { kind: 'tinkr', key, label: `Run "${check.tool}" from the plugin ${check.plugin}` })
    if (answer === 'allowPlugin') gate.grants.add(session, { kind: 'tinkr', key: all, label: `Run any tool from the plugin ${check.plugin}` })
  }
  const approval = gate.approvals.call(gate.turnId, check, gate.agentId)
  return { input: { plugin: check.plugin, tool: check.tool, input: check.input, approval } }
}

/**
 * query_data. A file or typed rows are free. A database or a plugin's source runs
 * something and sends the answer to the model, so it is asked about every time, in every
 * mode (bypass included), and never while planning.
 */
async function gateQuery(input: Record<string, unknown>, gate: ToolGate): Promise<Gated> {
  const query = typeof input.query === 'string' ? input.query : ''
  const from = gatedFrom(query)
  if (!from) return { input: { query } }
  if (gate.planning) return { refused: 'This chat is in plan mode: databases are not queried until the user approves your plan.' }
  const source = gatedSource(from)!
  const name = visible(source.kind === 'db' ? source.rest : from)
  const answer = await gate.askUser({
    toolName: QUERY_DATA_TOOL,
    summary: name,
    detail: visible(query),
    appChange: { verb: `query ${name}`, once: true, askInAuto: true, kept: true, note: "Results are sent to this chat's model." },
  })
  if (answer === 'cancelled') return { stopped: true }
  if (answer !== 'allow' && answer !== 'allowForChat') return { refused: DECLINED }
  return { input: { query, approval: gate.approvals.query(gate.turnId, query) } }
}

/**
 * show. A picture or sound inside the project, the plugins folder or the chat project's
 * folder is free, and so is a page. One anywhere else asks the user, who may allow it for
 * the chat, which covers every folder. Only the file shown on the card can then be shown.
 */
async function gateShow(input: Record<string, unknown>, gate: ToolGate): Promise<Gated> {
  const real = await shownOutside(input, { project: gate.project, pluginsDir: gate.pluginsDir, chatFolder: gate.chatFolder })
  if (!real) return { input }
  const key = 'app:showOutside'
  const session = gate.session() ?? ''
  if (!gate.grants.has(session, key)) {
    const answer = await gate.askUser({
      toolName: SHOW_TOOL,
      summary: real,
      detail: visible(real),
      appChange: {
        verb: `show ${visible(basename(real))} from outside the project`,
        once: false,
        askInAuto: true,
        kept: true,
        allowHint: 'Any picture or sound file, in any folder, shown in this chat. Nothing else is read.',
        note: 'The file is shown to you in the chat and kept with it. Claude does not get its contents back.',
      },
    })
    if (answer === 'cancelled') return { stopped: true }
    if (answer !== 'allow' && answer !== 'allowForChat') return { refused: DECLINED }
    if (answer === 'allowForChat') gate.grants.add(session, { kind: 'tinkr', key, label: 'Show pictures and sounds from any folder' })
  }
  return { input: { ...input, approval: gate.approvals.show(gate.turnId, real) } }
}

/** `toolName` is the full name, "mcp__tinkr__<tool>". */
export async function gateTinkrTool(toolName: string, input: Record<string, unknown>, asked: ToolGate): Promise<Gated> {
  // Judged by their own table, which knows about bypass: some are asked about even then.
  if (DATA_TOOLS.has(toolName)) return gateDataTool(toolName, input, asked)
  // Before bypass answers for the user: another chat's task is asked about even then.
  if (toolName === READ_TASK_TOOL) return gateReadTask(input, asked)
  if (toolName === QUERY_DATA_TOOL) return gateQuery(input, asked)
  // "Allow once", so nothing is remembered from an answer the user didn't give.
  const gate: ToolGate = asked.bypass && !keepsAsking(toolName, input) ? { ...asked, askUser: async () => 'allow' } : asked
  if (toolName === SHOW_TOOL) return gateShow(input, gate)
  const policy = decide(toolName, input, gate.project, gate.pluginsDir, gate.planning)
  if (policy.kind === 'allow') return { input }
  if (policy.kind === 'deny') return { refused: policy.message }
  if ('browser' in policy) {
    const name = browserToolName(toolName)
    if (!name) return { refused: 'Unknown browser tool.' }
    const gated = await gateBrowser(name, input, { ...gate, insist: asked.askUser })
    if (!('ask' in gated)) return gated
    const approval = gate.approvals.page(gate.turnId, name, gated.ask)
    // The call's inputs stay, since the tool checks them before it runs. What runs is the
    // stored ask the approval names, not these.
    return { input: { ...input, ...(gated.ask.action === 'browserOpen' ? { url: gated.ask.url } : {}), approval } }
  }
  if ('pluginCall' in policy) return gatePluginCall(input, gate)
  if (toolName === RUN_COMMAND_TOOL) return gateCommand(input, gate)
  if (toolName === START_CHAT_TOOL) return gateStartChat(input, gate)
  if (toolName === HAND_OFF_TOOL) return gateHandOff(input, gate)
  if (toolName === DELETE_CHAT_TOOL) return gateDeleteChat(input, gate)
  if (toolName === MESSAGE_CHAT_TOOL) return gateMessageChat(input, gate)
  if (toolName === CHANGE_PROJECT_TOOL) return gateProject(input, gate)
  if (toolName === CHANGE_SCHEDULE_TOOL) return gateChecked(toolName, 'checkSchedule', input, gate)
  if (toolName === CHANGE_CHAT_TOOL) return gateChecked(toolName, 'checkChatChange', input, gate)
  if (toolName === EXPORT_TOOL) return gateChecked(toolName, 'checkExport', input, gate)
  // Another chat's panels: the app says which chat it is (or that it can't be), and the user is asked each time.
  if (toolName === LAYOUT_TOOL && typeof input.chat_id === 'string' && input.chat_id) return gateChecked(toolName, 'checkLayoutChat', input, gate)
  if (policy.appChange) return gateChange(toolName, input, gate)
  return { refused: "That isn't one of Tinkr's tools." }
}
