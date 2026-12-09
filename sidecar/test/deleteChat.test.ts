import { describe, expect, test } from 'bun:test'
import type { PluginAsk } from '../../shared/protocol'
import { Grants } from '../src/grants'
import { DELETE_CHAT_TOOL } from '../src/pluginTools'
import { gateTinkrTool, ToolApprovals, type ToolGate } from '../src/tinkrGate'

function gate(over: Partial<ToolGate> = {}, refusal = '') {
  const asked: PluginAsk[] = []
  const cards: { summary: string; once: boolean; askInAuto?: boolean }[] = []
  const it: ToolGate = {
    turnId: 't',
    who: 'Claude',
    askApp: async (ask) => (asked.push(ask), { text: refusal || '“Old work” (running, will be stopped first)', isError: !!refusal }),
    askUser: async (card) => (cards.push({ summary: card.summary, once: card.appChange.once, askInAuto: card.appChange.askInAuto }), 'allowForChat'),
    approvals: new ToolApprovals(),
    grants: new Grants(),
    session: () => 's',
    planning: false,
    ...over,
  }
  return { it, asked, cards, run: (input: Record<string, unknown> = { chat_id: 'abc' }) => gateTinkrTool(DELETE_CHAT_TOOL, input, it) }
}

describe('delete_chat', () => {
  test('the user is asked about it every time, naming the chat, in auto and bypass too', async () => {
    for (const mode of [{}, { auto: true }, { bypass: true }]) {
      const g = gate(mode)
      expect(await g.run()).toEqual({ input: { chat_id: 'abc' } })
      await g.run()
      // Even answering "allow for this chat" is not remembered: it can't be undone.
      expect(g.cards).toEqual([
        { summary: '“Old work” (running, will be stopped first)', once: true, askInAuto: true },
        { summary: '“Old work” (running, will be stopped first)', once: true, askInAuto: true },
      ])
    }
  })

  test('the app is asked first, and whether the chats inside go too', async () => {
    const g = gate()
    await g.run({ chat_id: 'abc', delete_nested: true })
    expect(g.asked).toEqual([{ action: 'checkDeleteChat', chatId: 'abc', nested: true }])
  })

  test('a chat the app refuses is never put to the user', async () => {
    const g = gate({}, 'There is no chat with that id.')
    expect(await g.run()).toEqual({ refused: 'There is no chat with that id.' })
    expect(g.cards).toEqual([])
  })

  test('declining deletes nothing, and nothing is deleted while planning', async () => {
    expect(await gate({ askUser: async () => 'deny' }).run()).toEqual({ refused: 'The user declined this in Tinkr.' })
    const planning = gate({ planning: true })
    expect(await planning.run()).toHaveProperty('refused')
    expect(planning.asked).toEqual([])
  })
})
