// list_tasks and read_task: what is asked, and that nothing is read without the check.

import { describe, expect, test } from 'bun:test'
import type { PluginAsk, TaskCheck } from '../../shared/protocol'
import { Grants } from '../src/grants'
import { toolReadsOutside } from '../src/outsideContent'
import { pluginTools } from '../src/pluginTools'
import { gateTinkrTool, ToolApprovals, type ToolGate } from '../src/tinkrGate'

const READ = 'mcp__tinkr__read_task'

function gateFor(own: boolean, answer: 'allow' | 'deny' = 'allow', extra: Partial<ToolGate> = {}) {
  const cards: unknown[] = []
  const approvals = new ToolApprovals()
  const task: TaskCheck = { id: 'chat-2/a', own, kind: 'Sub-agent', title: 'Look', from: 'the chat "Other"' }
  const gate: ToolGate = {
    turnId: 't',
    who: 'Claude',
    askApp: async () => ({ text: 'ok', isError: false, task }),
    askUser: async (card) => (cards.push(card), answer),
    approvals,
    grants: new Grants(),
    session: () => 's',
    planning: false,
    ...extra,
  }
  return { gate, cards, approvals }
}

describe('read_task', () => {
  test("the chat's own task is free", async () => {
    const { gate, cards, approvals } = gateFor(true)
    const gated = await gateTinkrTool(READ, { id: 'chat-2/a', approval: 'made up' }, gate)
    expect(cards).toHaveLength(0)
    const approval = (gated as { input: { approval: string } }).input.approval
    expect(approvals.takeTask('other turn', approval)).toBeUndefined()
    expect(approvals.takeTask('t', approval)).toBe('chat-2/a')
    expect(approvals.takeTask('t', approval)).toBeUndefined()
  })

  test("another chat's is asked about in every mode, once each time", async () => {
    for (const mode of [{}, { auto: true }, { bypass: true }, { planning: true }]) {
      const { gate, cards } = gateFor(false, 'allow', mode)
      await gateTinkrTool(READ, { id: 'chat-2/a' }, gate)
      await gateTinkrTool(READ, { id: 'chat-2/a' }, gate)
      expect(cards).toHaveLength(2)
      expect(cards[0]).toMatchObject({ appChange: { once: true, askInAuto: true } })
    }
  })

  test('a refusal, and a task the app does not know, read nothing', async () => {
    expect(await gateTinkrTool(READ, { id: 'chat-2/a' }, gateFor(false, 'deny').gate)).toHaveProperty('refused')
    const unknown = gateFor(true, 'allow', { askApp: async () => ({ text: 'no such task', isError: true }) })
    expect(await gateTinkrTool(READ, { id: 'x' }, unknown.gate)).toEqual({ refused: 'no such task' })
  })

  test('the tool runs only what was approved', async () => {
    const asked: PluginAsk[] = []
    const tool = pluginTools(async (ask) => (asked.push(ask), { text: 'read', isError: false }), undefined, undefined, undefined, {
      take: (approval) => (approval === 'good' ? 'chat-1/a' : undefined),
    }).find((t) => t.name === 'read_task')!
    expect(await tool.handler({ id: 'chat-2/a' } as never, {})).toMatchObject({ isError: true })
    await tool.handler({ id: 'chat-2/a', approval: 'good' } as never, {})
    expect(asked).toEqual([{ action: 'readTask', id: 'chat-1/a' }])
  })

  test('both task tools count as outside content', () => {
    expect(toolReadsOutside('mcp__tinkr__list_tasks', {}, undefined)).toBe(true)
    expect(toolReadsOutside(READ, { id: 'chat-1/a' }, undefined)).toBe(true)
  })
})
