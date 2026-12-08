import { describe, expect, test } from 'bun:test'
import type { SidecarEvent } from '../../shared/protocol'
import { ACP_AGENTS, type Env } from '../src/acp/agents'
import type { Transport } from '../src/acp/connection'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ChatStore } from '../src/acp/chatStore'
import { agentEnv, localModelIds, toModels, withLocalProvider } from '../src/acp/models'
import { AcpRunner, listAgents } from '../src/acp/runner'
import { startTinkrServer } from '../src/acp/tinkrServer'
import { pluginTools } from '../src/pluginTools'
import { modeValue, startAcpTurn } from '../src/acp/turn'

/** A pretend agent: `answer` gets each message Tinkr sends and can send some back. */
function fakeAgent(answer: (m: any, send: (message: object) => void) => void) {
  const sent: any[] = []
  const queue: string[] = []
  let wake = () => {}
  let dead = false
  const send = (message: object) => {
    queue.push(JSON.stringify(message) + '\n')
    wake()
  }
  const transport: Transport = {
    write(line) {
      const m = JSON.parse(line)
      sent.push(m)
      queueMicrotask(() => answer(m, send))
    },
    output: (async function* () {
      while (!dead) {
        if (queue.length) yield queue.shift()!
        else await new Promise<void>((resolve) => (wake = resolve))
      }
    })(),
    kill() {
      dead = true
      wake()
    },
  }
  return { transport, sent }
}

const update = (u: object) => ({ method: 'session/update', params: { sessionId: 's1', update: u } })
const options = [
  { value: 'allow_always', optionId: 'always', kind: 'allow_always' },
  { value: 'allow_once', optionId: 'once', kind: 'allow_once' },
  { value: 'reject_once', optionId: 'no', kind: 'reject_once' },
]

/** An agent that asks permission once during the prompt. */
function asksPermission() {
  let promptId = 0
  return fakeAgent((m, send) => {
    if (m.method === 'initialize') send({ id: m.id, result: {} })
    else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's1' } })
    else if (m.method === 'session/prompt') {
      promptId = m.id
      send(update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello' } }))
      send(update({ sessionUpdate: 'tool_call', toolCallId: 'c1', kind: 'edit', title: 'Write a.txt' }))
      send({ id: 99, method: 'session/request_permission', params: { sessionId: 's1', toolCall: { title: 'Write a.txt', kind: 'edit' }, options } })
    } else if (m.id === 99) {
      send(update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed' }))
      send({ id: promptId, result: { stopReason: 'end_turn' } })
    }
  })
}

const input = { turnId: 't1', sessionId: null, text: 'hi', cwd: '/p', instructions: 'You are in Tinkr.' }

describe('an ACP turn', () => {
  for (const [decision, optionId] of [['allowForChat', 'once'], ['deny', 'no']] as const) {
    test(`reports events and answers "${decision}" with a one-off option`, async () => {
      const { transport, sent } = asksPermission()
      const events: SidecarEvent[] = []
      const turn = startAcpTurn(input, transport, (e) => {
        events.push(e)
        if (e.type === 'permissionRequest') turn.respond(e.requestId, decision)
      })
      await turn.done
      expect(events.map((e) => e.type)).toEqual(['turnStarted', 'textDelta', 'toolUse', 'permissionRequest', 'toolResult', 'turnFinished'])
      expect(events.at(-1)).toMatchObject({ outcome: 'success', sessionId: 's1' })
      expect(sent.find((m) => m.id === 99).result.outcome).toEqual({ outcome: 'selected', optionId })
      expect(sent.find((m) => m.method === 'session/prompt').params.prompt[0].text).toBe('You are in Tinkr.\n\nhi')
    })
  }

  test('a request that says little is filled in from its tool call', async () => {
    let promptId = 0
    const { transport } = fakeAgent((m, send) => {
      if (m.method === 'initialize') send({ id: m.id, result: {} })
      else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's1' } })
      else if (m.method === 'session/prompt') {
        promptId = m.id
        send(update({ sessionUpdate: 'tool_call', toolCallId: 'c1', kind: 'edit', title: 'Editing files', content: [{ type: 'diff', path: '/p/a.txt', oldText: 'beta', newText: 'delta' }] }))
        send({ id: 99, method: 'session/request_permission', params: { toolCall: { toolCallId: 'c1', title: 'Edit files' }, options } })
      } else if (m.id === 99) send({ id: promptId, result: { stopReason: 'end_turn' } })
    })
    const asked: SidecarEvent[] = []
    const turn = startAcpTurn(input, transport, (e) => {
      if (e.type !== 'permissionRequest') return
      asked.push(e)
      turn.respond(e.requestId, 'deny')
    })
    await turn.done
    expect(asked).toMatchObject([{ toolName: 'edit', summary: 'Edit files', detail: ['/p/a.txt', '--- before', 'beta', '+++ after', 'delta'].join('\n') }])
  })

  test('stopping cancels the waiting question and the prompt', async () => {
    const { transport, sent } = asksPermission()
    const events: SidecarEvent[] = []
    const turn = startAcpTurn(input, transport, (e) => {
      events.push(e)
      if (e.type === 'permissionRequest') turn.abort()
    })
    await turn.done
    expect(events.at(-1)).toMatchObject({ type: 'turnFinished', outcome: 'aborted' })
    expect(sent.some((m) => m.method === 'session/cancel')).toBe(true)
  })

  test("a picture Tinkr showed isn't shown again when the agent sends it back", async () => {
    const data = 'iVBORw0KGgo='
    let promptId = 0
    let finish = () => {}
    const { transport } = fakeAgent((m, send) => {
      if (m.method === 'initialize') send({ id: m.id, result: {} })
      else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's1' } })
      else if (m.method === 'session/prompt') {
        promptId = m.id
        send(update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Looking' } }))
        finish = () => {
          send(update({ sessionUpdate: 'tool_call', toolCallId: 'c1', kind: 'other', title: 'browser_screenshot', status: 'completed', content: [{ type: 'content', content: { type: 'image', data, mimeType: 'image/png' } }] }))
          send({ id: promptId, result: { stopReason: 'end_turn' } })
        }
      }
    })
    const events: SidecarEvent[] = []
    const turn = startAcpTurn(input, transport, (e) => {
      events.push(e)
      if (e.type !== 'textDelta') return
      turn.show({ id: 'b1', kind: 'image', title: 'The page in the Browser panel', mediaType: 'image/png', data })
      finish()
    })
    await turn.done
    expect(events.filter((e) => e.type === 'artifact')).toHaveLength(1)
  })

  test('an agent error ends the turn with its message', async () => {
    const { transport } = fakeAgent((m, send) => send({ id: m.id, error: { code: -32000, message: 'Authentication required' } }))
    const events: SidecarEvent[] = []
    await startAcpTurn(input, transport, (e) => events.push(e)).done
    expect(events).toMatchObject([{ type: 'turnFinished', outcome: 'error', message: 'Authentication required' }])
  })
})

describe("Grok's hooks", () => {
  /** An agent that runs one hook for `toolName` during the prompt. */
  function hooks(toolName: string) {
    let promptId = 0
    return fakeAgent((m, send) => {
      if (m.method === 'initialize') send({ id: m.id, result: {} })
      else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's1' } })
      else if (m.method === 'session/prompt') {
        promptId = m.id
        send({ id: 7, method: '_x.ai/hooks/run', params: { toolName, toolInput: { command: 'echo hi' } } })
      } else if (m.id === 7) send({ id: promptId, result: { stopReason: 'end_turn' } })
    })
  }

  async function run(toolName: string, decision: 'allow' | 'deny' | 'stop') {
    const { transport, sent } = hooks(toolName)
    let asked = 0
    const turn = startAcpTurn({ ...input, grokHooks: true }, transport, (e) => {
      if (e.type !== 'permissionRequest') return
      asked++
      if (decision === 'stop') turn.abort()
      else turn.respond(e.requestId, decision)
    })
    await turn.done
    return { asked, answer: sent.find((m) => m.id === 7)?.result?.decision, meta: sent.find((m) => m.method === 'session/new').params._meta }
  }

  test('registers the hook, and answers only "continue" or "deny"', async () => {
    expect(await run('run_terminal_command', 'allow')).toMatchObject({ asked: 1, answer: 'continue', meta: { 'x.ai/hooks': { PreToolUse: [{ hookCallbackIds: ['tinkr'], timeout: 600 }] } } })
    expect(await run('write', 'deny')).toMatchObject({ asked: 1, answer: 'deny' })
    expect(await run('write', 'stop')).toMatchObject({ answer: 'deny' })
  })

  test("turns off the auto mode a session can take from the user's settings, before the prompt", async () => {
    const { transport, sent } = hooks('read_file')
    await startAcpTurn({ ...input, grokHooks: true }, transport, () => {}).done
    const at = (method: string) => sent.findIndex((m) => m.method === method)
    expect(sent[at('_x.ai/yolo_mode_changed')].params).toEqual({ sessionId: 's1', yolo_mode: false, auto_mode: false })
    expect(at('_x.ai/yolo_mode_changed')).toBeLessThan(at('session/prompt'))
  })

  test("a tool Tinkr doesn't know is asked about; one that only reads isn't", async () => {
    expect(await run('something_new', 'deny')).toMatchObject({ asked: 1, answer: 'deny' })
    expect(await run('read_file', 'deny')).toMatchObject({ asked: 0, answer: 'continue' })
  })
})

describe('the runner', () => {
  const env: Env = { platform: 'win32', home: '/home', which: () => '/bin/x', exists: () => true }

  test('runs in manual mode with Tinkr\'s tools, and routes the answer', async () => {
    const { transport, sent } = asksPermission()
    const events: SidecarEvent[] = []
    let finished = () => {}
    const done = new Promise<void>((resolve) => (finished = resolve))
    const dir = await mkdtemp(join(tmpdir(), 'tinkr-store-'))
    const store = new ChatStore(dir)
    const runner = new AcpRunner(
      (e) => {
        events.push(e)
        if (e.type === 'permissionRequest') runner.respond(e.requestId, 'deny')
        if (e.type === 'turnFinished') finished()
      },
      env,
      () => transport,
      store,
    )
    runner.send({ turnId: 't1', agent: 'grok', sessionId: null, text: 'hi', cwd: '/p' })
    await done
    // Already written when the end is reported.
    expect((await store.read('s1'))!.items.map((i) => i.kind)).toEqual(['user', 'assistant', 'tool'])
    expect(sent.find((m) => m.id === 99).result.outcome).toEqual({ outcome: 'selected', optionId: 'no' })
    expect(sent.find((m) => m.method === 'session/new').params.mcpServers[0]).toMatchObject({ type: 'http', name: 'tinkr' })
    expect(events.at(-1)).toMatchObject({ outcome: 'success' })
    // The chat is saved without Tinkr's instructions, under a name that isn't the agent's.
    await store.rename('s1', 'Renamed') // waits its turn behind the save
    expect(await store.list('/p')).toMatchObject([{ sessionId: 's1', agent: 'grok', title: 'Renamed', folder: '/p' }])
    expect(await store.list(null)).toEqual([])
    expect((await store.read('s1'))!.items).toMatchObject([{ kind: 'user', text: 'hi' }, { kind: 'assistant', text: 'Hello' }, { kind: 'tool', summary: 'Write a.txt' }])
    expect((await readdir(dir)).every((n) => /^[0-9a-f]{40}[.]json$/.test(n))).toBe(true)
    await store.remove('s1')
    expect(await store.list(null, true)).toEqual([])
    await rm(dir, { recursive: true, force: true })
  })

  test('says how to install an agent that is missing', async () => {
    const events: SidecarEvent[] = []
    void new AcpRunner((e) => events.push(e), { ...env, which: () => null, exists: () => false }).send({ turnId: 't1', agent: 'codex', sessionId: null, text: 'hi' })
    await Bun.sleep(0)
    expect(events).toMatchObject([{ type: 'turnFinished', outcome: 'error' }])
    expect((events[0] as { message: string }).message).toContain('npm install -g')
    expect(listAgents({ ...env, which: () => null, exists: () => false }).map((a) => a.installed)).toEqual([false, false, false, false])
  })
})

describe('models', () => {
  const options = [
    { id: 'model', category: 'model', currentValue: 'a', options: [{ value: 'a', name: 'Model A' }, { value: 'b' }] },
    { id: 'effort', category: 'thought_level', options: [{ value: 'low' }, { value: 'ultra' }, { value: 'high' }] },
  ]

  test("turns a session's options into a list, keeping only efforts Tinkr knows", () => {
    expect(toModels(options).map((m) => [m.value, m.displayName, m.efforts])).toEqual([
      ['default', 'Default', ['low', 'high']],
      ['a', 'Model A', ['low', 'high']],
      ['b', 'b', ['low', 'high']],
    ])
    expect(toModels([])).toEqual([])
  })

  test('a local server is added without losing what makes OpenCode ask', async () => {
    const config = JSON.parse(withLocalProvider(ACP_AGENTS.opencode.askFirst!, 'http://localhost:11434/v1/', ['llama']).OPENCODE_CONFIG_CONTENT!)
    expect(config.permission).toEqual({ '*': 'ask' })
    expect(config.provider.local.options.baseURL).toBe('http://localhost:11434/v1')
    expect(Object.keys(config.provider.local.models)).toEqual(['llama'])
    await expect(localModelIds('file:///etc/passwd')).rejects.toThrow('http')
  })

  test('the picked model and effort are set on the session', async () => {
    const { transport, sent } = fakeAgent((m, send) => {
      if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's1', configOptions: options } })
      else send({ id: m.id, result: m.method === 'session/prompt' ? { stopReason: 'end_turn' } : {} })
    })
    await startAcpTurn({ ...input, model: 'b', effort: 'high' }, transport, () => {}).done
    expect(sent.filter((m) => m.method === 'session/set_config_option').map((m) => [m.params.configId, m.params.value])).toEqual([['model', 'b'], ['effort', 'high']])
  })
})

describe("Tinkr's tool server", () => {
  test('answers tinkr_help, and only to whoever has the token', async () => {
    const help = pluginTools(async (ask) => ({ text: `about ${'topic' in ask ? ask.topic : ''}`, isError: false })).filter((t) => t.name === 'tinkr_help')
    const server = startTinkrServer(help)
    const { url, headers } = server.entry
    const call = (body: object, auth = headers[0]!.value) => fetch(url, { method: 'POST', headers: { Authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    try {
      expect((await call({ id: 1, method: 'tools/list' }, 'Bearer guess')).status).toBe(401)
      expect(((await (await call({ id: 1, method: 'tools/list' })).json()) as any).result.tools.map((t: any) => t.name)).toEqual(['tinkr_help'])
      const answer = (await (await call({ id: 2, method: 'tools/call', params: { name: 'tinkr_help', arguments: { topic: 'agent' } } })).json()) as any
      expect(answer.result.content[0].text).toBe('about agent')
      expect((await call({ method: 'notifications/initialized' })).status).toBe(202)
    } finally {
      server.stop()
    }
  })
})

describe("what the user wrote for Claude stays with Claude", () => {
  test('OpenCode and Grok are started with their Claude reading switched off', async () => {
    const opencode = await agentEnv(ACP_AGENTS.opencode)
    expect(opencode.OPENCODE_DISABLE_CLAUDE_CODE).toBe('1')
    expect(opencode.OPENCODE_CONFIG_CONTENT).toContain('ask') // still asks
    const grok = await agentEnv(ACP_AGENTS.grok)
    for (const what of ['AGENTS', 'HOOKS', 'MCPS', 'RULES', 'SESSIONS', 'SKILLS']) expect(grok[`GROK_CLAUDE_${what}_ENABLED`]).toBe('false')
  })

  test('the runner starts an agent with them', async () => {
    const { transport } = asksPermission()
    const env: Env = { platform: 'win32', home: '/home', which: () => '/bin/x', exists: () => true }
    let started: Record<string, string> | undefined
    let finished = () => {}
    const done = new Promise<void>((resolve) => (finished = resolve))
    const dir = await mkdtemp(join(tmpdir(), 'tinkr-store-'))
    const runner = new AcpRunner(
      (e) => {
        if (e.type === 'permissionRequest') runner.respond(e.requestId, 'deny')
        if (e.type === 'turnFinished') finished()
      },
      env,
      (_command, _cwd, extra) => ((started = extra), transport),
      new ChatStore(dir),
    )
    void runner.send({ turnId: 't1', agent: 'grok', sessionId: null, text: 'hi' })
    await done
    expect(started?.GROK_CLAUDE_AGENTS_ENABLED).toBe('false')
    await rm(dir, { recursive: true, force: true })
  })
})

describe('modes and installation', () => {
  const codex = [{ id: 'mode', category: 'mode', options: [{ value: 'read-only' }, { value: 'agent' }, { value: 'agent-full-access' }] }]

  test("picks the agent's closest mode, never full access", () => {
    expect(modeValue(codex, 'default')).toEqual({ id: 'mode', value: 'read-only' })
    expect(modeValue(codex, 'plan')).toEqual({ id: 'mode', value: 'read-only' })
    expect(modeValue(codex, 'auto')).toEqual({ id: 'mode', value: 'agent' })
    expect(modeValue([], 'auto')).toBeNull()
  })

  test('only agents that were seen to ask are marked as asking', () => {
    expect(Object.values(ACP_AGENTS).map((a) => [a.id, a.asksBeforeChanging])).toEqual([['codex', true], ['opencode', true], ['grok', true], ['gemini', true]])
  })

  test('an agent that is not installed has no command', () => {
    const env: Env = { platform: 'win32', home: '/home', which: () => null, exists: () => false }
    for (const agent of Object.values(ACP_AGENTS)) expect(agent.command(env)).toBeNull()
  })

  test('Linux and macOS are told a command their shell can run', () => {
    const missing = { home: '/home/me', which: () => null, exists: () => false }
    const unix = listAgents({ ...missing, platform: 'linux' }).map((a) => a.install)
    const windows = listAgents({ ...missing, platform: 'win32' }).map((a) => a.install)
    expect(unix.filter((c) => c.includes('irm ') || c.includes('| iex'))).toEqual([])
    expect(unix).toContain('curl -fsSL https://x.ai/cli/install.sh | bash')
    expect(windows).toContain('irm https://x.ai/cli/install.ps1 | iex')
  })

  // Its made-up Linux paths don't survive Windows' own way of joining them.
  test.skipIf(process.platform === 'win32')("an npm package installed outside npm's own lib folder is found through its link", () => {
    // bun puts the command in ~/.bun/bin, linked into its own global node_modules.
    const pkg = '/home/me/.bun/install/global/node_modules/@opencode/cli/bin/opencode.exe'
    const env: Env = {
      platform: 'linux',
      home: '/home/me',
      which: (c) => (c === 'opencode' ? '/home/me/.bun/bin/opencode' : null),
      exists: (p) => p === pkg,
      real: (p) => (p === '/home/me/.bun/bin/opencode' ? pkg : null),
    }
    expect(ACP_AGENTS.opencode.command(env)).toEqual([pkg, 'acp'])
    // Windows doesn't follow links: its shims are .cmd files.
    expect(ACP_AGENTS.opencode.command({ ...env, platform: 'win32' })).toBeNull()
  })
})

describe("an ACP agent's sub-agents", () => {
  test('are reported as tasks, their questions say who is asking, and the turn waits for them', async () => {
    const { transport, sent } = fakeAgent((m, send) => {
      if (m.method === 'initialize') send({ id: m.id, result: {} })
      else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's1' } })
      else if (m.method === 'session/prompt') {
        send(update({ sessionUpdate: 'subagent_update', sessionId: 'kid', title: 'Docs', state: { state: 'running' } }))
        // The reply ends while the sub-agent still has a question open.
        send({ id: m.id, result: { stopReason: 'end_turn' } })
        send({ id: 99, method: 'session/request_permission', params: { sessionId: 'kid', toolCall: { toolCallId: 'c1', title: 'Write a.txt', kind: 'edit' }, options } })
      } else if (m.id === 99) send(update({ sessionUpdate: 'subagent_update', sessionId: 'kid', state: { state: 'idle', stopReason: 'end_turn' } }))
    })
    const events: SidecarEvent[] = []
    const turn = startAcpTurn(input, transport, (e) => {
      events.push(e)
      if (e.type === 'permissionRequest') turn.respond(e.requestId, 'deny')
    })
    await turn.done
    expect(events.find((e) => e.type === 'permissionRequest')).toMatchObject({ summary: 'Docs (sub-agent): Write a.txt' })
    expect(events.filter((e) => e.type === 'task').map((e) => e.type === 'task' && e.task.status)).toEqual(['running', 'completed'])
    expect(events.at(-1)).toMatchObject({ type: 'turnFinished', outcome: 'success' })
    expect(sent.find((m) => m.method === 'initialize').params.clientCapabilities.subagents).toEqual({})
  })
})
