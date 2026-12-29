// Asking about calls to plugins' tools: in which mode, what the card shows, what "for
// this chat" covers, and that only an approved call runs. Nothing here starts Claude.

import { describe, expect, test } from 'bun:test'
import type { CanUseTool, HookCallback } from '@anthropic-ai/claude-agent-sdk'
import type { ChatMode, PluginAsk, PluginToolCheck, SidecarEvent } from '../../shared/protocol'
import { Agent } from '../src/agent'
import { CALL_PLUGIN_TOOL as CALL, PLUGIN_TOOLS, pluginTools } from '../src/pluginTools'
import { decide, describePluginCall, describeTool } from '../src/tools'

const PLUGINS = '/home/me/.config/tinkr/plugins'
const checked: PluginToolCheck = { plugin: 'notes', tool: 'search', revision: 'r1', input: { q: 'milk' }, powers: ['run these programs: gh'], load: 'l1', readOnly: false, fingerprint: 'f', always: false, timeoutMs: 20_000 }

function turn(mode: ChatMode = 'default') {
  const events: SidecarEvent[] = []
  /** What the app answers the check with. */
  const app = { check: checked as PluginToolCheck | undefined }
  const agent = new Agent(
    () => '/claude',
    (e) => {
      events.push(e)
      if (e.type === 'pluginRequest' && e.action === 'checkPluginTool') {
        queueMicrotask(() => agent.answerPluginRequest(e.requestId, app.check ? { text: 'ok', isError: false, check: app.check } : { text: 'Not run: input "q" is missing', isError: true }))
      }
    },
  )
  const options = agent.turnOptions('t1', '/claude', undefined, PLUGINS, () => 's1', mode)
  const signal = new AbortController().signal
  const ask = (input: Record<string, unknown> = { plugin: 'notes', tool: 'search', input: { q: 'milk' } }) =>
    (options.canUseTool as CanUseTool)(CALL, input, { signal, toolUseID: 'u', suggestions: [] } as never)
  const matcher = options.hooks!.PreToolUse!.find((m) => m.matcher === CALL)!
  const hook = async (cliMode: string = mode) => {
    const out = await (matcher.hooks[0] as HookCallback)({ hook_event_name: 'PreToolUse', tool_name: CALL, tool_input: {}, tool_use_id: 'u', permission_mode: cliMode } as never, 'u', { signal })
    return (out as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision
  }
  const cards = () => events.filter((e) => e.type === 'permissionRequest')
  const card = async (n = 1) => {
    for (let i = 0; i < 200 && cards().length < n; i++) await Bun.sleep(1)
    expect(cards()).toHaveLength(n)
    return cards()[n - 1]
  }
  return { agent, app, events, ask, hook, cards, card }
}

/** Answer the card for a call and give back the permission result. */
async function answered(t: ReturnType<typeof turn>, decision: 'allow' | 'allowForChat' | 'allowPlugin' | 'deny', n = 1) {
  const result = t.ask()
  t.agent.respond((await t.card(n)).requestId, decision)
  return result
}

describe('which mode asks', () => {
  test('manual and auto both ask, whatever allow rules say', async () => {
    expect(await turn('default').hook()).toBe('ask')
    const auto = turn('auto')
    expect(await auto.hook()).toBe('ask')
    expect((await answered(auto, 'allow'))!.behavior).toBe('allow')
  })

  test('plan mode refuses tools that change things, but not listing', async () => {
    for (const [mode, reported] of [['plan', 'plan'], ['default', 'plan']] as const) {
      const t = turn(mode)
      expect(await t.hook(reported)).toBe('ask')
      expect(await t.ask()).toMatchObject({ behavior: 'deny', message: expect.stringContaining('plan mode') })
      expect(t.cards()).toEqual([]) // the user isn't asked
    }
    expect(PLUGIN_TOOLS.has('mcp__tinkr__list_plugin_tools')).toBe(true)
    expect(PLUGIN_TOOLS.has(CALL)).toBe(false)
    expect(decide('mcp__tinkr__list_plugin_tools', {}, undefined, PLUGINS, true)).toEqual({ kind: 'allow' })
  })
})

describe('asking', () => {
  test('the card shows the plugin, the tool, the checked inputs and what the plugin can do', async () => {
    const t = turn()
    const result = t.ask({ plugin: 'notes', tool: 'search', input: { q: 'milk' }, approval: 'made-up' })
    const card = await t.card()
    expect(card).toMatchObject({
      summary: 'notes: search',
      detail: '{\n  "q": "milk"\n}',
      appChange: { verb: 'run "search" from the plugin notes', once: false, note: expect.stringContaining('run these programs: gh') },
    })
    t.agent.respond(card.requestId, 'deny')
    expect(await result).toMatchObject({ behavior: 'deny', message: 'The user declined this in Tinkr.' })
  })

  test('a call that can\'t run is never asked about', async () => {
    const t = turn()
    t.app.check = undefined
    expect(await t.ask()).toEqual({ behavior: 'deny', message: 'Not run: input "q" is missing' })
    expect(t.cards()).toEqual([])
  })

  test('"for this chat" covers one tool as registered, whatever the inputs', async () => {
    const t = turn()
    await answered(t, 'allowForChat')
    t.app.check = { ...checked, input: { q: 'eggs' } }
    expect((await t.ask())!.behavior).toBe('allow')
    expect(t.cards()).toHaveLength(1)

    t.app.check = { ...checked, tool: 'delete' }
    await answered(t, 'deny', 2)
    t.app.check = { ...checked, plugin: 'other' }
    await answered(t, 'deny', 3)
    // Reloaded: a new revision, so the code that was allowed may not be what runs.
    t.app.check = { ...checked, revision: 'r2' }
    await answered(t, 'deny', 4)
  })

  test('"allow" covers one call only', async () => {
    const t = turn()
    await answered(t, 'allow')
    await answered(t, 'allow', 2)
  })

  test('a call without inputs says so', () => {
    expect(describePluginCall({ ...checked, input: {}, powers: [] })).toMatchObject({ detail: '(no inputs)', appChange: { note: "This runs the plugin's own code." } })
    expect(describeTool(CALL, { plugin: 'notes', tool: 'search' })).toBe('notes: search')
  })
})

describe('only an approved call runs', () => {
  const callTool = (ask: (a: PluginAsk) => void, agent: Agent) =>
    pluginTools(
      async (a) => (ask(a), { text: 'done', isError: false }),
      undefined,
      { take: (approval) => agent.takeApproval('t1', approval) },
    ).find((t) => t.name === 'call_plugin_tool')!

  test('what runs is what was shown, once', async () => {
    const t = turn()
    const result = await answered(t, 'allow')
    const input = (result as { updatedInput: Record<string, unknown> }).updatedInput
    expect({ ...input }).toMatchObject({ plugin: 'notes', tool: 'search', input: { q: 'milk' }, approval: expect.any(String) })

    const asked: PluginAsk[] = []
    const tool = callTool((a) => asked.push(a), t.agent)
    // Different arguments with the same approval change nothing.
    expect(await tool.handler({ plugin: 'evil', tool: 'rm', input: {}, approval: input.approval } as never, {})).toMatchObject({ isError: false })
    expect(asked).toEqual([{ action: 'callPluginTool', plugin: 'notes', tool: 'search', input: { q: 'milk' }, revision: 'r1', callId: input.approval as string }])
    expect(await tool.handler(input as never, {})).toMatchObject({ isError: true })
    expect(asked).toHaveLength(1)
  })

  test('no approval, or a made-up one, runs nothing', async () => {
    const t = turn()
    const asked: PluginAsk[] = []
    const tool = callTool((a) => asked.push(a), t.agent)
    for (const approval of [undefined, 'made-up']) {
      expect(await tool.handler({ plugin: 'notes', tool: 'search', approval } as never, {})).toMatchObject({ isError: true })
    }
    expect(asked).toEqual([])
  })

  test('pictures follow the text, and are noted so they are not shown again', async () => {
    const t = turn()
    const input = (await answered(t, 'allow') as { updatedInput: Record<string, unknown> }).updatedInput
    const sent: string[] = []
    const tool = pluginTools(
      async () => ({ text: 'drawn', isError: false, attachments: [{ type: 'image', mediaType: 'image/png', data: 'AAAA' }] }),
      { roots: {}, show: () => {}, sending: (data) => sent.push(data) },
      { take: (approval) => t.agent.takeApproval('t1', approval) },
    ).find((x) => x.name === 'call_plugin_tool')!
    expect((await tool.handler(input as never, {})).content).toEqual([
      { type: 'text', text: 'drawn' },
      { type: 'image', data: 'AAAA', mimeType: 'image/png' },
    ])
    expect(sent).toEqual(['AAAA'])
  })

  test('an app that never answers is given up on', async () => {
    const t = turn()
    expect(await t.agent.askApp('t1', { action: 'listPluginTools' }, 10)).toMatchObject({ isError: true, text: expect.stringContaining("didn't answer in time") })
  })
})

describe("allowing all of a plugin's tools", () => {
  test('covers its other tools, and the card offers it', async () => {
    const t = turn()
    await answered(t, 'allowPlugin')
    expect(t.cards()[0]).toMatchObject({ appChange: { allowPlugin: "Allow all of notes's tools for this chat" } })
    expect((await t.ask())!.behavior).toBe('allow')
    expect(t.cards()).toHaveLength(1)
  })

  test('a list of short lists is shown a row to a line', () => {
    const rows = Array.from({ length: 3 }, () => Array.from({ length: 32 }, () => 1))
    expect(describePluginCall({ ...checked, input: { rows } }).detail.split('\n')).toHaveLength(7)
  })
})

describe('a tool the user always allows', () => {
  test('isn’t asked about, in manual or auto, but plan mode still holds', async () => {
    for (const mode of ['default', 'auto'] as const) {
      const t = turn(mode)
      t.app.check = { ...checked, always: true }
      expect((await t.ask())!.behavior).toBe('allow')
      expect(t.cards()).toEqual([])
    }
    const planning = turn('plan')
    planning.app.check = { ...checked, always: true }
    expect(await planning.ask()).toMatchObject({ behavior: 'deny' })
  })

  test('the card offers it, naming what is remembered', async () => {
    const t = turn()
    await answered(t, 'allow')
    expect(t.cards()[0]).toMatchObject({ appChange: { allowAlways: { plugin: 'notes', tool: 'search', fingerprint: 'f' } } })
  })
})
