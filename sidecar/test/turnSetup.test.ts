// What the user does while a turn is still being set up (its chat and memories being read)
// must hold once it starts: a mode picked, or Stop. Nothing here starts an agent.

import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CanUseTool, Options } from '@anthropic-ai/claude-agent-sdk'
import type { ChatMode, SidecarEvent } from '../../shared/protocol'
import type { Env } from '../src/acp/agents'
import { ChatStore } from '../src/acp/chatStore'
import { AcpRunner } from '../src/acp/runner'
import { Agent } from '../src/agent'

// A stand-in for Claude Code, only while a test here asks for it: the mock outlives this file.
const sdkPath = Bun.resolveSync('@anthropic-ai/claude-agent-sdk', join(import.meta.dir, '../src'))
const sdk = { ...(await import(sdkPath)) }
let standIn: ((options: Options) => unknown) | null = null
mock.module(sdkPath, () => ({ ...sdk, query: (args: any) => (standIn ? standIn(args.options) : sdk.query(args)) }))

let root: string
let project: string
let plugins: string
const saved: Record<string, string | undefined> = {}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'tinkr-setup-'))
  project = join(root, 'project')
  plugins = join(root, 'config', 'plugins')
  await mkdir(project, { recursive: true })
  await mkdir(plugins, { recursive: true })
  for (const key of ['TINKR_CONFIG_DIR', 'CLAUDE_CONFIG_DIR']) saved[key] = process.env[key]
  process.env.TINKR_CONFIG_DIR = join(root, 'config')
  process.env.CLAUDE_CONFIG_DIR = join(root, 'claude')
})
afterAll(async () => {
  standIn = null
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await rm(root, { recursive: true, force: true })
})

/** Send a Claude turn in `from`, switch to `to` before it has started, and let it start. */
async function switched(from: ChatMode, to: ChatMode) {
  const events: SidecarEvent[] = []
  let options: Options | undefined
  let release = () => {}
  standIn = (given) => {
    options = given
    const stopped = new Promise<void>((resolve) => (release = resolve))
    const q: any = (async function* () {
      yield { type: 'system', subtype: 'init', session_id: 's1', model: 'm', permissionMode: given.permissionMode }
      await stopped
    })()
    q.interrupt = async () => release()
    q.setPermissionMode = async () => {}
    q.getContextUsage = async () => ({})
    return q
  }
  const agent = new Agent(() => '/claude', (e) => events.push(e))
  const turn = agent.send('t1', null, 'go', { cwd: project, pluginsDir: plugins, mode: from, shared: { memory: true, chatSearch: true, autoSave: true } })
  await agent.setMode('t1', to)
  while (!events.some((e) => e.type === 'turnStarted')) await Bun.sleep(1)

  // A command, as Claude Code would ask about it; a card is answered "deny".
  const asking = (options!.canUseTool as CanUseTool)('Bash', { command: 'rm -rf x' }, { signal: new AbortController().signal, toolUseID: 'u', suggestions: [] } as never)
  await Bun.sleep(5)
  const card = events.find((e) => e.type === 'permissionRequest')
  if (card?.type === 'permissionRequest') agent.respond(card.requestId, 'deny')
  await asking

  const started = events.find((e) => e.type === 'turnStarted')
  agent.abort('t1')
  await turn
  standIn = null
  return { mode: started?.type === 'turnStarted' ? started.mode : undefined, asked: !!card }
}

describe('a mode picked while a Claude turn is being set up', () => {
  test.each([
    ['bypass', 'default', true],
    ['bypass', 'plan', true],
    ['default', 'bypass', false],
    ['plan', 'default', true],
  ] as const)('%s, then %s', async (from, to, asked) => {
    expect(await switched(from, to)).toEqual({ mode: to, asked })
  })
})

describe('Stop while another agent’s turn is being set up', () => {
  test('the agent isn’t started', async () => {
    const events: SidecarEvent[] = []
    let spawned = 0
    const spawn = () => {
      spawned++
      let wake = () => {}
      let dead = false
      return {
        write: () => {},
        output: (async function* () {
          while (!dead) await new Promise<void>((resolve) => (wake = resolve))
        })(),
        kill() {
          dead = true
          wake()
        },
      }
    }
    const env: Env = { platform: 'win32', home: '/home', which: () => '/bin/x', exists: () => true }
    const chats = new ChatStore(join(root, 'config', 'agents', 'chats'))
    const acp = new AcpRunner((e) => events.push(e), env, spawn, chats)
    // Stop arrives while the stored chat is being read.
    chats.read = async () => {
      acp.abort('t1')
      return null
    }
    await acp.send({ turnId: 't1', agent: 'codex', sessionId: 's1', text: 'go', cwd: project, shared: { memory: true, chatSearch: true, autoSave: true } })
    await acp.closeAll()
    expect(spawned).toBe(0)
    expect(events.filter((e) => e.type === 'turnFinished')).toMatchObject([{ turnId: 't1', outcome: 'aborted' }])
  })
})
