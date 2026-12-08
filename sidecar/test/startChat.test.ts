import { describe, expect, test } from 'bun:test'
import type { AppChange, PermissionDecision, StartCheck } from '../../shared/protocol'
import { Grants } from '../src/grants'
import { START_CHAT_TOOL } from '../src/pluginTools'
import { gateTinkrTool, ToolApprovals, type ToolGate } from '../src/tinkrGate'

const input = { chats: [{ title: 'Typo check', prompt: 'check' }], report: true, then: ['Fix typos'] }

function gate(start?: StartCheck, answer: PermissionDecision = 'allow', over: Partial<ToolGate> = {}) {
  const cards: AppChange[] = []
  const it: ToolGate = {
    turnId: 't',
    who: 'Claude',
    askApp: async () => ({ text: '', isError: false, start }),
    askUser: async (card) => (cards.push(card.appChange), answer),
    approvals: new ToolApprovals(),
    grants: new Grants(),
    session: () => 's',
    planning: false,
    ...over,
  }
  return { it, cards, run: () => gateTinkrTool(START_CHAT_TOOL, input, it) }
}

describe('start_chat', () => {
  test('the card lists the chats and follow-ups, and every request is asked about', async () => {
    const g = gate(undefined, 'allowForChat')
    await g.run()
    await g.run()
    expect(g.cards).toHaveLength(2)
    expect(g.cards[0]).toMatchObject({ once: true, followUps: ['Fix typos'], startChat: { chats: input.chats, nest: true, report: true } })
  })

  test('an approved follow-up starts without a card', async () => {
    const g = gate('planned')
    expect(await g.run()).toEqual({ input })
    expect(g.cards).toEqual([])
  })

  test('after a helper reply it asks, and lines up nothing', async () => {
    const g = gate('afterReply')
    await g.run()
    expect(g.cards[0]).toMatchObject({ once: true, followUps: undefined })
  })

  test('bypass asks nothing', async () => {
    const g = gate('afterReply', 'deny', { bypass: true })
    expect(await g.run()).toEqual({ input })
    expect(g.cards).toEqual([])
  })

  test('"do it here" tells the agent to do the work itself', async () => {
    expect(await gate(undefined, 'doHere').run()).toMatchObject({ refused: expect.stringContaining('do the work yourself') })
  })
})
