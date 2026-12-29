// Claude changing settings and turning plugins on and off: what is asked about, in
// which mode. Nothing here starts Claude.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CanUseTool, HookCallback } from '@anthropic-ai/claude-agent-sdk'
import { GUARDED_SETTINGS, type ChatMode, type SidecarEvent } from '../../shared/protocol'
import { Agent } from '../src/agent'
import { CHANGE_SETTING_TOOL as CHANGE, CHANGE_TOOLS, LAYOUT_TOOL as LAYOUT, PLUGIN_TOOLS, DELETE_CHAT_TOOL, RENAME_CHAT_TOOL, SET_PLUGIN_TOOL as TOGGLE, START_CHAT_TOOL, pluginTools } from '../src/pluginTools'
import { decide, describeChange, describeTool } from '../src/tools'

let plugins: string
beforeAll(() => {
  plugins = mkdtempSync(join(tmpdir(), 'tinkr-settings-'))
  const manifest = (name: string, text: string) => {
    mkdirSync(join(plugins, name))
    writeFileSync(join(plugins, name, 'plugin.json'), text)
  }
  manifest('calm', JSON.stringify({ name: 'calm', permissions: ['ui', 'fs'] }))
  manifest('terminal', JSON.stringify({ name: 'terminal', permissions: ['pty'] }))
  manifest('startup', JSON.stringify({ name: 'startup', permissions: ['pty:startup'] }))
  manifest('runner', JSON.stringify({ name: 'runner', permissions: ['run:gh'] }))
  manifest('broken', '{ not json')
})
afterAll(() => rmSync(plugins, { recursive: true, force: true }))

describe('the tools', () => {
  test('looking is free; changing is asked about, and refused while planning', () => {
    expect([...CHANGE_TOOLS]).toEqual(['mcp__tinkr__change_setting', 'mcp__tinkr__set_plugin_enabled', 'mcp__tinkr__screenshot', 'mcp__tinkr__record', 'mcp__tinkr__change_layout', 'mcp__tinkr__move_pointer', 'mcp__tinkr__start_chat', 'mcp__tinkr__rename_chat', 'mcp__tinkr__run_command', 'mcp__tinkr__move_chat', 'mcp__tinkr__message_chat', 'mcp__tinkr__delete_chat', 'mcp__tinkr__change_project', 'mcp__tinkr__change_schedule', 'mcp__tinkr__change_chat', 'mcp__tinkr__open_file', 'mcp__tinkr__export_zip', 'mcp__tinkr__hand_off'])
    for (const name of CHANGE_TOOLS) {
      expect(PLUGIN_TOOLS.has(name)).toBe(false)
      expect(decide(name, {}, undefined, plugins)).toEqual({ kind: 'ask', appChange: true })
      // A picture changes nothing, so plan mode still lets the user be asked (see screenshot.test.ts).
      if (name.endsWith('screenshot') || name.endsWith('record')) continue
      expect(decide(name, {}, undefined, plugins, true)).toMatchObject({ kind: 'deny', message: expect.stringContaining('plan mode') })
    }
    expect(decide('mcp__tinkr__list_settings', {}, undefined, plugins, true)).toEqual({ kind: 'allow' })
  })

  test('pass their arguments to the app', async () => {
    const asked: unknown[] = []
    const tools = pluginTools(async (ask) => {
      asked.push(JSON.parse(JSON.stringify(ask))) // as it goes over the wire
      return { text: 'ok', isError: false }
    })
    const call = (name: string, args: object) => tools.find((t) => t.name === name)!.handler(args as never, {})
    await call('list_plugins', {})
    await call('list_settings', { plugin: 'calm' })
    await call('change_setting', { key: 'appearance.theme', value: 'dusk' })
    await call('change_setting', { key: 'size', plugin: 'calm' })
    await call('set_plugin_enabled', { name: 'calm', enabled: false })
    expect(asked).toEqual([
      { action: 'listPlugins' },
      { action: 'listSettings', name: 'calm' },
      { action: 'changeSetting', key: 'appearance.theme', value: 'dusk' },
      { action: 'changeSetting', key: 'size', name: 'calm' },
      { action: 'setPluginEnabled', name: 'calm', enabled: false },
    ])
  })

  test('a change reads as one line', () => {
    expect(describeTool(CHANGE, { key: 'appearance.theme', value: 'dusk' })).toBe('appearance.theme → "dusk"')
    expect(describeTool(CHANGE, { key: 'size', plugin: 'calm' })).toBe('calm: size → its default')
    expect(describeTool(TOGGLE, { name: 'calm', enabled: true })).toBe('calm: turn on')
    expect(describeTool('mcp__tinkr__list_settings', { plugin: 'calm' })).toBe('calm')
  })
})

describe('layout changes', () => {
  test('read as one line, and are never guarded', async () => {
    expect(describeTool(LAYOUT, { op: 'resize', panel: 'files', width: 300 })).toBe('resize files: width 300')
    expect(describeTool(LAYOUT, { op: 'move', panel: 'files', to: 'chat', side: 'left' })).toBe('move files to the left of chat')
    expect(describeTool(LAYOUT, { op: 'move', panel: 'files', side: 'bottom' })).toBe('move files to the bottom edge')
    expect(describeTool(LAYOUT, { op: 'use_layout', layout: 'editor' })).toBe('switch to the layout editor')
    expect(await describeChange(LAYOUT, { op: 'close', panel: 'files' }, plugins)).toMatchObject({
      line: 'close files',
      appChange: { verb: 'change the panel layout', once: false },
    })
  })

  test('one for every chat is asked about each time, with the box that keeps it to this chat', async () => {
    expect(await describeChange(LAYOUT, { op: 'close', panel: 'files', scope: 'window' }, plugins)).toMatchObject({
      line: 'close files, for every chat',
      appChange: { verb: 'change the panel layout', once: true, layoutScope: true },
    })
    expect((await describeChange(LAYOUT, { op: 'float', panel: 'files', scope: 'window' }, plugins)).appChange).toMatchObject({ once: true, layoutScope: true })
    // Without `scope` it is for this chat: no box, and "for this chat" is offered.
    const own = await describeChange(LAYOUT, { op: 'move', panel: 'files', side: 'left' }, plugins)
    expect(own.appChange.once).toBe(false)
    expect(own.appChange.layoutScope).toBeUndefined()
  })

  test('another chat’s panels are asked about each time, with no box for every chat', async () => {
    const other = await describeChange(LAYOUT, { op: 'close', panel: 'studio', chat_id: 'abc' }, plugins)
    expect(other.appChange).toMatchObject({ verb: "change another chat's panels", once: true })
    expect(other.appChange.layoutScope).toBeUndefined()
  })

  test('"allow for this chat" covers the layout only, not settings', async () => {
    const events: SidecarEvent[] = []
    const agent = new Agent(() => '/claude', (e) => events.push(e))
    const options = agent.turnOptions('t1', '/claude', undefined, plugins, () => 's1', 'default')
    const signal = new AbortController().signal
    const ask = (tool: string, input: Record<string, unknown>) =>
      (options.canUseTool as CanUseTool)(tool, input, { signal, toolUseID: 'u', suggestions: [] } as never)
    const card = async (n: number) => {
      const requests = () => events.filter((e) => e.type === 'permissionRequest')
      for (let i = 0; i < 200 && requests().length < n; i++) await Bun.sleep(1)
      expect(requests()).toHaveLength(n)
      return requests()[n - 1]
    }
    const first = ask(LAYOUT, { op: 'close', panel: 'files' })
    agent.respond((await card(1)).requestId, 'allowForChat')
    await first
    expect(await ask(LAYOUT, { op: 'show', panel: 'files' })).toMatchObject({ behavior: 'allow' })

    const setting = ask(CHANGE, { key: 'appearance.theme', value: 'dusk' })
    const second = await card(2)
    expect(second).toMatchObject({ appChange: { verb: 'change a Tinkr setting' } })
    agent.respond(second.requestId, 'deny')
    await setting
  })
})

describe('which changes are guarded', () => {
  const guarded = async (tool: string, input: object) => (await describeChange(tool, input, plugins)).appChange.once

  test('turning a plugin on, but not off', async () => {
    expect(await guarded(TOGGLE, { name: 'calm', enabled: true })).toBe(true)
    expect(await guarded(TOGGLE, { name: 'calm', enabled: false })).toBe(false)
  })

  test('the settings that widen what Claude or plugins may do', async () => {
    for (const key of GUARDED_SETTINGS) expect(await guarded(CHANGE, { key, value: true })).toBe(true)
    expect(await guarded(CHANGE, { key: 'appearance.theme', value: 'dusk' })).toBe(false)
  })

  test("a plugin's settings, if it runs commands or that can't be told", async () => {
    expect(await guarded(CHANGE, { plugin: 'calm', key: 'x', value: 1 })).toBe(false)
    for (const plugin of ['terminal', 'startup', 'runner', 'broken', 'missing', '../calm', 'calm/../calm', '..']) {
      expect(await guarded(CHANGE, { plugin, key: 'x', value: 1 })).toBe(true)
    }
    expect((await describeChange(CHANGE, { plugin: 'calm', key: 'x' }, undefined)).appChange.once).toBe(true)
  })

  test('the card says what and why', async () => {
    expect(await describeChange(TOGGLE, { name: 'calm', enabled: true }, plugins)).toEqual({
      appChange: { verb: 'turn on the plugin calm', once: true, note: expect.stringContaining('runs inside Tinkr') },
      line: 'calm: turn on',
    })
    expect(await describeChange(CHANGE, { key: 'chat.fontSize', value: 16 }, plugins)).toEqual({
      appChange: { verb: 'change a Tinkr setting', once: false },
      line: 'chat.fontSize → 16',
    })
  })
})

describe('a turn', () => {
  function turn(mode: ChatMode = 'default') {
    const events: SidecarEvent[] = []
    const agent = new Agent(() => '/claude', (e) => events.push(e))
    const options = agent.turnOptions('t1', '/claude', undefined, plugins, () => 's1', mode)
    const signal = new AbortController().signal
    const ask = (tool: string, input: Record<string, unknown>) =>
      (options.canUseTool as CanUseTool)(tool, input, { signal, toolUseID: 'u', suggestions: [] } as never)
    const matcher = options.hooks!.PreToolUse!.find((m) => m.matcher === [...CHANGE_TOOLS].join('|'))!
    const hook = async (tool: string, input: object, cliMode: string = mode) => {
      const out = await (matcher.hooks[0] as HookCallback)(
        { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, tool_use_id: 'u', permission_mode: cliMode } as never,
        'u',
        { signal },
      )
      return (out as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision
    }
    const requests = () => events.filter((e) => e.type === 'permissionRequest')
    /** Wait for the question: describing a change may read a file first. */
    const nextRequest = async (n: number) => {
      for (let i = 0; i < 200 && requests().length < n; i++) await Bun.sleep(1)
      expect(requests()).toHaveLength(n)
      return requests()[n - 1]
    }
    return { agent, ask, hook, requests, nextRequest }
  }
  const theme = { key: 'appearance.theme', value: 'dusk' }

  test('manual mode asks; auto mode lets ordinary changes through, but not guarded ones', async () => {
    expect(await turn('default').hook(CHANGE, theme)).toBe('ask')
    const auto = turn('auto')
    expect(await auto.hook(CHANGE, theme)).toBe('allow')
    expect(await auto.hook(TOGGLE, { name: 'calm', enabled: false })).toBe('allow')
    expect(await auto.hook(TOGGLE, { name: 'calm', enabled: true })).toBe('ask')
    expect(await auto.hook(CHANGE, { key: 'plugins.safeMode', value: false })).toBe('ask')
    expect(await auto.hook(CHANGE, { plugin: 'runner', key: 'x', value: 'y' })).toBe('ask')
  })

  test('Tinkr and Claude Code both have to be in auto mode', async () => {
    expect(await turn('auto').hook(CHANGE, theme, 'default')).toBe('ask')
    expect(await turn('default').hook(CHANGE, theme, 'auto')).toBe('ask')
  })

  test('plan mode refuses them, whoever switched to it', async () => {
    expect(await turn('plan').hook(CHANGE, theme)).toBe('deny')
    expect(await turn('default').hook(CHANGE, theme, 'plan')).toBe('deny')
    expect(await turn('plan').ask(CHANGE, theme)).toMatchObject({ behavior: 'deny' })
  })

  test('"allow for this chat" covers ordinary changes only', async () => {
    const { agent, ask, requests, nextRequest } = turn()
    const first = ask(CHANGE, theme)
    const card = await nextRequest(1)
    expect(card).toMatchObject({ summary: 'appearance.theme → "dusk"', appChange: { once: false } })
    agent.respond(card.requestId, 'allowForChat')
    expect(await first).toMatchObject({ behavior: 'allow' })

    expect(await ask(TOGGLE, { name: 'calm', enabled: false })).toMatchObject({ behavior: 'allow' })
    expect(requests()).toHaveLength(1)

    // Even if the app sent "for this chat" for a guarded one, it is asked about again.
    for (const n of [2, 3]) {
      const answer = ask(TOGGLE, { name: 'calm', enabled: true })
      const guarded = await nextRequest(n)
      expect(guarded).toMatchObject({ appChange: { once: true } })
      agent.respond(guarded.requestId, 'allowForChat')
      await answer
    }
  })

  test('declining says so, and allowing edits doesn’t allow changes', async () => {
    const { agent, ask, nextRequest } = turn()
    const plan = ask('Write', { file_path: join(plugins, 'calm', 'index.js') })
    agent.respond((await nextRequest(1)).requestId, 'allowForChat')
    await plan
    const answer = ask(CHANGE, theme)
    agent.respond((await nextRequest(2)).requestId, 'deny')
    expect(await answer).toEqual({ behavior: 'deny', message: 'The user declined this in Tinkr.' })
  })
})

describe('spinning off and renaming chats', () => {
  test('both are asked about, and starting one is asked about in auto mode too', async () => {
    expect(describeTool(START_CHAT_TOOL, { chats: [{ prompt: 'Check the   docs' }], agent: 'codex' })).toBe('codex: Check the docs')
    expect(describeTool(START_CHAT_TOOL, { chats: [{ prompt: 'long', title: 'Docs check' }, { prompt: 'x', title: 'Links' }] })).toBe('claude: Docs check, Links')
    expect(describeTool(RENAME_CHAT_TOOL, { title: 'New name' })).toBe('this chat → New name')
    expect(await describeChange(START_CHAT_TOOL, { chats: [{ prompt: 'x' }] }, plugins)).toMatchObject({ appChange: { verb: 'start another chat', once: true, askInAuto: true } })
    const rename = await describeChange(RENAME_CHAT_TOOL, { title: 'x' }, plugins)
    expect(rename.appChange.askInAuto).toBeUndefined()
    expect(CHANGE_TOOLS.has(START_CHAT_TOOL) && CHANGE_TOOLS.has(RENAME_CHAT_TOOL)).toBe(true)
    // Deleting can't be undone: asked every time, in Auto too, and never "for this chat".
    expect(describeTool(DELETE_CHAT_TOOL, { chat_id: 'abc', delete_nested: true })).toBe('chat abc and the chats inside it')
    expect(await describeChange(DELETE_CHAT_TOOL, { chat_id: 'abc' }, plugins)).toMatchObject({ appChange: { verb: 'delete a chat', once: true, askInAuto: true } })
  })

  test('the tools pass their arguments on to the app', async () => {
    const seen: unknown[] = []
    const tools = pluginTools(async (request) => (seen.push(request), { text: 'ok', isError: false }))
    const run = (name: string, args: Record<string, unknown>) => (tools.find((t) => t.name === name) as any).handler(args, {})
    await run('start_chat', { chats: [{ prompt: 'Do it', title: 'T' }], agent: 'claude' })
    await run('rename_chat', { title: 'New', chat_id: 'abc' })
    await run('delete_chat', { chat_id: 'abc', delete_nested: true })
    await run('delete_chat', { chat_id: 'def' })
    expect(seen).toEqual([
      { action: 'startChat', chats: [{ prompt: 'Do it', title: 'T' }], agent: 'claude' },
      { action: 'renameChat', title: 'New', chatId: 'abc' },
      { action: 'deleteChat', chatId: 'abc', nested: true },
      { action: 'deleteChat', chatId: 'def', nested: false },
    ])
  })
})
