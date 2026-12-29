// Tinkr agent sidecar: reads requests from stdin and writes events to stdout,
// one JSON object per line (see shared/protocol.ts). Human-readable logs go to stderr.

import './sqliteEntry'
import { runSqlite } from './sqlite'
import { savedTasks } from './savedTasks'
import { homedir } from 'node:os'
import { isAgentId, type AgentId } from '../../shared/agents'
import { PROTOCOL_VERSION, parseLine, type CliStatus, type SidecarEvent, type SidecarRequest } from '../../shared/protocol'
import { Login, logOut, readDetails } from './account'
import { AcpRunner, listAgents } from './acp/runner'
import { Agent, chatFolder, readAccount } from './agent'
import { defaultArtifactsDir } from './artifactStore'
import { backgroundFile, runBackground } from './background'
import { branchChat, deleteChat, listChats, loadChat, renameChat } from './history'
import { moveChatFolder } from './moveChat'
import { readCardData } from './artifactStore'
import { findCli } from './cli'
import { askSideQuestion, readCommands, readMcpStatus, readUsage } from './sessionInfo'
import { rewindFiles } from './checkpoints'
import { MIN_CLI_VERSION, SDK_VERSION } from './sdkVersion.generated'

const emit = (event: SidecarEvent) => process.stdout.write(JSON.stringify(event) + '\n')
const log = (...args: unknown[]) => console.error('[sidecar]', ...args)

let cli: CliStatus = { state: 'missing', searched: [] }
const agent = new Agent(() => (cli.state === 'ok' ? cli.path : null), emit, defaultArtifactsDir())

async function refreshStatus() {
  cli = await findCli(MIN_CLI_VERSION)
  const { auth, models } =
    cli.state === 'ok' ? await readAccount(cli.path) : { auth: { state: 'unknown', detail: 'no usable CLI' } as const, models: [] }
  emit({ type: 'status', cli, auth, models })
}

// Status checks can overlap (startup + a UI request); share one in-flight check.
let statusInFlight: Promise<void> | null = null
function status() {
  statusInFlight ??= refreshStatus().finally(() => (statusInFlight = null))
  return statusInFlight
}

/** Background runs going now, to stop them by request id. */
const runs = new Map<string, AbortController>()

const login = new Login()

/** Turns of the agents other than Claude. */
// One list of what's allowed "for this chat", whichever agent the chat is with.
const others = new AcpRunner(emit, undefined, undefined, undefined, agent.grants)

async function handle(line: string) {
  const req = parseLine<SidecarRequest>(line)
  if (!req) return emit({ type: 'error', message: `not a protocol message: ${line.slice(0, 200)}` })
  switch (req.type) {
    case 'status':
      return status()
    case 'listAgents':
      return answer(req.requestId, async () => {
        emit({ type: 'agents', requestId: req.requestId, agents: listAgents() })
      })
    case 'agentModels':
      return answer(req.requestId, async () => {
        const models = req.agent === 'claude' ? [] : await others.listModels(req.agent, req.localServer)
        emit({ type: 'agentModels', requestId: req.requestId, models })
      })
    case 'send':
      if (req.agent && req.agent !== 'claude')
        return others.send({ turnId: req.turnId, agent: req.agent, sessionId: req.resumeSessionId, text: req.text, attachments: req.attachments, cwd: req.cwd, model: req.model, effort: req.effort, localServer: req.localServer, blocks: req.blocks, replyStyle: req.replyStyle, pluginsDir: req.pluginsDir, mode: req.mode, shared: req.shared, chatProject: req.chatProject, chatProjects: req.chatProjects })
      // Make sure the CLI has been checked before the first turn.
      if (cli.state !== 'ok') await status()
      return agent.send(req.turnId, req.resumeSessionId, req.text, {
        cwd: req.cwd,
        model: req.model,
        effort: req.effort,
        attachments: req.attachments,
        pluginsDir: req.pluginsDir,
        blocks: req.blocks,
        replyStyle: req.replyStyle,
        mode: req.mode,
        autoPluginEdits: req.autoPluginEdits,
        autoCompactWindow: req.autoCompactWindow,
        subagentModel: req.subagentModel,
        messageId: req.messageId,
        resumeAt: req.resumeAt,
        shared: req.shared,
        chatProject: req.chatProject,
        chatProjects: req.chatProjects,
      })
    case 'steer':
      return others.has(req.turnId) ? others.steer(req.turnId, req.messageId, req.text, req.attachments) : agent.steer(req.turnId, req.messageId, req.text, req.attachments)
    case 'unsteer':
      return others.has(req.turnId) ? others.unsteer(req.turnId, req.messageId) : agent.unsteer(req.turnId, req.messageId)
    case 'stopTask':
      return others.stopTask(req.turnId, req.taskId) ? undefined : agent.stopTask(req.turnId, req.taskId)
    case 'messageTask':
      return agent.messageTask(req.turnId, req.taskId, req.messageId, req.from, req.text)
    case 'backgroundTask':
      return agent.backgroundTask(req.turnId, req.toolUseId)
    case 'subagents':
      return answer(req.requestId, async () => {
        emit({ type: 'subagentList', requestId: req.requestId, tasks: await savedTasks(req.sessionId, chatFolder(req.cwd)) })
      })
    case 'setMode':
      others.setMode(req.turnId, req.mode)
      return agent.setMode(req.turnId, req.mode)
    // These name a turn or a request, which only one of the two knows.
    case 'abort':
      others.abort(req.turnId)
      return agent.abort(req.turnId, req.keepBackground)
    case 'permissionResponse':
      others.respond(req.requestId, req.decision)
      return agent.respond(req.requestId, req.decision, req.answers, req.note)
    case 'pluginResponse':
      others.answerApp(req.requestId, { text: req.text, isError: req.isError, attachments: req.attachments, image: req.image, recording: req.recording, stills: req.stills, check: req.check, page: req.page, password: req.password, start: req.start, task: req.task })
      return agent.answerPluginRequest(req.requestId, { text: req.text, isError: req.isError, attachments: req.attachments, image: req.image, recording: req.recording, stills: req.stills, check: req.check, page: req.page, password: req.password, start: req.start, task: req.task })
    case 'listChats':
      return answer(req.requestId, async () => {
        const dir = req.allFolders ? null : chatFolder(req.cwd)
        // The other agents' chats are Tinkr's own copies; Claude Code keeps Claude's.
        const mine = await others.chats.list(req.allFolders ? null : (req.cwd ?? null), req.allFolders)
        const chats = [...(await listChats(dir, homedir())), ...mine].sort((a, b) => b.lastModified - a.lastModified)
        emit({ type: 'chatList', requestId: req.requestId, chats })
      })
    case 'loadChat':
      return answer(req.requestId, async () => {
        const other = await others.chats.read(req.sessionId)
        const items = other ? other.items : await loadChat(req.sessionId, chatFolder(req.cwd), req.cwd)
        emit({ type: 'chatHistory', requestId: req.requestId, items, ...(other ? { agent: other.agent } : {}) })
      })
    case 'sqliteQuery':
      return answer(req.requestId, async () => {
        emit({ type: 'sqliteResult', requestId: req.requestId, ...(await runSqlite(req)) })
      })
    case 'loadCard':
      return answer(req.requestId, async () => {
        emit({ type: 'card', requestId: req.requestId, data: await readCardData(defaultArtifactsDir(), req.sessionId, req.cardId) })
      })
    case 'renameChat':
      return answer(req.requestId, async () => {
        if (await others.chats.read(req.sessionId)) await others.chats.rename(req.sessionId, req.title)
        else await renameChat(req.sessionId, req.title, chatFolder(req.cwd))
        emit({ type: 'requestDone', requestId: req.requestId })
      })
    case 'moveChatFolder':
      return answer(req.requestId, async () => {
        if (await others.chats.read(req.sessionId)) throw new Error('only Claude chats can be moved to another folder')
        await moveChatFolder(req.sessionId, req.folder)
        emit({ type: 'requestDone', requestId: req.requestId })
      })
    case 'deleteChat':
      return answer(req.requestId, async () => {
        if (await others.chats.read(req.sessionId)) await others.chats.remove(req.sessionId)
        else await deleteChat(req.sessionId, chatFolder(req.cwd))
        emit({ type: 'requestDone', requestId: req.requestId })
      })
    case 'branchChat':
      return answer(req.requestId, async () => {
        emit({ type: 'chatBranch', requestId: req.requestId, branch: await branchChat(req.sessionId, req.messageId, req.how, chatFolder(req.cwd)) })
      })
    case 'listCommands':
      return answer(req.requestId, async () => {
        emit({ type: 'commandList', requestId: req.requestId, commands: await readCommands(usableCli(), req.cwd) })
      })
    case 'getUsage':
      return answer(req.requestId, async () => {
        emit({ type: 'usageReport', requestId: req.requestId, report: await readUsage(usableCli(), req.cwd) })
      })
    case 'rewindFiles':
      return answer(req.requestId, async () => {
        emit({ type: 'filesRewound', requestId: req.requestId, result: await rewindFiles(usableCli(), req) })
      })
    case 'mcpStatus':
      return answer(req.requestId, async () => {
        emit({ type: 'mcpStatusList', requestId: req.requestId, servers: await readMcpStatus(usableCli(), req.cwd) })
      })
    case 'sideQuestion':
      return answer(req.requestId, async () => {
        const text = await askSideQuestion(usableCli(), req)
        emit({ type: 'sideAnswer', requestId: req.requestId, text })
      })
    case 'agentAccount':
      return answer(req.requestId, async () => {
        emit({ type: 'agentAccount', requestId: req.requestId, account: await others.account(otherAgent(req.agent)) })
      })
    case 'agentUsage':
      return answer(req.requestId, async () => {
        emit({ type: 'agentUsage', requestId: req.requestId, usage: await others.usage(otherAgent(req.agent)) })
      })
    case 'agentReset':
      return answer(req.requestId, async () => {
        emit({ type: 'agentReset', requestId: req.requestId, outcome: await others.reset(otherAgent(req.agent), req.key) })
      })
    case 'revokeGrant':
      return others.revokeGrant(req.sessionId, req.grantId)
    case 'agentLogout':
      return answer(req.requestId, async () => {
        await others.logOut(otherAgent(req.agent))
        emit({ type: 'requestDone', requestId: req.requestId })
      })
    case 'account':
      return answer(req.requestId, async () => {
        if (cli.state !== 'ok') await status()
        emit({ type: 'account', requestId: req.requestId, details: await readDetails(usableCli()) })
      })
    case 'login':
      return answer(req.requestId, async () => {
        if (cli.state !== 'ok') await status()
        await login.start(req.requestId, usableCli(), req.email, (url) => emit({ type: 'loginUrl', requestId: req.requestId, url }))
        emit({ type: 'requestDone', requestId: req.requestId })
      })
    case 'loginCode':
      return login.code(req.loginId, req.code)
    case 'cancelLogin':
      return login.cancel(req.loginId)
    case 'logout':
      return answer(req.requestId, async () => {
        await logOut(usableCli())
        emit({ type: 'requestDone', requestId: req.requestId })
      })
    case 'backgroundRun': {
      // Registered before the first await, so a cancel that follows at once is heard.
      const abort = new AbortController()
      runs.set(req.requestId, abort)
      return answer(req.requestId, async () => {
        try {
          if (cli.state !== 'ok') await status()
          const outcome = await runBackground(usableCli(), req, abort)
          emit({ type: 'backgroundResult', requestId: req.requestId, outcome })
        } finally {
          runs.delete(req.requestId)
        }
      })
    }
    case 'cancelBackgroundRun':
      return runs.get(req.requestId)?.abort()
    case 'backgroundFile':
      return answer(req.requestId, async () => {
        emit({ type: 'backgroundFileResult', requestId: req.requestId, content: await backgroundFile(req) })
      })
    default:
      return emit({ type: 'error', message: `unknown request type: ${(req as { type: string }).type}` })
  }
}

/** One of the agents reached over ACP; Claude's account has its own requests. */
function otherAgent(id: AgentId) {
  if (id === 'claude' || !isAgentId(id)) throw new Error(`not one of the other agents: ${String(id)}`)
  return id
}

/** The CLI's path, or an error that says why there is none. */
function usableCli() {
  if (cli.state !== 'ok') throw new Error('Claude Code CLI is not available. Check the agent status dot.')
  return cli.path
}

/** Run a history request; if it fails, answer with the error so the UI isn't left waiting. */
async function answer(requestId: string, run: () => Promise<void>) {
  try {
    await run()
  } catch (e) {
    emit({ type: 'requestDone', requestId, error: e instanceof Error ? e.message : String(e) })
  }
}

// Requests are handled concurrently (an abort must be able to arrive mid-turn).
const inFlight = new Set<Promise<unknown>>()
let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk: string) => {
  buffer += chunk
  let nl: number
  while ((nl = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, nl).trim()
    buffer = buffer.slice(nl + 1)
    if (!line) continue
    const p = handle(line).catch((e) => emit({ type: 'error', message: String(e) }))
    inFlight.add(p)
    p.finally(() => inFlight.delete(p))
  }
})
// stdin closing means the app is gone: finish what's running, then exit.
process.stdin.on('end', async () => {
  for (const abort of runs.values()) abort.abort()
  login.cancel()
  await others.closeAll()
  await Promise.allSettled([...inFlight])
  process.exit(0)
})

emit({ type: 'ready', protocol: PROTOCOL_VERSION, sdkVersion: SDK_VERSION, minCliVersion: MIN_CLI_VERSION })
log(`ready (sdk ${SDK_VERSION}, min cli ${MIN_CLI_VERSION})`)
void status()
