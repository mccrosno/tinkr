import { describe, expect, test } from 'bun:test'
import type { PluginAsk } from '../../shared/protocol'
import { Grants } from '../src/grants'
import { EXPORT_TOOL } from '../src/pluginTools'
import { gateTinkrTool, ToolApprovals, type ToolGate } from '../src/tinkrGate'

function gate(over: Partial<ToolGate> = {}, refusal = '') {
  const asked: PluginAsk[] = []
  const cards: { summary: string; once: boolean }[] = []
  const it: ToolGate = {
    turnId: 't',
    who: 'Claude',
    askApp: async (ask) => (asked.push(ask), { text: refusal || 'Save the chat to a new file', isError: !!refusal }),
    askUser: async (card) => (cards.push({ summary: card.summary, once: card.appChange.once }), 'allowForChat'),
    approvals: new ToolApprovals(),
    grants: new Grants(),
    session: () => 's',
    planning: false,
    ...over,
  }
  return { it, asked, cards, run: (input: Record<string, unknown>) => gateTinkrTool(EXPORT_TOOL, input, it) }
}

describe('export_zip', () => {
  test('the app checks it first, the user sees where it goes, and can allow more', async () => {
    const g = gate()
    expect(await g.run({ chat_id: 'abc' })).toEqual({ input: { chat_id: 'abc' } })
    expect(g.asked[0]).toMatchObject({ action: 'checkExport', chatId: 'abc' })
    await g.run({ project: 'Game' })
    expect(g.cards).toEqual([{ summary: 'Save the chat to a new file', once: false }])
  })

  test('one the app refuses is never put to the user', async () => {
    const g = gate({}, 'There is no saved chat with that id.')
    expect(await g.run({ chat_id: 'nope' })).toEqual({ refused: 'There is no saved chat with that id.' })
    expect(g.cards).toEqual([])
  })

  test('nothing is written while planning', async () => {
    const g = gate({ planning: true })
    expect(await g.run({})).toHaveProperty('refused')
    expect(g.cards).toEqual([])
  })
})
