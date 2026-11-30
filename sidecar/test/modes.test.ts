// Permission modes: what a turn is started with, what Tinkr refuses in every mode, and
// the plan card. Nothing here starts Claude.

import { describe, expect, test } from 'bun:test'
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
  const answer = (decision: PermissionDecision) => agent.respond(asked().at(-1)!.requestId, decision)
  return { events, options, ask, hook, asked, answer }
}

const denied = { hookSpecificOutput: { permissionDecision: 'deny' } }

describe('permission modes', () => {
  test('a turn starts in the mode it was sent with, manual by default', () => {
    expect(turn().options.permissionMode).toBe('default')
    expect(turn('auto').options.permissionMode).toBe('auto')
    expect(turn('plan').options.permissionMode).toBe('plan')
  })

  test('edits outside the project are refused before the mode can approve them', async () => {
    const { hook, events } = turn('auto')
    expect(await hook(outside)).toMatchObject(denied)
    expect(await hook(inside)).toEqual({}) // left to auto mode, with a review baseline
    expect(events.map((e) => e.type)).toEqual(['fileWillChange'])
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

  test('keeping planning refuses the plan and stays in plan mode', async () => {
    const { ask, answer, hook, events } = turn('plan')
    const result = ask('ExitPlanMode', { plan: 'x' })
    answer('deny')
    expect(await result).toMatchObject({ behavior: 'deny' })
    expect(await hook(inside)).toMatchObject(denied)
    expect(events.some((e) => e.type === 'modeChanged')).toBe(false)
  })

  test("only Tinkr's three modes are reported", () => {
    expect(toChatMode('auto')).toBe('auto')
    expect(toChatMode('acceptEdits')).toBeNull()
    expect(toModelOption({ value: 'x', displayName: 'X', description: '' }).supportsAutoMode).toBe(false)
  })
})
