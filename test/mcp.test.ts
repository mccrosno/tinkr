import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { AgentEvent, AgentProvider, McpServerInfo } from '../src/agent/types'
import { refusedCommand } from '../src/app/agentCommand'
import { submitComposer } from '../src/app/composer'
import { registerSlashCommands } from '../src/builtins/slash'
import { useChat } from '../src/stores/chat'
import { dotLevel, folderKey, problemKey, useMcp } from '../src/stores/mcp'
import { useSlash } from '../src/stores/slash'

const ok: McpServerInfo = { name: 'github', status: 'connected', tools: 3 }
const signIn: McpServerInfo = { name: 'gmail', status: 'needs-auth', scope: 'claudeai' }
const broken: McpServerInfo = { name: 'db', status: 'failed', error: 'spawn ENOENT' }

describe('when the dot shows, and its colour', () => {
  test('red for a failure, amber for a sign-in, none when all is well', () => {
    expect(dotLevel([ok, signIn, broken])).toBe('failed')
    expect(dotLevel([ok, signIn])).toBe('needs-auth')
    expect(dotLevel([ok, { name: 'slow', status: 'pending' }, { name: 'off', status: 'disabled' }])).toBeNull()
  })

  test('the same problems in any order are the same; a new one is not', () => {
    expect(problemKey([signIn, broken, ok])).toBe(problemKey([broken, signIn]))
    expect(problemKey([signIn])).not.toBe(problemKey([signIn, broken]))
    expect(problemKey([{ ...broken, status: 'needs-auth' }])).not.toBe(problemKey([broken]))
  })

  test('one key per folder, whatever the slashes and case', () => {
    expect(folderKey('C:\\Work\\Proj\\')).toBe(folderKey('c:/work/proj'))
    expect(folderKey(null)).toBe('')
  })
})

function fakeAgent() {
  let listener: (e: AgentEvent) => void = () => {}
  const state = { asked: [] as (string | undefined)[], answer: [ok, broken] as McpServerInfo[], sent: [] as string[] }
  const base = {
    id: 'fake',
    label: 'Fake',
    onEvent(l: (e: AgentEvent) => void) {
      listener = l
      return () => {}
    },
    emit: (e: AgentEvent) => listener(e),
    async connect() {
      listener({ type: 'connected' })
      listener({ type: 'status', cli: { state: 'ok', path: '/claude', version: '2.1.336' }, auth: { state: 'subscription', plan: 'Claude Pro' }, models: [] })
    },
    async send(_s: string | null, text: string) {
      state.sent.push(text)
      return 'turn1'
    },
    async listChats() {
      return []
    },
    async mcpStatus(cwd?: string) {
      state.asked.push(cwd)
      return state.answer
    },
  }
  const provider = new Proxy(base, { get: (t, k) => (k in t ? t[k as keyof typeof t] : k === 'then' ? undefined : async () => undefined) }) as unknown as AgentProvider & typeof base
  return { provider, state }
}

describe('MCP status in a Claude chat', () => {
  let agent: ReturnType<typeof fakeAgent>
  beforeEach(async () => {
    setActivePinia(createPinia())
    agent = fakeAgent()
    await useChat().connect(agent.provider)
    registerSlashCommands({ slashCommands: { register: (d: never) => useSlash().register('core', true, d) }, commands: { execute: async () => undefined } } as never)
  })

  test("a turn's report shows the dot until the card has shown the problem", () => {
    const mcp = useMcp()
    agent.provider.emit({ type: 'mcpServers', turnId: 't', cwd: null, servers: [ok, signIn] })
    expect(mcp.level).toBe('needs-auth')
    expect(mcp.showDot).toBe(true)
    mcp.open = true
    mcp.close()
    expect(mcp.showDot).toBe(false)
    // Something new going wrong brings it back.
    agent.provider.emit({ type: 'mcpServers', turnId: 't', cwd: null, servers: [ok, signIn, broken] })
    expect(mcp.level).toBe('failed')
    expect(mcp.showDot).toBe(true)
  })

  test('reports for another folder say nothing about this one', () => {
    const mcp = useMcp()
    agent.provider.emit({ type: 'mcpServers', turnId: 't', cwd: '/elsewhere', servers: [broken] })
    expect(mcp.servers).toBeNull()
    expect(mcp.showDot).toBe(false)
  })

  test('/mcp opens the card and asks afresh; nothing goes to Claude', async () => {
    const chat = useChat()
    const mcp = useMcp()
    chat.draft = '/mcp'
    expect(await submitComposer()).toBe(true)
    await new Promise((r) => setTimeout(r, 0))
    expect(mcp.open).toBe(true)
    expect(agent.state.asked).toEqual([undefined])
    expect(mcp.servers).toEqual([ok, broken])
    expect(agent.state.sent).toEqual([])
  })

  test('an agent may not run it', () => {
    expect(refusedCommand('/mcp', 'claude')).toContain('only for the user')
  })
})
