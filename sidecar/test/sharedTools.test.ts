// Tinkr's tools and edit handling for the agents other than Claude, through the same code
// Claude's go through.

import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PermissionDecision, SidecarEvent } from '../../shared/protocol'
import { ChatStore } from '../src/acp/chatStore'
import type { Env } from '../src/acp/agents'
import type { Transport } from '../src/acp/connection'
import { AcpRunner } from '../src/acp/runner'
import { startAcpTurn } from '../src/acp/turn'
import { Grants } from '../src/grants'
import type { PluginReport } from '../src/pluginTools'

/** An ACP agent whose prompt does `during`, with a way to send requests and updates. */
function fakeAgent(during: (agent: { mcp: (method: string, params?: object) => Promise<any>; request: (method: string, params: object) => Promise<any>; update: (u: object) => void }) => Promise<void>) {
  const prompts: string[] = []
  // One agent process per turn, as the real ones are.
  const make = (): Transport => {
  const queue: string[] = []
  const waiting = new Map<number, (result: any) => void>()
  let wake = () => {}
  let dead = false
  let next = 1000
  let server: { url: string; headers: { name: string; value: string }[] }
  const send = (message: object) => {
    queue.push(JSON.stringify(message) + '\n')
    wake()
  }
  const agent = {
    mcp: async (method: string, params?: object) => {
      const reply = await fetch(server.url, {
        method: 'POST',
        headers: { Authorization: server.headers[0]!.value, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++next, method, params }),
      })
      return ((await reply.json()) as any).result
    },
    request: (method: string, params: object) =>
      new Promise<any>((resolve) => {
        const id = ++next
        waiting.set(id, resolve)
        send({ id, method, params })
      }),
    update: (update: object) => send({ method: 'session/update', params: { sessionId: 's1', update } }),
  }
  return {
    write(line) {
      const m = JSON.parse(line)
      queueMicrotask(async () => {
        if (m.method === 'initialize') send({ id: m.id, result: {} })
        else if (m.method === 'session/new' || m.method === 'session/load') {
          server = m.params.mcpServers[0]
          send({ id: m.id, result: { sessionId: 's1' } })
        } else if (m.method === 'session/prompt') {
          prompts.push(m.params.prompt[0].text)
          await during(agent)
          send({ id: m.id, result: { stopReason: 'end_turn' } })
        } else if (waiting.has(m.id)) waiting.get(m.id)!(m.result)
      })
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
  }
  return { make, prompts }
}

const env: Env = { platform: 'win32', home: '/home', which: () => '/bin/x', exists: () => true }

/** A runner whose app answers each request with `reports`, and the user with `decisions`. */
async function runnerWith(make: () => Transport, decisions: PermissionDecision[], reports: (action: string) => PluginReport = (action) => ({ text: `did ${action}`, isError: false })) {
  const dir = await mkdtemp(join(tmpdir(), 'tinkr-shared-'))
  const events: SidecarEvent[] = []
  const asked: { action: string }[] = []
  let finished = () => {}
  const runner: AcpRunner = new AcpRunner(
    (e) => {
      events.push(e)
      if (e.type === 'pluginRequest') {
        asked.push(e)
        queueMicrotask(() => runner.answerApp(e.requestId, reports(e.action)))
      }
      if (e.type === 'permissionRequest') queueMicrotask(() => runner.respond(e.requestId, decisions.shift() ?? 'deny'))
      if (e.type === 'turnFinished') finished()
    },
    env,
    make,
    new ChatStore(dir),
  )
  const send = async (text: string, sessionId: string | null, extra: object = {}) => {
    const done = new Promise<void>((resolve) => (finished = resolve))
    await runner.send({ turnId: `t${events.length}`, agent: 'codex', sessionId, text, cwd: dir, pluginsDir: join(dir, 'plugins'), ...extra })
    await done
  }
  return { send, events, asked, dir, cards: () => events.filter((e) => e.type === 'permissionRequest'), cleanup: () => rm(dir, { recursive: true, force: true }) }
}

describe("Tinkr's tools for the other agents", () => {
  test('the whole set is offered, looking ones run unasked and changes are asked about', async () => {
    let names: string[] = []
    const results: any[] = []
    const fake = fakeAgent(async (agent) => {
      names = (await agent.mcp('tools/list')).tools.map((t: any) => t.name)
      for (const [name, args] of [
        ['list_panels', {}],
        ['change_layout', { op: 'show', panel: 'files' }],
        ['change_layout', { op: 'hide', panel: 'files' }],
        ['change_setting', { key: 'appearance.theme', value: 'dusk' }],
      ] as const)
        results.push(await agent.mcp('tools/call', { name, arguments: args }))
    })
    const t = await runnerWith(fake.make, ['allowForChat', 'deny'])
    await t.send('go', null)
    expect(names).toEqual(expect.arrayContaining(['reload_plugin', 'plugin_status', 'inspect_ui', 'list_plugin_tools', 'call_plugin_tool', 'screenshot', 'record', 'change_setting']))
    // The second layout change was covered by "for this chat"; the setting wasn't.
    expect(t.cards().map((c: any) => c.toolName)).toEqual(['mcp__tinkr__change_layout', 'mcp__tinkr__change_setting'])
    expect(t.cards()[0]).toMatchObject({ appChange: { kept: true } })
    expect(t.asked.map((a) => a.action)).toEqual(['listPanels', 'changeLayout', 'changeLayout'])
    expect(results[3]).toMatchObject({ isError: true, content: [{ text: 'The user declined this in Tinkr.' }] })
    expect(t.events.filter((e) => e.type === 'grants').at(-1)).toMatchObject({ grants: [{ label: 'Change the panel layout' }] })
    await t.cleanup()
  })

  test('a plugin’s tool is checked and shown to the user, and runs what they were shown', async () => {
    let result: any
    const fake = fakeAgent(async (agent) => {
      result = await agent.mcp('tools/call', { name: 'call_plugin_tool', arguments: { plugin: 'notes', tool: 'search', input: { q: 'a' }, approval: 'made-up' } })
    })
    const check = { plugin: 'notes', tool: 'search', input: { q: 'checked' }, powers: [], revision: 'r1', load: 'l1', readOnly: false, fingerprint: 'f', always: false, timeoutMs: 1000 }
    const t = await runnerWith(fake.make, ['allow'], (action) => (action === 'checkPluginTool' ? { text: '', isError: false, check } : { text: 'found it', isError: false }))
    await t.send('go', null)
    expect(t.cards()).toHaveLength(1)
    expect(t.asked.map((a) => a.action)).toEqual(['checkPluginTool', 'callPluginTool'])
    expect(t.asked[1]).toMatchObject({ input: { q: 'checked' } })
    expect(result.content[0].text).toBe('found it')
    await t.cleanup()
  })

  test('Codex’s own question about one of Tinkr’s tools is answered, not shown twice', async () => {
    const answers: string[] = []
    const fake = fakeAgent(async (agent) => {
      for (const [id, server] of [['m1', 'tinkr'], ['m2', 'other']] as const) {
        agent.update({ sessionUpdate: 'tool_call', toolCallId: id, kind: 'execute', title: `${server}: list_panels`, rawInput: { server, tool: 'list_panels', arguments: {} } })
        const options = [{ optionId: 'allow_once', kind: 'allow_once' }, { optionId: 'cancel', kind: 'reject_once' }]
        const reply = await agent.request('session/request_permission', { sessionId: 's1', _meta: { is_mcp_tool_approval: true }, toolCall: { toolCallId: id, kind: 'execute' }, options })
        answers.push(reply.outcome.optionId)
      }
    })
    const t = await runnerWith(fake.make, ['deny'])
    await t.send('go', null)
    expect(answers).toEqual(['allow_once', 'cancel'])
    expect(t.cards()).toHaveLength(1)
    await t.cleanup()
  })

  test('instructions go with the first message, and again only when they change', async () => {
    const fake = fakeAgent(async () => {})
    const t = await runnerWith(fake.make, [])
    await t.send('one', null)
    await t.send('two', 's1')
    await t.send('three', 's1', { blocks: [{ name: 'rating', plugin: 'scores', use: 'Scores.' }] })
    expect(fake.prompts[0]).toContain('call_plugin_tool')
    expect(fake.prompts[1]).toBe('two')
    expect(fake.prompts[2]).toContain('rating')
    await t.cleanup()
  })
})

describe('bypass permissions for the other agents', () => {
  test('commands and Tinkr’s tools run unasked, but not a change to what later chats may do', async () => {
    const answers: string[] = []
    const results: any[] = []
    const fake = fakeAgent(async (agent) => {
      const options = [{ optionId: 'allow_once', kind: 'allow_once' }, { optionId: 'cancel', kind: 'reject_once' }]
      const reply = await agent.request('session/request_permission', { sessionId: 's1', toolCall: { toolCallId: 'c1', kind: 'execute', rawInput: { command: 'rm -rf x', cwd: 'C:/' } }, options })
      answers.push(reply.outcome.optionId)
      for (const [name, args] of [
        ['change_layout', { op: 'show', panel: 'files' }],
        ['set_plugin_enabled', { name: 'notes', enabled: true }],
        ['change_setting', { key: 'chat.autoPluginEdits', value: true }],
      ] as const)
        results.push(await agent.mcp('tools/call', { name, arguments: args }))
    })
    const t = await runnerWith(fake.make, ['deny'])
    await t.send('go', null, { mode: 'bypass' })
    expect(answers).toEqual(['allow_once'])
    expect(t.cards().map((c: any) => c.summary)).toEqual([expect.stringContaining('chat.autoPluginEdits')])
    expect(t.asked.map((a) => a.action)).toEqual(['changeLayout', 'setPluginEnabled'])
    expect(results[2]).toMatchObject({ isError: true })
    await t.cleanup()
  })
})

describe('Auto and "files in any folder" for the other agents', () => {
  const options = [{ optionId: 'allow_once', kind: 'allow_once' }, { optionId: 'cancel', kind: 'reject_once' }]
  const edit = (agent: any, id: string, path: string) =>
    agent.request('session/request_permission', {
      sessionId: 's1',
      toolCall: { toolCallId: id, kind: 'edit', locations: [{ path }], content: [{ type: 'diff', path, oldText: 'a', newText: 'b' }] },
      options,
    })
  const command = (agent: any, id: string) =>
    agent.request('session/request_permission', { sessionId: 's1', toolCall: { toolCallId: id, kind: 'execute', rawInput: { command: 'echo hi', cwd: 'C:/' } }, options })

  test('in Auto, ordinary Tinkr changes run unasked; commands still ask where Tinkr decides', async () => {
    const answers: string[] = []
    const fake = fakeAgent(async (agent) => {
      answers.push((await command(agent, 'c1')).outcome.optionId)
      await agent.mcp('tools/call', { name: 'change_layout', arguments: { op: 'show', panel: 'files' } })
    })
    const t = await runnerWith(fake.make, ['deny'])
    await t.send('go', null, { mode: 'auto' })
    expect(answers).toEqual(['cancel'])
    expect(t.cards()).toHaveLength(1) // the command
    expect(t.asked.map((a) => a.action)).toEqual(['changeLayout'])
    await t.cleanup()
  })

  test('one answer covers files in other folders, but not sensitive ones or commands', async () => {
    const base = await mkdtemp(join(tmpdir(), 'tinkr-anywhere-'))
    const answers: string[] = []
    const fake = fakeAgent(async (agent) => {
      for (const [id, path] of [['e1', join(base, 'one', 'a.txt')], ['e2', join(base, 'two', 'b.txt')], ['e3', join(base, '.ssh', 'config')]] as const)
        answers.push((await edit(agent, id, path)).outcome.optionId)
      answers.push((await command(agent, 'c1')).outcome.optionId)
    })
    const t = await runnerWith(fake.make, ['allowAnyFolder', 'deny', 'deny'])
    await t.send('go', null)
    expect(answers).toEqual(['allow_once', 'allow_once', 'cancel', 'cancel'])
    expect(t.cards().map((c: any) => !!c.anyFolder)).toEqual([true, false, false])
    await t.cleanup()
    await rm(base, { recursive: true, force: true })
  })
})

describe('edits by the other agents', () => {
  const options = [{ optionId: 'allow_once', kind: 'allow_once' }, { optionId: 'allow_for_session', kind: 'allow_always' }, { optionId: 'cancel', kind: 'reject_once' }]

  async function edit(file: (dir: string, plugins: string) => string, decision: PermissionDecision, before?: string) {
    const dir = await mkdtemp(join(tmpdir(), 'tinkr-edit-'))
    const folder = join(dir, 'project')
    const pluginsDir = join(dir, 'config', 'plugins')
    const path = file(folder, pluginsDir)
    await Bun.write(join(folder, 'keep'), '')
    if (before !== undefined) await Bun.write(path, before)
    let outcome = ''
    const fake = fakeAgent(async (agent) => {
      const call = { toolCallId: 'e1', kind: 'edit', title: 'Edit files', locations: [{ path }] }
      agent.update({ sessionUpdate: 'tool_call', ...call, content: [{ type: 'diff', path, oldText: before ?? null, newText: 'new' }] })
      outcome = (await agent.request('session/request_permission', { sessionId: 's1', toolCall: call, options })).outcome.optionId
      if (outcome === 'allow_once') await writeFile(path, 'new')
      agent.update({ sessionUpdate: 'tool_call_update', toolCallId: 'e1', status: 'completed' })
    })
    const events: SidecarEvent[] = []
    const turn = startAcpTurn({ turnId: 't', sessionId: null, text: 'go', cwd: folder, folder, pluginsDir, agent: 'codex', grants: new Grants(), mcpServers: [{ url: '', headers: [] }] }, fake.make(), (e) => {
      events.push(e)
      if (e.type === 'permissionRequest') turn.respond(e.requestId, decision)
    })
    await turn.done
    await rm(dir, { recursive: true, force: true })
    return { path, outcome, events, card: events.find((e) => e.type === 'permissionRequest') as any }
  }

  test('one in the project is sent for review, with the text from before', async () => {
    const t = await edit((folder) => join(folder, 'a.txt'), 'allow', 'old')
    expect(t.events.filter((e) => e.type === 'fileWillChange' || e.type === 'fileChanged')).toMatchObject([
      { type: 'fileWillChange', path: t.path, before: 'old' },
      { type: 'fileChanged', path: t.path },
    ])
  })

  test('one in a plugin carries the same warning as Claude’s, and can be allowed for that plugin', async () => {
    const t = await edit((_folder, plugins) => join(plugins, 'notes', 'index.js'), 'deny')
    expect(t.card).toMatchObject({ pluginEdit: { plugin: 'notes' } })
    expect(t.outcome).toBe('cancel')
  })

  test('Tinkr’s settings file is refused without asking', async () => {
    const t = await edit((_folder, plugins) => join(plugins, '..', 'settings.json'), 'allow', '{}')
    expect(t.card).toBeUndefined()
    expect(t.outcome).toBe('cancel')
  })
})
