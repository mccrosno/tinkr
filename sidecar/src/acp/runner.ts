// The running turns of the ACP agents: what main.ts calls for any chat that isn't Claude's.

import { homedir } from 'node:os'
import { AGENT_LABELS, type AgentInfo } from '../../../shared/agents'
import type { PermissionDecision, SidecarEvent } from '../../../shared/protocol'
import { ACP_AGENTS, realEnv, spawnAgent, type AcpAgentId, type Env } from './agents'
import { startTinkrServer } from './tinkrServer'
import { startAcpTurn } from './turn'

/** Given to an agent ahead of a new chat's first message. */
export const INSTRUCTIONS = `You are running inside Tinkr, a desktop app with a chat beside a code editor. The user reads your replies in its chat panel, as Markdown.
When the user asks how to do something in Tinkr, or what something in its window is, call the tinkr_help tool rather than guessing.
The user is asked before you change a file or run a command. If they say no, don't try to get the same thing done another way.`

/** How long a Tinkr tool waits for the app. */
const ASK_APP_MS = 30_000

export const listAgents = (env: Env = realEnv()): AgentInfo[] =>
  Object.values(ACP_AGENTS).map((a) => ({ id: a.id, installed: a.command(env) !== null, install: a.install, signIn: a.signIn }))

export interface SendToAgent {
  turnId: string
  agent: AcpAgentId
  sessionId: string | null
  text: string
  cwd?: string
}

export class AcpRunner {
  private turns = new Map<string, ReturnType<typeof startAcpTurn>>()
  /** Permission requests waiting, by id: the turn each belongs to. */
  private asking = new Map<string, string>()
  private appAnswers = new Map<string, (report: { text: string; isError: boolean }) => void>()
  private nextAsk = 0

  constructor(
    private emit: (e: SidecarEvent) => void,
    private env: Env = realEnv(),
    private spawn = spawnAgent,
  ) {}

  send({ turnId, agent: id, sessionId, text, cwd = homedir() }: SendToAgent) {
    const agent = ACP_AGENTS[id]
    const fail = (message: string) => this.emit({ type: 'turnFinished', turnId, sessionId, outcome: 'error', durationMs: 0, message })
    const label = AGENT_LABELS[id]
    if (!agent) return fail('Tinkr doesn\'t know that agent.')
    // An agent whose refusals aren't known to hold must not run as if they did.
    if (!agent.asksBeforeChanging) return fail(`${label} can't be used: it hasn't been seen to ask before changing things.`)
    let server: ReturnType<typeof startTinkrServer> | undefined
    try {
      const command = agent.command(this.env)
      if (!command) return fail(`${label} isn't installed. Install it with: ${agent.install}`)
      agent.prepare?.(this.env)
      server = startTinkrServer((topic) => this.askApp(turnId, topic))
      const turn = startAcpTurn(
        // Manual, whatever the app says: the other modes haven't been checked for these agents.
        { turnId, sessionId, text, cwd, mode: 'default', instructions: INSTRUCTIONS, mcpServers: [server.entry], grokHooks: agent.grokHooks },
        this.spawn(command, cwd, agent.askFirst),
        (e) => {
          if (e.type === 'permissionRequest') this.asking.set(e.requestId, turnId)
          if (e.type === 'turnFinished' && e.outcome === 'error' && /auth|sign.?in|log.?in|credential|401/i.test(e.message ?? ''))
            e = { ...e, message: `${e.message}\nSign in with: ${agent.signIn}` }
          this.emit(e)
        },
      )
      this.turns.set(turnId, turn)
      const mcp = server
      void turn.done.finally(() => {
        mcp.stop()
        this.turns.delete(turnId)
        for (const [requestId, owner] of this.asking) if (owner === turnId) this.asking.delete(requestId)
      })
    } catch (e) {
      server?.stop()
      fail(`${label} couldn't be started: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  abort(turnId: string) {
    this.turns.get(turnId)?.abort()
  }

  respond(requestId: string, decision: PermissionDecision) {
    const turnId = this.asking.get(requestId)
    if (!turnId) return
    this.asking.delete(requestId)
    this.turns.get(turnId)?.respond(requestId, decision)
  }

  answerApp(requestId: string, report: { text: string; isError: boolean }) {
    this.appAnswers.get(requestId)?.(report)
  }

  async closeAll() {
    const all = [...this.turns.values()]
    for (const turn of all) turn.abort()
    await Promise.allSettled(all.map((t) => t.done))
  }

  private askApp(turnId: string, topic?: string) {
    const requestId = `${turnId}-h${++this.nextAsk}`
    return new Promise<{ text: string; isError: boolean }>((resolve) => {
      const done = (report: { text: string; isError: boolean }) => {
        clearTimeout(timer)
        this.appAnswers.delete(requestId)
        resolve(report)
      }
      const timer = setTimeout(() => done({ text: "Tinkr didn't answer.", isError: true }), ASK_APP_MS)
      this.appAnswers.set(requestId, done)
      this.emit({ type: 'pluginRequest', turnId, requestId, action: 'help', ...(topic ? { topic } : {}) })
    })
  }
}
