// The browser tools' permission: Tinkr asks before every call, whichever agent made it
// and in whatever mode, and a call runs only for the site the user was shown. Nothing
// here starts an agent.

import { describe, expect, test } from 'bun:test'
import type { CanUseTool, HookCallback } from '@anthropic-ai/claude-agent-sdk'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { ChatMode, PermissionDecision, SidecarEvent } from '../../shared/protocol'
import type { Env } from '../src/acp/agents'
import { ChatStore } from '../src/acp/chatStore'
import type { Transport } from '../src/acp/connection'
import { AcpRunner } from '../src/acp/runner'
import { Agent } from '../src/agent'
import { BROWSER_SCREENSHOT_TOOL, BROWSER_TOOLS, BROWSER_TOOL_NAMES, browserTools, describeBrowserCall } from '../src/browserTools'
import { decide } from '../src/tools'

const PLUGINS = '/home/me/.config/tinkr/plugins'
const LOCAL = 'http://localhost:3000/'

describe('what a card says', () => {
  test('every call is asked about, even in auto mode', () => {
    for (const name of BROWSER_TOOL_NAMES) expect(describeBrowserCall(name, LOCAL).appChange).toMatchObject({ askInAuto: true, kept: true })
  })

  test('a site on the internet is opened once at a time; the rest are allowed per site', () => {
    expect(describeBrowserCall('browser_open', 'https://example.com/?q=1')).toMatchObject({ grant: null, appChange: { once: true } })
    expect(describeBrowserCall('browser_open', LOCAL)).toMatchObject({ grant: 'browser_open:http://localhost:3000', appChange: { once: false } })
    expect(describeBrowserCall('browser_read', 'https://example.com/a').grant).toBe('browser_read:https://example.com')
    expect(describeBrowserCall('browser_console', 'https://example.com/a').grant).not.toBe(describeBrowserCall('browser_read', 'https://example.com/a').grant)
  })
})

/** A Claude turn, with an app that answers where the browser is. */
function claude(mode: ChatMode = 'default') {
  const events: SidecarEvent[] = []
  const app = { page: LOCAL, password: false }
  const agent = new Agent(
    () => '/claude',
    (e) => {
      events.push(e)
      if (e.type === 'pluginRequest' && e.action === 'browserPage') queueMicrotask(() => agent.answerPluginRequest(e.requestId, { text: '', isError: false, page: app.page, password: app.password }))
    },
  )
  const options = agent.turnOptions('t1', '/claude', undefined, PLUGINS, () => 's1', mode)
  const signal = new AbortController().signal
  const cards = () => events.filter((e) => e.type === 'permissionRequest')
  const call = async (name: string, decision?: PermissionDecision, input: Record<string, unknown> = {}) => {
    const before = cards().length
    const result = (options.canUseTool as CanUseTool)(`mcp__tinkr__${name}`, input, { signal, toolUseID: 'u', suggestions: [] } as never)
    if (decision) {
      for (let i = 0; i < 200 && cards().length === before; i++) await Bun.sleep(1)
      agent.respond(cards().at(-1)!.requestId, decision)
    }
    return (await result) as any
  }
  return { agent, app, options, cards, call, signal }
}

describe('Claude', () => {
  test('is asked in every mode, whatever the allow rules say', async () => {
    for (const mode of ['default', 'auto', 'plan'] as const) {
      for (const name of BROWSER_TOOLS) expect(decide(name, {}, undefined, PLUGINS, mode === 'plan')).toMatchObject({ kind: 'ask', browser: true })
      const t = claude(mode)
      const matcher = t.options.hooks!.PreToolUse!.find((m) => m.matcher?.includes('browser_read'))!
      const out = (await (matcher.hooks[0] as HookCallback)({ hook_event_name: 'PreToolUse', tool_name: 'mcp__tinkr__browser_read', tool_input: {}, tool_use_id: 'u', permission_mode: mode } as never, 'u', { signal: t.signal })) as any
      expect(out.hookSpecificOutput.permissionDecision).toBe('ask')
    }
  })

  test('an approval runs one call of that tool, for the site shown', async () => {
    const t = claude()
    const result = await t.call('browser_read', 'allow', { approval: 'made-up' })
    const { approval } = result.updatedInput
    expect(t.agent.takePage('t1', approval, 'browser_screenshot')).toBeUndefined()
    expect(t.agent.takePage('t1', approval, 'browser_read')).toEqual({ action: 'browserRead', origin: 'http://localhost:3000' })
    expect(t.agent.takePage('t1', approval, 'browser_read')).toBeUndefined()
  })

  // Claude Code checks what the permission check hands back against the tool's schema.
  test('an allowed call keeps its inputs, so the tool accepts it', async () => {
    const tools = browserTools(async () => ({ text: '', isError: false }), () => {}, { take: () => undefined })
    const calls: [string, Record<string, unknown>][] = [
      ['browser_open', { url: LOCAL }],
      ['browser_click', { ref: 3 }],
      ['browser_type', { ref: 4, text: 'hi', submit: true }],
      ['browser_scroll', { direction: 'down' }],
      ['browser_js', { code: 'document.title' }],
    ]
    for (const [name, input] of calls) {
      const { updatedInput } = await claude().call(name, 'allow', input)
      expect(updatedInput).toMatchObject(input)
      expect(z.object(tools.find((t) => t.name === name)!.inputSchema).safeParse(updatedInput).success).toBe(true)
    }
  })

  test('"for this chat" covers one tool on one site', async () => {
    const t = claude()
    await t.call('browser_read', 'allowForChat')
    expect((await t.call('browser_read')).behavior).toBe('allow')
    expect(t.cards()).toHaveLength(1)
    t.app.page = 'https://bank.example/'
    expect((await t.call('browser_read', 'deny')).behavior).toBe('deny')
    t.app.page = LOCAL
    expect((await t.call('browser_console', 'deny')).behavior).toBe('deny')
    expect(t.cards()).toHaveLength(3)
  })

  test('clicking and typing share one permission per site, and the card says what', async () => {
    const t = claude()
    await t.call('browser_click', 'allowForChat', { ref: 3 })
    const typed = await t.call('browser_type', undefined, { ref: 4, text: 'hi' })
    expect(t.cards()).toHaveLength(1)
    expect(t.agent.takePage('t1', typed.updatedInput.approval, 'browser_type')).toEqual({ action: 'browserType', origin: 'http://localhost:3000', ref: 4, text: 'hi', submit: false, who: 'Claude', allowPassword: false })
    t.app.page = 'https://bank.example/'
    expect((await t.call('browser_click', 'deny', { ref: 1 })).behavior).toBe('deny')
    expect(describeBrowserCall('browser_type', 'https://bank.example/', { ref: 1, text: 'x' }, '[1] text field "Amount"')).toMatchObject({ line: expect.stringContaining('Type "x" into [1] text field "Amount"'), appChange: { note: expect.stringContaining('acts as you') } })
  })

  test('JavaScript "for this chat" covers any script on one site, and nothing else', async () => {
    const t = claude()
    await t.call('browser_js', 'allowForChat', { code: '1' })
    expect((await t.call('browser_js', undefined, { code: '2' })).behavior).toBe('allow')
    expect(t.cards()).toHaveLength(1)
    t.app.page = 'https://bank.example/'
    expect((await t.call('browser_js', 'deny', { code: '2' })).behavior).toBe('deny')
    t.app.page = LOCAL
    expect((await t.call('browser_click', 'deny', { ref: 1 })).behavior).toBe('deny')
    expect(t.cards()).toHaveLength(3)
  })

  test('allowing clicking or reading does not allow JavaScript', async () => {
    const t = claude()
    await t.call('browser_click', 'allowForChat', { ref: 3 })
    await t.call('browser_read', 'allowForChat')
    expect((await t.call('browser_js', 'deny', { code: '1' })).behavior).toBe('deny')
    expect(t.cards()).toHaveLength(3)
  })

  test('JavaScript is asked about, bypass or not, until allowed, and shows the code', async () => {
    expect(describeBrowserCall('browser_js', LOCAL, { code: 'document.title' })).toMatchObject({ grant: 'browser_js:http://localhost:3000', appChange: { once: false }, line: expect.stringContaining('document.title') })
    for (const mode of ['default', 'bypass'] as const) {
      const t = claude(mode)
      await t.call('browser_js', 'allow', { code: '1' })
      await t.call('browser_js', 'allow', { code: '1' })
      expect(t.cards()).toHaveLength(2)
    }
  })

  test('a password field or a variable is asked every time, bypass or not', async () => {
    process.env.TINKR_TEST_SECRET = 'hunter2'
    for (const mode of ['default', 'bypass'] as const) {
      const t = claude(mode)
      t.app.password = true
      const first = await t.call('browser_type', 'allow', { ref: 4, env: 'TINKR_TEST_SECRET' })
      await t.call('browser_type', 'allow', { ref: 4, env: 'TINKR_TEST_SECRET' })
      expect(t.cards()).toHaveLength(2)
      // The value goes to the app, not onto the card or back to the agent.
      expect(JSON.stringify([t.cards(), first])).not.toContain('hunter2')
      expect(t.agent.takePage('t1', first.updatedInput.approval, 'browser_type')).toMatchObject({ text: 'hunter2', allowPassword: true })
    }
    const t = claude()
    await t.call('browser_click', 'allowForChat', { ref: 1 })
    expect((await t.call('browser_type', 'deny', { ref: 2, env: 'TINKR_TEST_SECRET' })).behavior).toBe('deny')
    expect((await t.call('browser_type', undefined, { ref: 2, env: 'TINKR_NOT_SET' })).message).toContain("isn't set")
    delete process.env.TINKR_TEST_SECRET
  })

  test('nothing to ask about: no page, or not a web address', async () => {
    const t = claude()
    t.app.page = ''
    expect((await t.call('browser_read')).message).toContain('browser_open')
    expect((await t.call('browser_open', undefined, { url: 'file:///C:/x' })).message).toContain('http')
    expect(t.cards()).toEqual([])
  })
})

/**
 * Another agent's turn, end to end: the fake agent calls Tinkr's server over HTTP while
 * the prompt runs, as the real ones do, without having asked anything itself.
 */
async function acp(calls: { name: string; args?: object }[], decisions: PermissionDecision[]) {
  const results: any[] = []
  let listed: string[] = []
  let mcp: any
  let promptId = 0
  const queue: string[] = []
  let wake = () => {}
  let dead = false
  const send = (m: object) => {
    queue.push(JSON.stringify(m) + '\n')
    wake()
  }
  const rpc = async (body: object) =>
    (await (await fetch(mcp.url, { method: 'POST', headers: { Authorization: mcp.headers[0].value, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as any
  const transport: Transport = {
    write(line) {
      const m = JSON.parse(line)
      queueMicrotask(async () => {
        if (m.method === 'session/new') {
          mcp = m.params.mcpServers[0]
          send({ id: m.id, result: { sessionId: 's1' } })
        } else if (m.method === 'session/prompt') {
          promptId = m.id
          listed = (await rpc({ id: 1, method: 'tools/list' })).result.tools.map((t: any) => t.name)
          for (const [i, c] of calls.entries()) results.push((await rpc({ id: i + 2, method: 'tools/call', params: { name: c.name, arguments: c.args ?? {} } })).result)
          send({ id: promptId, result: { stopReason: 'end_turn' } })
        } else send({ id: m.id, result: {} })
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
  const dir = await mkdtemp(join(tmpdir(), 'tinkr-browser-'))
  const env: Env = { platform: 'win32', home: '/home', which: () => '/bin/x', exists: () => true }
  const events: SidecarEvent[] = []
  const asked: string[] = []
  const sent: any[] = []
  let finished = () => {}
  const done = new Promise<void>((resolve) => (finished = resolve))
  const chats = new ChatStore(dir)
  const runner = new AcpRunner(
    (e) => {
      events.push(e)
      if (e.type === 'pluginRequest') {
        asked.push(e.action)
        sent.push(e)
        const report =
          e.action === 'browserPage'
            ? { text: '', isError: false, page: LOCAL }
            : { text: `did ${e.action}`, isError: false, ...(e.action === 'browserScreenshot' ? { image: { mediaType: 'image/png', data: 'AAAA' } } : {}) }
        queueMicrotask(() => runner.answerApp(e.requestId, report))
      }
      if (e.type === 'permissionRequest') queueMicrotask(() => runner.respond(e.requestId, decisions.shift() ?? 'deny'))
      if (e.type === 'turnFinished') finished()
    },
    env,
    () => transport,
    chats,
  )
  await runner.send({ turnId: 't1', agent: 'codex', sessionId: null, text: 'look', cwd: dir })
  await done
  const saved = await chats.read('s1')
  await rm(dir, { recursive: true, force: true })
  return { results, listed, events, asked, sent, saved, cards: events.filter((e) => e.type === 'permissionRequest') }
}

describe('the other agents', () => {
  test("a click carries the agent's own name, whatever the call says", async () => {
    const t = await acp([{ name: 'browser_click', args: { ref: 2, who: 'Claude' } }], ['allow'])
    expect(t.sent.find((a) => a.action === 'browserClick')).toMatchObject({ ref: 2, who: 'Codex' })
  })

  test('are offered the same tools, and Tinkr asks before each runs', async () => {
    const t = await acp([{ name: 'browser_open', args: { url: LOCAL } }, { name: 'browser_read' }], ['allow', 'deny'])
    expect(t.listed).toEqual(['tinkr_help', 'card_help', 'query_data', 'reload_card', 'show', 'run_command', ...BROWSER_TOOL_NAMES])
    expect(t.cards).toHaveLength(2)
    expect(t.cards[0]).toMatchObject({ toolName: 'mcp__tinkr__browser_open', summary: LOCAL, appChange: { verb: 'open a page on this computer', kept: true } })
    expect(t.results[0]).toEqual({ content: [{ type: 'text', text: 'did browserOpen' }] })
    expect(t.results[1]).toMatchObject({ isError: true, content: [{ text: 'The user declined this in Tinkr.' }] })
    // The refused read never reached the app.
    expect(t.asked).toEqual(['browserPage', 'browserOpen', 'browserPage'])
  })

  test('"for this chat" is remembered, and a picture is shown and kept', async () => {
    const t = await acp([{ name: 'browser_screenshot' }, { name: 'browser_screenshot' }], ['allowForChat'])
    expect(t.cards).toHaveLength(1)
    expect(t.results[1].content[1]).toEqual({ type: 'image', data: 'AAAA', mimeType: 'image/png' })
    expect(t.events.filter((e) => e.type === 'artifact')).toHaveLength(2)
    expect(t.saved!.items.filter((i) => i.kind === 'artifact')).toHaveLength(2)
  })
})

test("the browser screenshot is the tool the agent notes as showing a picture, so a reopened chat puts it back after the call", () => {
  expect(BROWSER_SCREENSHOT_TOOL).toBe('mcp__tinkr__browser_screenshot')
  expect(BROWSER_TOOLS.has(BROWSER_SCREENSHOT_TOOL)).toBe(true)
})
