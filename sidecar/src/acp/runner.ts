// The running turns of the ACP agents: what main.ts calls for any chat that isn't Claude's.

import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { AGENT_COMMANDS, AGENT_LABELS, type AgentInfo } from '../../../shared/agents'
import type { Artifact, Attachment, BlockNote, ChatMode, HistoryItem, ModelOption, PermissionDecision, SharedAccess, SidecarEvent } from '../../../shared/protocol'
import { BROWSER_TOOL_NAMES } from '../browserTools'
import { configDir } from '../configDir'
import { dataPrompt, dataTools, sharedAccess } from '../dataTools'
import { chatProjectIndex, memoryIndex } from '../memory/store'
import { LEFT_CHAT_PROJECT, checkChatProject, checkProjectIndex, chatProjectPrompt } from '../chatProject'
import type { ChatProjectContext } from '../../../shared/chatProject'
import { OutsideFlag, messageReadsOutside } from '../outsideContent'
import { Grants, grantableFolder } from '../grants'
import { BASIC_TOOLS_PROMPT, pluginPrompt, pluginTools, type PluginReport } from '../pluginTools'
import { AppRequests, gateTinkrTool } from '../tinkrGate'
import { accountDeps, logOutAgent, readAgentAccount, readAgentUsage, resetAgentLimits } from './account'
import { AGENT_BLOCKS_PROMPT, pluginBlocksPrompt, replyStylePrompt } from '../replyBlocks'
import { ACP_AGENTS, installCommand, realEnv, spawnAgent, type AcpAgentId, type Env } from './agents'
import { ChatStore, titleFrom, type StoredChat } from './chatStore'
import { agentEnv, readModels } from './models'
import { startTinkrServer } from './tinkrServer'
import { previewsOf } from './promptBlocks'
import { startAcpTurn } from './turn'

/** Given to an agent ahead of a new chat's first message, and again when they change. */
export const INSTRUCTIONS = `You are running inside Tinkr, a desktop app with a chat beside a code editor. The user reads your replies in its chat panel, as Markdown.
Your tools from Tinkr are the ones of the MCP server "tinkr".
The user is asked before you change a file or run a command. If they say no, don't try to get the same thing done another way.`

/** The tools offered when there's no plugins folder: help, data, showing things and the browser. */
const BASIC_TOOLS = new Set<string>(['tinkr_help', 'card_help', 'reload_card', 'query_data', 'show', 'run_command', ...BROWSER_TOOL_NAMES])

export function instructionsFor(pluginsDir: string | undefined, blocks: BlockNote[] | undefined, shared?: SharedAccess, chatProject?: ChatProjectContext, replyStyle?: unknown) {
  return [
    INSTRUCTIONS,
    pluginsDir ? pluginPrompt(pluginsDir) : BASIC_TOOLS_PROMPT,
    dataPrompt(sharedAccess(shared), chatProject),
    AGENT_BLOCKS_PROMPT,
    pluginBlocksPrompt(blocks),
    replyStylePrompt(replyStyle),
    // Part of what's compared, so a changed About, name, file list or membership sends everything again.
    chatProjectPrompt(chatProject),
  ]
    .filter(Boolean)
    .join('\n')
}

/** The chat-project fields of a stored chat after a turn: what was told now, else what was before. */
function chatProjectRecord(c: StoredChat | null | undefined, project: { told?: string | null; memoryTold?: string }) {
  const told = project.told !== undefined ? project.told : c?.chatProjectTold
  const memoryTold = project.memoryTold ?? c?.chatProjectMemoryTold
  return { ...(told ? { chatProjectTold: told } : {}), ...(memoryTold ? { chatProjectMemoryTold: memoryTold } : {}) }
}

export const listAgents = (env: Env = realEnv()): AgentInfo[] =>
  Object.values(ACP_AGENTS).map((a) => ({ id: a.id, installed: a.command(env) !== null, install: installCommand(a, env.platform), signIn: a.signIn }))

export interface SendToAgent {
  turnId: string
  agent: AcpAgentId
  sessionId: string | null
  text: string
  /** Files sent with the message. */
  attachments?: Attachment[]
  cwd?: string
  model?: string
  effort?: string
  /** For OpenCode: a model server to offer as "local". */
  localServer?: string
  /** Reply blocks plugins added. */
  blocks?: BlockNote[]
  /** How the user likes replies laid out. */
  replyStyle?: unknown
  /** Tinkr's plugins folder; with it, the agent gets Tinkr's plugin tools. */
  pluginsDir?: string
  /** "bypass" = ask about nothing; otherwise the agent's manual mode. */
  mode?: ChatMode
  /** Which of Tinkr's shared data the agent may use; omitted = neither. */
  shared?: SharedAccess
  /** The chat project the chat is in, as the request gave it: checked here (`checkChatProject`). */
  chatProject?: unknown
  /** Every chat project's name and chats, as given: checked here (`checkProjectIndex`). */
  chatProjects?: unknown
}

export class AcpRunner {
  private turns = new Map<string, ReturnType<typeof startAcpTurn>>()
  /** Permission requests waiting, by id: the turn each belongs to. */
  private asking = new Map<string, string>()
  /** The turns in "Bypass permissions". */
  private bypassing = new Set<string>()
  private autos = new Set<string>()
  /** Messages handed to running turns, by id, until they go (the chat's saved copy gets them then). */
  private handed = new Map<string, { text: string; attachments: Attachment[] }>()
  /** Calls to Tinkr's tools: what the app is asked, and the approvals they run on. */
  private app: AppRequests

  constructor(
    private emit: (e: SidecarEvent) => void,
    private env: Env = realEnv(),
    private spawn = spawnAgent,
    readonly chats = new ChatStore(),
    /** What the user allowed "for this chat", shared with Claude. */
    readonly grants = new Grants((sessionId, grants) => this.emit({ type: 'grants', sessionId, grants })),
  ) {
    this.app = new AppRequests(emit, 'h')
  }

  private models = new Map<string, Promise<ModelOption[]>>()
  /** Saves a finished turn is still waiting on. */
  private finishing = new Set<Promise<void>>()
  /** Turns being set up, which an abort must still reach. */
  private starting = new Map<string, boolean>()

  /** An agent's models, asked once while the sidecar runs (a failure is asked again). */
  listModels(id: AcpAgentId, localServer?: string) {
    const key = `${id} ${localServer ?? ''}`
    let list = this.models.get(key)
    if (!list) {
      list = readModels(ACP_AGENTS[id], this.env, this.spawn, localServer)
      this.models.set(key, list)
      // Nothing offered may mean not signed in yet, so it's asked again next time.
      list.then(
        (found) => found.length || this.models.delete(key),
        () => this.models.delete(key),
      )
    }
    return list
  }

  private accounts = () => accountDeps(this.env, this.spawn)

  account(id: AcpAgentId) {
    return readAgentAccount(id, this.accounts())
  }

  usage(id: AcpAgentId) {
    return readAgentUsage(id, this.accounts())
  }

  reset(id: AcpAgentId, key: string) {
    return resetAgentLimits(id, key, this.accounts())
  }

  async logOut(id: AcpAgentId) {
    await logOutAgent(id, this.accounts())
    this.models.clear() // the next account may be offered others
  }

  async send({ turnId, agent: id, sessionId, text, attachments = [], cwd: folder, model, effort, localServer, blocks, replyStyle, pluginsDir, mode, shared: switches, chatProject: givenProject, chatProjects: givenIndex }: SendToAgent) {
    const cwd = folder ?? homedir()
    const shared = sharedAccess(switches)
    const chatProject = checkChatProject(givenProject)
    const projects = checkProjectIndex(givenIndex)
    const config = configDir(pluginsDir)
    const agent = ACP_AGENTS[id]
    const fail = (message: string) => this.emit({ type: 'turnFinished', turnId, sessionId, outcome: 'error', durationMs: 0, message })
    const label = AGENT_LABELS[id]
    if (!agent) return fail('Tinkr doesn\'t know that agent.')
    // An agent whose refusals aren't known to hold must not run as if they did.
    if (!agent.asksBeforeChanging) return fail(`${label} can't be used: it hasn't been seen to ask before changing things.`)
    let server: ReturnType<typeof startTinkrServer> | undefined
    this.mark(turnId, mode)
    // Codex and Grok have a reviewer of their own. Codex's runs inside the chat's folder
    // without asking, so it's only used where that folder couldn't hold Tinkr's settings.
    const nativeAuto = id === 'grok' || (id === 'codex' && !!grantableFolder(folder ?? null))
    try {
      const command = agent.command(this.env)
      if (!command) return fail(`${label} isn't installed. Install it with: ${installCommand(agent, this.env.platform)}`)
      agent.prepare?.(this.env)
      this.starting.set(turnId, false)
      const env = await agentEnv(agent, localServer)
      if (this.starting.get(turnId)) return this.emit({ type: 'turnFinished', turnId, sessionId, outcome: 'aborted', durationMs: 0 })
      let session = sessionId
      /** Set once the turn has started; Tinkr's tools show their cards through it. */
      let turn: ReturnType<typeof startAcpTurn> | undefined
      let shows = 0
      const show = (artifact: Artifact) => turn?.show({ ...artifact, id: `${turnId}-s${++shows}` })
      const stored = sessionId ? await this.chats.read(sessionId) : null
      // A new chat has read nothing yet; a resumed one needs a clear "false" on record.
      const flag = new OutsideFlag(!!sessionId && stored?.outside !== false)
      if (messageReadsOutside(text, attachments.length, folder)) flag.mark()
      /** True whenever Tinkr can't see everything this agent reads. */
      const outside = () => !agent.reportsAllTools || (turn ? turn.outsideNow() : flag.value)
      const tools = [
        ...pluginTools(
          (ask, timeoutMs) => this.app.ask(turnId, ask, timeoutMs),
          { roots: { project: folder, pluginsDir, ...(chatProject?.home ? { chatFolder: chatProject.home, chatFolderWritable: () => mode !== 'plan' } : {}) }, show, sending: (data) => turn?.sending(data) },
          { take: (approval) => this.app.approvals.takeCall(turnId, approval) },
          { take: (approval, tool) => this.app.approvals.takePage(turnId, approval, tool) },
          { take: (approval) => this.app.approvals.takeTask(turnId, approval) },
          { take: (approval) => this.app.approvals.takeQuery(turnId, approval) },
          { take: (approval) => this.app.approvals.takeShow(turnId, approval) },
        ).filter((t) => pluginsDir || BASIC_TOOLS.has(t.name)),
        // Not held to the basic set: they don't need a plugins folder.
        ...dataTools(
          { agent: id, ...(folder ? { project: folder } : {}), ...(chatProject ? { chatProject } : {}), projects, configDir: config, session: () => session, outside, show, approvals: { take: (approval, tool) => this.app.approvals.takeData(turnId, approval, tool) } },
          shared,
        ),
      ]
      server = startTinkrServer(tools, async (name, toolInput, gaveUp) => {
        const running = this.turns.get(turnId)
        if (!running) return { refused: 'Not run: the turn is over.' }
        const gated = await gateTinkrTool(`mcp__tinkr__${name}`, toolInput, {
          turnId,
          who: agent.label,
          askApp: (ask, timeoutMs) => this.app.ask(turnId, ask, timeoutMs),
          askUser: async (card) => (await running.ask(card, gaveUp)) ?? 'cancelled',
          approvals: this.app.approvals,
          grants: this.grants,
          session: () => session,
          project: folder,
          pluginsDir,
          ...(chatProject?.home ? { chatFolder: chatProject.home } : {}),
          planning: false,
          bypass: this.bypassing.has(turnId),
          auto: this.autos.has(turnId),
          data: { shared, configDir: config, outside, seesAll: agent.reportsAllTools, projects, ...(chatProject ? { chatProject } : {}) },
        })
        // Stopped while the user was deciding: nothing runs.
        return this.turns.get(turnId) === running ? gated : { stopped: true as const }
      })
      // Instructions go with a new chat's first message, and again with the next one when
      // they've changed (a plugin added a reply block, say). Not ahead of a command.
      const instructions = instructionsFor(pluginsDir, blocks, shared, chatProject, replyStyle)
      const told = createHash('sha1').update(instructions).digest('hex')
      const isCommand = /^\s*\//.test(text)
      const telling = stored?.told === told || isCommand ? undefined : instructions
      // The agent keeps what it was told before: if that was about another chat project (or
      // one it has left), say so ahead of the new instructions.
      const left = telling && stored?.chatProjectTold && stored.chatProjectTold !== chatProject?.id ? LEFT_CHAT_PROJECT : ''
      // The memory index goes once per chat, and isn't part of what's compared: saving a
      // memory mustn't send everything again.
      const indexing = shared.memory && !stored?.memoryTold && !isCommand
      const index = indexing ? await memoryIndex(config, folder).catch(() => '') : ''
      // The chat project's goes once per chat and project.
      const projectIndexing = shared.memory && !!chatProject && stored?.chatProjectMemoryTold !== chatProject.id && !isCommand
      const projectIndex = projectIndexing ? await chatProjectIndex(config, chatProject!.id).catch(() => '') : ''
      // What the chat is marked as when saved: as read, or, unseen, as outside.
      const record = this.recorder(id, folder ?? null, text, attachments, telling ? told : undefined, indexing, () => flag.value || !agent.reportsAllTools, {
        ...(telling ? { told: chatProject?.id ?? null } : {}),
        ...(projectIndexing ? { memoryTold: chatProject!.id } : {}),
      })
      // Stopped while the chat and its memories were being read: don't start the agent.
      if (this.starting.get(turnId)) {
        server.stop()
        return this.emit({ type: 'turnFinished', turnId, sessionId, outcome: 'aborted', durationMs: 0 })
      }
      turn = startAcpTurn(
        // Never a mode of the agent's but manual, or its own auto (`nativeAuto`). Bypass,
        // and Auto for the others, are Tinkr answering.
        { turnId, sessionId, text, attachments, cwd, model, effort, mode: 'default', bypass: () => this.bypassing.has(turnId), auto: () => this.autos.has(turnId), nativeAuto, folder: folder ?? null, agent: id, grants: this.grants, pluginsDir, tinkrTools: tools.map((t) => t.name), outside: flag, instructions: [left, telling, index, projectIndex].filter(Boolean).join('\n\n') || undefined, mcpServers: [server.entry], grokHooks: agent.grokHooks, commands: AGENT_COMMANDS[id].filter((c) => !c.asPrompt).map((c) => c.name),
          prompts: Object.fromEntries(AGENT_COMMANDS[id].flatMap((c) => (c.asPrompt ? [[c.name, c.asPrompt]] : []))) },
        this.spawn(command, cwd, env),
        (e) => {
          if (e.type === 'turnStarted') session = e.sessionId
          const saved = record(e)
          if (e.type === 'permissionRequest') this.asking.set(e.requestId, turnId)
          if (e.type === 'turnFinished' && e.outcome === 'error' && /auth|sign.?in|log.?in|credential|401/i.test(e.message ?? ''))
            e = { ...e, message: `${e.message}\nSign in with: ${agent.signIn}` }
          // The end is reported once the chat is written: reopening or quitting right
          // after must find the whole turn.
          if (e.type === 'turnFinished' && saved) {
            const finished = e
            this.finishing.add(saved)
            void saved.then(() => {
              this.emit(finished)
              this.finishing.delete(saved)
            })
          } else this.emit(e)
        },
      )
      this.turns.set(turnId, turn)
      const mcp = server
      void turn.done.finally(() => {
        mcp.stop()
        this.app.cancel(turnId)
        this.turns.delete(turnId)
        this.mark(turnId)
        for (const [requestId, owner] of this.asking) if (owner === turnId) this.asking.delete(requestId)
      })
    } catch (e) {
      server?.stop()
      fail(`${label} couldn't be started: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      this.starting.delete(turnId)
    }
  }

  /** Keep a turn in the chat's saved copy: on its start (so it's listed) and its end. */
  private recorder(
    agent: AcpAgentId,
    folder: string | null,
    prompt: string,
    sent: readonly Attachment[],
    told: string | undefined,
    memoryTold: boolean,
    outside: () => boolean,
    /** What was told about the chat project: `told` is its id (null = none) when the instructions went; `memoryTold` the id whose index went. */
    project: { told?: string | null; memoryTold?: string } = {},
  ) {
    const items: HistoryItem[] = [{ kind: 'user', text: prompt, attachments: previewsOf(sent) }]
    let sessionId: string | null = null
    let before: HistoryItem[] | null = null
    /** Until the turn has ended the chat is saved as outside, in case it never does. */
    const save = (ended = false) => {
      const id = sessionId
      if (!id) return // it never got a session, so there is nothing to continue
      return this.chats
        .update(id, (c) => {
          before ??= c?.items ?? []
          const instructed = told ?? c?.told
          return {
            sessionId: id,
            agent,
            folder: c ? c.folder : folder,
            title: c?.title ?? titleFrom(prompt),
            lastModified: Date.now(),
            items: [...before, ...items],
            ...(instructed ? { told: instructed } : {}),
            ...(memoryTold || c?.memoryTold ? { memoryTold: true } : {}),
            ...chatProjectRecord(c, project),
            // It started from what was stored, and only goes from false to true.
            outside: ended ? outside() : true,
          }
        })
        .catch((e) => this.emit({ type: 'error', message: `couldn't save the chat: ${e instanceof Error ? e.message : String(e)}` }))
    }
    const handle = (e: SidecarEvent): Promise<void> | undefined => {
      if (e.type === 'turnStarted') {
        sessionId = e.sessionId
        save()
      } else if (e.type === 'textDelta') {
        const last = items.at(-1)
        if (last?.kind === 'assistant') last.text += e.text
        else items.push({ kind: 'assistant', text: e.text })
      } else if (e.type === 'toolUse') items.push({ kind: 'tool', toolUseId: e.toolUseId, name: e.name, summary: e.summary, isError: false })
      else if (e.type === 'artifact') items.push({ kind: 'artifact', artifact: e.artifact })
      else if (e.type === 'toolResult') {
        const tool = items.find((i) => i.kind === 'tool' && i.toolUseId === e.toolUseId)
        if (tool?.kind === 'tool') tool.isError = e.isError
      } else if (e.type === 'steered') {
        // A message handed to the turn becomes a row of the chat when it goes.
        const message = this.handed.get(e.messageId)
        this.handed.delete(e.messageId)
        if (message && e.state === 'taken') items.push({ kind: 'user', text: message.text, attachments: previewsOf(message.attachments), messageId: e.messageId })
      } else if (e.type === 'turnFinished') return save(true)
      return undefined
    }
    return handle
  }

  /**
   * Give a running turn another message. It waits there and goes as the agent's next prompt
   * once the reply ends (ACP can't put it into a reply that's still going); the turn says
   * `steered` when it goes. A turn that takes no more hands it back, and the app sends it
   * as a turn of its own.
   */
  /** Is this one of this runner's turns (as against Claude's)? Turns being set up count. */
  has(turnId: string) {
    return this.turns.has(turnId) || this.starting.has(turnId)
  }

  steer(turnId: string, messageId: string, text: string, attachments: Attachment[] = []) {
    const turn = this.turns.get(turnId)
    if (!turn?.steer(messageId, text, attachments)) return this.emit({ type: 'steered', turnId, messageId, state: 'returned' })
    this.handed.set(messageId, { text, attachments })
  }

  unsteer(turnId: string, messageId: string) {
    if (this.turns.get(turnId)?.unsteer(messageId)) this.handed.delete(messageId)
  }

  abort(turnId: string) {
    if (this.starting.has(turnId)) this.starting.set(turnId, true)
    this.turns.get(turnId)?.abort()
    this.app.cancel(turnId)
  }

  private mark(turnId: string, mode?: ChatMode) {
    this.bypassing.delete(turnId)
    this.autos.delete(turnId)
    if (mode === 'bypass') this.bypassing.add(turnId)
    if (mode === 'auto') this.autos.add(turnId)
  }

  /** The user switched modes while a turn was running. */
  /** Stop one sub-agent of another agent's turn; false if the turn isn't one of these. */
  stopTask(turnId: string, taskId: string) {
    const turn = this.turns.get(turnId)
    turn?.stopTask(taskId)
    return !!turn
  }

  setMode(turnId: string, mode: ChatMode) {
    if (!this.turns.has(turnId) && !this.starting.has(turnId)) return
    this.mark(turnId, mode)
    this.turns.get(turnId)?.modeChanged()
  }

  respond(requestId: string, decision: PermissionDecision) {
    const turnId = this.asking.get(requestId)
    if (!turnId) return
    this.asking.delete(requestId)
    this.turns.get(turnId)?.respond(requestId, decision)
  }

  revokeGrant(sessionId: string, grantId?: string) {
    this.grants.revoke(sessionId, grantId)
  }

  answerApp(requestId: string, report: PluginReport) {
    this.app.answer(requestId, report)
  }

  async closeAll() {
    const all = [...this.turns.values()]
    for (const turn of all) turn.abort()
    await Promise.allSettled(all.map((t) => t.done))
    await Promise.allSettled([...this.finishing])
  }
}
