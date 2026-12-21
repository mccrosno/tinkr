import { describe, expect, test } from 'bun:test'
import type { PluginAsk } from '../../shared/protocol'
import { Grants } from '../src/grants'
import { MESSAGE_CHAT_TOOL } from '../src/pluginTools'
import { gateTinkrTool, ToolApprovals, type ToolGate } from '../src/tinkrGate'

function gate(over: Partial<ToolGate> = {}, refusal = '') {
  const asked: PluginAsk[] = []
  const cards: { summary: string; once: boolean; askInAuto?: boolean }[] = []
  const it: ToolGate = {
    turnId: 't',
    who: 'Claude',
    askApp: async (ask) => (asked.push(ask), { text: refusal || '“Typo check” (working: the message goes into its running turn)', isError: !!refusal }),
    askUser: async (card) => (cards.push({ summary: card.summary, once: card.appChange.once, askInAuto: card.appChange.askInAuto }), 'allow'),
    approvals: new ToolApprovals(),
    grants: new Grants(),
    session: () => 's',
    planning: false,
    ...over,
  }
  return { it, asked, cards, run: (input: Record<string, unknown> = { chat_id: 'abc', message: 'now do B' }) => gateTinkrTool(MESSAGE_CHAT_TOOL, input, it) }
}

describe('message_chat', () => {
  test('the app is asked first; the user sees the chat and what is said, and it can be allowed for the chat', async () => {
    const g = gate()
    expect(await g.run()).toEqual({ input: { chat_id: 'abc', message: 'now do B' } })
    expect(g.asked).toEqual([{ action: 'checkMessageChat', chatId: 'abc' }])
    expect(g.cards).toEqual([{ summary: '“Typo check” (working: the message goes into its running turn): now do B', once: false, askInAuto: undefined }])
  })

  test('a chat the app refuses is never put to the user', async () => {
    const g = gate({}, 'Only chats this one started can be messaged.')
    expect(await g.run()).toEqual({ refused: 'Only chats this one started can be messaged.' })
    expect(g.cards).toEqual([])
  })

  test('declining sends nothing, and nothing is sent while planning', async () => {
    expect(await gate({ askUser: async () => 'deny' }).run()).toEqual({ refused: 'The user declined this in Tinkr.' })
    const planning = gate({ planning: true })
    expect(await planning.run()).toHaveProperty('refused')
    expect(planning.asked).toEqual([])
  })
})
