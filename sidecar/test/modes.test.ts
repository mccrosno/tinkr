// Permission modes: what a turn is started with, what Tinkr refuses in every mode, and
// the plan card. Nothing here starts Claude.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CanUseTool, HookCallback } from '@anthropic-ai/claude-agent-sdk'
import type { ChatMode, PermissionDecision, SidecarEvent } from '../../shared/protocol'
import { Agent, toChatMode, toModelOption } from '../src/agent'

const project = join(tmpdir(), 'proj')
const inside = { file_path: join(project, 'tinkr-test-missing.ts') }
const outside = { file_path: join(tmpdir(), 'elsewhere.ts') }

function turn(mode?: ChatMode) {
  const events: SidecarEvent[] = []
  const agent = new Agent(() => '/claude', (e) => events.push(e))
  const options = agent.turnOptions('t1', '/claude', project, undefined, () => 's1', mode)
  const ask = (tool: string, input: Record<string, unknown>) =>
    (options.canUseTool as CanUseTool)(tool, input, { signal: new AbortController().signal, toolUseID: 'u' } as never)
  const hook = (input: Record<string, unknown>, permissionMode: string = mode ?? 'default') =>
    (options.hooks!.PreToolUse![0].hooks[0] as HookCallback)(
      { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: input, tool_use_id: 'u', permission_mode: permissionMode } as never,
      'u',
      { signal: new AbortController().signal },
    )
  const asked = () => events.filter((e) => e.type === 'permissionRequest')
  const answer = (decision: PermissionDecision, note?: string) => agent.respond(asked().at(-1)!.requestId, decision, undefined, note)
  return { events, options, ask, hook, asked, answer }
}

const denied = { hookSpecificOutput: { permissionDecision: 'deny' } }

describe('bypass permissions', () => {
  test('Claude Code stays in manual, and Tinkr answers without a card', async () => {
    const { options, ask, hook, asked, events } = turn('bypass')
    expect(options.permissionMode).toBe('default')
    expect(await hook(inside)).toEqual({}) // still gets a review baseline
    for (const [tool, input] of [['Edit', inside], ['Edit', outside], ['Bash', { command: 'rm -rf x' }], ['WebFetch', { url: 'https://example.com' }]] as const)
      expect(await ask(tool, input)).toMatchObject({ behavior: 'allow' })
    expect(asked()).toEqual([])
    expect(events.map((e) => e.type)).toEqual(['fileWillChange'])
  })

  test('questions still wait for the user, and Tinkr’s refusals still hold', async () => {
    const { ask, asked, answer } = turn('bypass')
    const plan = ask('ExitPlanMode', { plan: '# Do it' })
    expect(asked()).toHaveLength(1)
    answer('deny')
    expect(await plan).toMatchObject({ behavior: 'deny' })
  })
})

describe('permission modes', () => {
  test('a turn starts in the mode it was sent with, manual by default', () => {
    expect(turn().options.permissionMode).toBe('default')
    expect(turn('auto').options.permissionMode).toBe('auto')
    expect(turn('plan').options.permissionMode).toBe('plan')
  })

  test('edits outside the project are asked about whatever the mode would approve', async () => {
    const { hook, events } = turn('auto')
    expect(await hook(outside)).toMatchObject({ hookSpecificOutput: { permissionDecision: 'ask' } })
    expect(await hook(inside)).toEqual({}) // left to auto mode, with a review baseline
    expect(events.map((e) => e.type)).toEqual(['fileWillChange']) // none for the one outside
  })

  test('while planning, edits are refused and get no baseline', async () => {
    const { hook, ask, events } = turn('plan')
    expect(await hook(inside)).toMatchObject(denied)
    expect(await ask('Edit', inside)).toMatchObject({ behavior: 'deny' })
    expect(events).toEqual([])
    // Claude Code can enter plan mode by itself; the hook is told the mode.
    expect(await turn('default').hook(inside, 'plan')).toMatchObject(denied)
  })

  test('manual: "allow for this chat" on a project edit covers later ones, without changing the mode', async () => {
    const { ask, asked, answer } = turn()
    const first = ask('Edit', inside)
    expect(asked()[0]).toMatchObject({ toolName: 'Edit', summary: 'tinkr-test-missing.ts' })
    answer('allowForChat')
    expect(await first).toEqual({ behavior: 'allow', updatedInput: inside })
    expect(await ask('Write', inside)).toMatchObject({ behavior: 'allow' })
    expect(asked()).toHaveLength(1)
  })

  test.each([
    ['allowAuto', 'auto'],
    ['allow', 'default'],
    ['allowForChat', 'default'],
  ] as const)('approving a plan with "%s" goes on in %s mode', async (decision, next) => {
    const { ask, asked, answer, events } = turn('plan')
    const result = ask('ExitPlanMode', { plan: '# Do it' })
    expect(asked()[0]).toMatchObject({ toolName: 'ExitPlanMode', plan: '# Do it' })
    answer(decision)
    expect(await result).toMatchObject({ behavior: 'allow', updatedPermissions: [{ type: 'setMode', mode: next, destination: 'session' }] })
    expect(events).toContainEqual({ type: 'modeChanged', turnId: 't1', mode: next })
    if (decision === 'allowForChat') expect(await ask('Edit', inside)).toMatchObject({ behavior: 'allow' })
  })

  test.each([
    ['rejecting', 'deny', undefined, "rejected this plan. Don't make changes or present another plan"],
    ['rejecting with a blank note', 'deny', '  ', 'rejected this plan'],
    ['revising', 'deny', 'Use the other file', 'wants changes to the plan:\n\nUse the other file\n\nRevise it'],
    ['an answer meant for another card', 'allowAnyFolder', undefined, 'rejected this plan'],
    ['"do it here"', 'doHere', undefined, 'rejected this plan'],
  ] as const)('%s refuses the plan and stays in plan mode', async (_, decision, note, said) => {
    const { ask, answer, hook, events } = turn('plan')
    const result = ask('ExitPlanMode', { plan: 'x' })
    answer(decision, note)
    const reply = await result
    expect(reply).toMatchObject({ behavior: 'deny' })
    expect((reply as { message: string }).message).toContain(said)
    expect(await hook(inside)).toMatchObject(denied)
    expect(events.some((e) => e.type === 'modeChanged')).toBe(false)
  })

  describe('letting auto mode edit plugins', () => {
    let config: string
    let plugins: string
    beforeAll(async () => {
      config = await mkdtemp(join(tmpdir(), 'tinkr-config-'))
      plugins = join(config, 'plugins')
      await mkdir(join(plugins, 'notes', '.claude'), { recursive: true })
      await mkdir(join(config, 'elsewhere'))
      // A link inside a plugin that leads out of it ("junction" needs no rights on Windows).
      await symlink(join(config, 'elsewhere'), join(plugins, 'notes', 'link'), 'junction')
    })
    afterAll(() => rm(config, { recursive: true, force: true }))

    /** What the hook decides for an edit of a file in the config folder. */
    async function decision(file: string, { setting = true, mode = 'auto' as ChatMode, cliMode = mode as string } = {}) {
      const agent = new Agent(() => '/claude', () => {})
      const options = agent.turnOptions('t1', '/claude', undefined, plugins, () => 's1', mode, setting)
      const result = (await (options.hooks!.PreToolUse![0].hooks[0] as HookCallback)(
        { hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: join(config, file) }, tool_use_id: 'u', permission_mode: cliMode } as never,
        'u',
        { signal: new AbortController().signal },
      )) as { hookSpecificOutput: { permissionDecision: string } }
      return result.hookSpecificOutput.permissionDecision
    }

    test("a plugin's file isn't asked about, new or in a new plugin", async () => {
      expect(await decision('plugins/notes/index.js')).toBe('allow')
      expect(await decision('plugins/brand-new/lib/a.js')).toBe('allow')
    })

    test('it is asked about with the setting off, or outside auto mode', async () => {
      expect(await decision('plugins/notes/index.js', { setting: false })).toBe('ask')
      expect(await decision('plugins/notes/index.js', { mode: 'default' })).toBe('ask')
      // Claude Code fell back to manual (a model without auto mode), or Tinkr switched away.
      expect(await decision('plugins/notes/index.js', { cliMode: 'default' })).toBe('ask')
      expect(await decision('plugins/notes/index.js', { mode: 'default', cliMode: 'auto' })).toBe('ask')
    })

    test("Claude's own instructions and links out of a plugin are still asked about", async () => {
      for (const file of ['plugins/CLAUDE.md', 'plugins/.claude/settings.json', 'plugins/notes/.claude/settings.json', 'plugins/notes/link/a.js']) {
        expect([file, await decision(file)]).toEqual([file, 'ask'])
      }
    })

    test("Tinkr's settings file and plan mode are still refused", async () => {
      expect(await decision('settings.json')).toBe('deny')
      expect(await decision('plugins/notes/../../settings.json')).toBe('deny')
      expect(await decision('plugins/notes/index.js', { mode: 'plan' })).toBe('deny')
    })
  })

  test("only Tinkr's three modes are reported", () => {
    expect(toChatMode('auto')).toBe('auto')
    expect(toChatMode('acceptEdits')).toBeNull()
    expect(toModelOption({ value: 'x', displayName: 'X', description: '' }).supportsAutoMode).toBe(false)
  })
})
